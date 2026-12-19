// 本机服务：静态站点 + 实时扫描接口
// 用法: node scripts/serve.mjs [--port 7823]
//   GET  /api/status  查询扫描进度
//   POST /api/scan    触发一次全市场扫描（scripts/scan.mjs，约 3~9 分钟；需带请求头 X-Requested-With: cc-stock）
//   GET  /api/holdings 从投资账本 MCP 读取当前持仓（需请求头 X-Requested-With: cc-stock；仅本机服务可用，不写入静态文件）
// 页面在纯静态托管（GitHub Pages）下访问不到 /api/status，会自动隐藏实时扫描按钮
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const SCAN_SCRIPT = process.env.CC_SCAN_SCRIPT || path.join(ROOT, 'scripts', 'scan.mjs');
const pi = process.argv.indexOf('--port');
const PORT = pi > 0 ? +process.argv[pi + 1] : +(process.env.PORT || 7823);
const COOLDOWN_MS = 30000;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};

const job = { running: false, startedAt: 0, endedAt: 0, exitCode: null, phase: '', done: 0, total: 0, log: [] };

function dataAt() {
  try { return JSON.parse(fs.readFileSync(path.join(SITE, 'data.json'), 'utf8')).generated || null; } catch { return null; }
}
let lastDataAt = dataAt();

function pushLog(line) {
  job.log.push(line);
  if (job.log.length > 30) job.log.shift();
  let m;
  if (/拉取主力资金与筹码/.test(line)) { job.phase = '拉取资金流与筹码'; }
  else if (/^完成:/.test(line)) { job.phase = '写入完成，补充资金流…'; }
  else if (/完成: 资金流/.test(line)) { job.phase = '收尾'; }
  else if ((m = line.match(/(\d+)\/(\d+)\s+\d+s/))) { job.done = +m[1]; job.total = +m[2]; job.phase = '扫描日线评分'; }
  else if (/加载股票池/.test(line)) job.phase = '加载股票池';
  else if (/检测接口状态/.test(line)) job.phase = '检测行情接口';
}

function startScan() {
  if (job.running) return { ok: false, busy: true };
  const left = COOLDOWN_MS - (Date.now() - job.endedAt);
  if (job.endedAt && left > 0) return { ok: false, cooldown: Math.ceil(left / 1000) };
  Object.assign(job, { running: true, startedAt: Date.now(), endedAt: 0, exitCode: null, phase: '启动扫描', done: 0, total: 0, log: [] });
  let child;
  try {
    child = spawn(process.execPath, [SCAN_SCRIPT], { cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    Object.assign(job, { running: false, endedAt: Date.now(), exitCode: -1, phase: '启动失败：' + e.message });
    return { ok: false, error: e.message };
  }
  let buf = '';
  const onData = d => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) pushLog(line);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', e => {
    Object.assign(job, { running: false, endedAt: Date.now(), exitCode: -1, phase: '启动失败：' + e.message });
  });
  child.on('close', code => {
    let dataErr = null;
    if (code !== 0) {
      // scan.mjs 在数据不足/接口异常时以非 0 退出并保留旧 data.json
      const tail = job.log.filter(l => l && !/^\s*\d+\/\d+/.test(l)).slice(-1)[0];
      dataErr = tail || '';
    }
    Object.assign(job, {
      running: false, endedAt: Date.now(), exitCode: code,
      phase: code === 0 ? '完成' : ('扫描失败（退出码 ' + code + '）' + (dataErr ? '：' + dataErr.slice(0, 80) : '')),
    });
    job.done = job.total;
    const now = dataAt();
    if (now) lastDataAt = now;
  });
  return { ok: true };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

// ---------- 投资账本持仓同步（TZZB MCP；凭据只从本机 ~/.claude/.credentials.json 读取，不经浏览器/静态文件） ----------
const TZZB_URL = 'https://tzzb.10jqka.com.cn/mcp';
const TZZB_CRED = path.join(os.homedir(), '.claude', '.credentials.json');
let holdingsCache = { at: 0, data: null, pending: null };

async function tzzbToken() {
  const cred = JSON.parse(fs.readFileSync(TZZB_CRED, 'utf8'));
  const mk = Object.keys(cred.mcpOAuth || {}).find(k => k.startsWith('TZZB|'));
  if (!mk) throw new Error('未发现投资账本 OAuth 凭据，请先在 Claude 中连接 TZZB');
  const tok = cred.mcpOAuth[mk];
  if (tok.expiresAt && Date.now() < tok.expiresAt - 30000 && tok.accessToken) return tok.accessToken;
  if (!tok.refreshToken || !tok.clientId) throw new Error('投资账本登录已过期，请重新连接 TZZB');
  const r = await fetch('https://tzzb.10jqka.com.cn/oauth2/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refreshToken, client_id: tok.clientId }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || !j.access_token) throw new Error('投资账本 token 刷新失败（HTTP ' + r.status + '）');
  const now = Date.now();
  tok.accessToken = j.access_token;
  if (j.refresh_token) tok.refreshToken = j.refresh_token;
  tok.expiresAt = now + (Number(j.expires_in) || 3600) * 1000;
  tok.receivedAt = now;
  if (j.scope) tok.scope = j.scope;
  cred.mcpOAuth[mk] = tok;
  fs.writeFileSync(TZZB_CRED + '.tmp', JSON.stringify(cred, null, 2));
  fs.renameSync(TZZB_CRED + '.tmp', TZZB_CRED);
  return tok.accessToken;
}

async function tzzbFetchHoldings() {
  const token = await tzzbToken();
  const headers = { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' };
  const parseResp = async r => {
    const sid = r.headers.get('mcp-session-id');
    const text = await r.text();
    const msgs = [];
    if ((r.headers.get('content-type') || '').includes('text/event-stream')) {
      for (const block of text.split(/\r?\n\r?\n/)) {
        const data = block.split(/\r?\n/).filter(x => x.startsWith('data:')).map(x => x.slice(5).trim()).join('\n');
        if (data) { try { msgs.push(JSON.parse(data)); } catch { /* ignore */ } }
      }
    } else { try { msgs.push(JSON.parse(text)); } catch { msgs.push({ raw: text }); } }
    return { status: r.status, sid, msgs };
  };
  const init = await parseResp(await fetch(TZZB_URL, { method: 'POST', headers, signal: AbortSignal.timeout(15000), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stock-app-local', version: '1.0.0' } } }) }));
  if (init.status !== 200) throw new Error('MCP 初始化失败（HTTP ' + init.status + '）');
  if (init.sid) headers['Mcp-Session-Id'] = init.sid;
  await fetch(TZZB_URL, { method: 'POST', headers, signal: AbortSignal.timeout(10000), body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }).catch(() => {});
  const callTool = async (name, args) => {
    const r = await parseResp(await fetch(TZZB_URL, { method: 'POST', headers, signal: AbortSignal.timeout(20000), body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) }));
    const msg = r.msgs.find(m => m.id === 2) || r.msgs[0];
    if (!msg || msg.error) throw new Error('MCP 调用失败：' + (msg && msg.error ? msg.error.message || 'error' : 'empty'));
    const text = (msg.result && Array.isArray(msg.result.content) ? msg.result.content.find(c => c.type === 'text') : null);
    if (!text || !text.text) throw new Error('MCP 返回为空');
    try { return JSON.parse(text.text); } catch { throw new Error('MCP 返回不是 JSON'); }
  };
  const sel = await callTool('promptAccountSelection', { scope: 'stock' });
  const acc = (sel.fund_key || [])[0];
  if (!acc || !acc.id) throw new Error('投资账本中未找到股票账户');
  const pos = await callTool('queryStockPosition', { fundKey: acc.id, rzrqFundKey: '', manualId: '' });
  const num = x => { const v = parseFloat(x); return isFinite(v) ? v : null; };
  const holdings = (pos.holdings || []).filter(h => h && h.stockCode).map(h => ({
    code: String(h.stockCode), name: String(h.stockName || ''), qty: num(h.holdQuantity), cost: num(h.costPrice), price: num(h.currentPrice),
    holdDays: num(h.holdDays), marketValue: num(h.marketValue), holdProfit: num(h.holdProfit), holdRate: num(h.holdRate), positionRatio: num(h.positionRatio),
  }));
  return {
    ok: true, updated: new Date().toISOString(),
    accountName: acc.name || '股票账户', syncTime: acc.lastSyncTime || null,
    totalAsset: num(pos.totalAsset), availableFunds: num(pos.availableFunds), totalMarketValue: num(pos.totalMarketValue), positionRatio: num(pos.positionRatio),
    holdings,
  };
}

function getHoldingsCached() {
  if (holdingsCache.data && Date.now() - holdingsCache.at < 20000) return Promise.resolve(holdingsCache.data);
  if (holdingsCache.pending) return holdingsCache.pending;
  holdingsCache.pending = tzzbFetchHoldings().then(data => {
    holdingsCache = { at: Date.now(), data, pending: null };
    return data;
  }).catch(e => { holdingsCache.pending = null; throw e; });
  return holdingsCache.pending;
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/status') {
    return sendJson(res, 200, {
      running: job.running, phase: job.phase, done: job.done, total: job.total,
      elapsedMs: job.running ? Date.now() - job.startedAt : (job.startedAt ? job.endedAt - job.startedAt : 0),
      exitCode: job.exitCode, dataAt: lastDataAt, log: job.log.slice(-6),
    });
  }
  if (u.pathname === '/api/scan') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method' });
    if (req.headers['x-requested-with'] !== 'cc-stock') return sendJson(res, 403, { ok: false, error: 'forbidden' });
    const r = startScan();
    return sendJson(res, r.ok ? 200 : 409, r);
  }
  if (u.pathname === '/api/holdings') {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method' });
    if (req.headers['x-requested-with'] !== 'cc-stock') return sendJson(res, 403, { ok: false, error: 'forbidden' });
    getHoldingsCached().then(data => sendJson(res, 200, data)).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e).replace(/eyJ[A-Za-z0-9_.-]+/g, '[jwt]').slice(0, 160) }));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { res.writeHead(400); return res.end(); }
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(SITE, '.' + p));
  if (!file.toLowerCase().startsWith(SITE.toLowerCase() + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404 Not Found'); }
    const ext = path.extname(file).toLowerCase();
    const noCache = p === '/data.json' || p === '/index.html';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': noCache ? 'no-cache' : 'public, max-age=300',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
});

server.on('error', e => { console.error('服务启动失败:', e.message); process.exit(1); });
server.listen(PORT, () => console.log(`A股选股助手已启动: http://localhost:${PORT} （实时扫描接口已开启，POST /api/scan）`));
