// 本机服务：静态站点 + 实时扫描接口
// 用法: node scripts/serve.mjs [--port 7823]
//   GET  /api/status  查询扫描进度
//   POST /api/scan    触发一次全市场扫描（scripts/scan.mjs，约 3~9 分钟；需带请求头 X-Requested-With: cc-stock）
// 页面在纯静态托管（GitHub Pages）下访问不到 /api/status，会自动隐藏实时扫描按钮
import http from 'node:http';
import fs from 'node:fs';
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
