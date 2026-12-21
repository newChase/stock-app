// 资金流/筹码补充：用腾讯自选股 WeStock CLI 批量拉取
//   asfund（主力资金：今日 / 5 / 10 / 20 日主力净流入、超大单净流入）
//   chip（筹码：获利盘比例、平均成本、90% / 70% 集中度）
// 写入 site/data.json 的 mf/mf5/mf10/mf20/jf/pr/ac/c90/c70 字段，并应用「资金筹码调整」
// （site/scorer.js → fundAdjust；调整前分数备份在 b，重复运行不会叠加）
// 用法: node scripts/flow.mjs [--limit N]   （--limit 仅用于调试）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { exec } from 'node:child_process';

const require = createRequire(import.meta.url);
const { fundAdjust } = require('../site/scorer.js');
const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const OUT = path.join(SITE, 'data.json');
const BATCH = Math.max(50, +(process.env.FLOW_BATCH || 300));             // WeStock CLI 实测 300 只/次全部成功（asfund ≈8s，chip ≈7s）
const CONCURRENCY = Math.max(1, +(process.env.FLOW_CONCURRENCY || 3));  // 同时处理的批次数（每批内部 asfund / chip 也并行）
const WS_PKG = 'westock-data-clawhub@1.0.4';
const limitArg = process.argv.indexOf('--limit');
const LIMIT = limitArg > 0 ? +process.argv[limitArg + 1] : 0;
const r2 = x => Math.round(x * 100) / 100;
const wsSym = c => (c[0] === '6' ? 'sh' : (c[0] === '4' || c[0] === '8' || c[0] === '9') ? 'bj' : 'sz') + c;
const SYM_RE = /^[a-z]{2}\d{6}$/;

function runWestock(args) {
  return new Promise((resolve, reject) => {
    exec(`npx -y ${WS_PKG} ${args.join(' ')}`, { encoding: 'utf8', timeout: 180000, maxBuffer: 512 * 1024 * 1024 },
      (err, stdout) => { if (err) reject(err); else resolve(stdout); });
  });
}
function tableLines(out) {
  return out.split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith('|') && !/^[|\s:\-]+$/.test(l));
}
function parseAsfund(out) {
  const lines = tableLines(out); if (lines.length < 2) return {};
  const hdr = lines[0].split('|').slice(1, -1).map(s => s.trim());
  const iSym = hdr.indexOf('symbol'), iMain = hdr.indexOf('MainNetFlow'), i5 = hdr.indexOf('MainNetFlow5D'),
        i10 = hdr.indexOf('MainNetFlow10D'), i20 = hdr.indexOf('MainNetFlow20D'), iJum = hdr.indexOf('JumboNetFlow');
  if (iSym < 0 || iMain < 0) return {};
  const yi = s => { const v = parseFloat(s); return isFinite(v) ? Math.round(v / 1e6) / 100 : null; };   // 元 → 亿元(2位小数)
  const res = {};
  for (const line of lines.slice(1)) {
    const v = line.split('|').slice(1, -1).map(s => s.trim());
    if (v.length !== hdr.length) continue;
    const sym = v[iSym]; if (!SYM_RE.test(sym)) continue;
    const mf = yi(v[iMain]); if (mf == null) continue;
    res[sym.slice(2)] = { mf, mf5: yi(v[i5]), mf10: yi(v[i10]), mf20: yi(v[i20]), jf: yi(v[iJum]) };
  }
  return res;
}
function parseChip(out) {
  const lines = tableLines(out); if (lines.length < 2) return {};
  const hdr = lines[0].split('|').slice(1, -1).map(s => s.trim());
  const res = {};
  // 批量输出是"每只股票一组列"的超宽表：表头形如 sh600519.code | sh600519.name | ... | sz000001.code | ...
  // 每一行只有属于自己那组列有值，其余组是 "-"
  const groups = []; let cur = null;
  hdr.forEach((h, j) => { const m = h.match(/^(.+)\.([A-Za-z0-9]+)$/); if (!m) return; if (m[2] === 'code') { cur = {}; groups.push(cur); } if (cur) cur[m[2]] = j; });
  if (groups.length) {
    for (const line of lines.slice(1)) {
      const v = line.split('|').slice(1, -1).map(s => s.trim());
      if (v.length !== hdr.length) continue;
      for (const g of groups) {
        const sym = g.code != null ? v[g.code] : ''; if (!SYM_RE.test(sym)) continue;
        const num = f => { const j = g[f]; if (j == null) return null; const x = parseFloat(v[j]); return isFinite(x) ? r2(x) : null; };
        const pr = num('chipProfitRate'), ac = num('chipAvgCost');
        if (pr == null && ac == null) continue;
        res[sym.slice(2)] = { pr, ac, c90: num('chipConcentration90'), c70: num('chipConcentration70') };
      }
    }
    return res;
  }
  // 只有 1 只股票时 CLI 输出普通表（表头无 <sym>. 前缀）
  const iSym = hdr.indexOf('code'), iPr = hdr.indexOf('chipProfitRate'), iAc = hdr.indexOf('chipAvgCost'),
        i90 = hdr.indexOf('chipConcentration90'), i70 = hdr.indexOf('chipConcentration70');
  if (iSym >= 0 && iPr >= 0) {
    for (const line of lines.slice(1)) {
      const v = line.split('|').slice(1, -1).map(s => s.trim());
      if (v.length !== hdr.length || !SYM_RE.test(v[iSym])) continue;
      const num = j => { const x = parseFloat(v[j]); return isFinite(x) ? r2(x) : null; };
      res[v[iSym].slice(2)] = { pr: num(iPr), ac: num(iAc), c90: i90 >= 0 ? num(i90) : null, c70: i70 >= 0 ? num(i70) : null };
    }
  }
  return res;
}

const d = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const todo = LIMIT ? d.stocks.slice(0, LIMIT) : d.stocks;
const REAPPLY = process.argv.includes('--reapply');   // 不联网，只用已有字段重算资金筹码调整（调了 FUND 常量后用）
let flowOk = 0, chipOk = 0;
const t0 = Date.now();
if (REAPPLY) {
  flowOk = d.stocks.filter(r => r.mf != null).length; chipOk = d.stocks.filter(r => r.pr != null).length;
  console.log(`仅重算资金筹码调整（不重新拉取）：已有资金流 ${flowOk} 只、筹码 ${chipOk} 只`);
} else {
  console.log(`拉取主力资金与筹码：${todo.length} 只，每批 ${BATCH} 只，并发 ${CONCURRENCY} 批…`);
  const fetchOne = async (cmd, codes, label) => {
    const parse = cmd === 'asfund' ? parseAsfund : parseChip;
    for (let a = 0; a < 3; a++) {
      try {
        const res = parse(await runWestock([cmd, codes]));
        if (Object.keys(res).length) return res;
      } catch (e) { console.warn(`  ${cmd} ${label} 第 ${a + 1} 次失败: ${String(e.message).split('\n')[0]}`); }
    }
    return null;
  };
  const applyFund = (batch, f) => {
    if (!f) return;
    for (const r of batch) {
      const x = f[r.c]; if (!x) continue;
      r.mf = x.mf;
      for (const k of ['mf5', 'mf10', 'mf20', 'jf']) { if (x[k] != null) r[k] = x[k]; else delete r[k]; }
      flowOk++;
    }
  };
  const applyChip = (batch, c) => {
    if (!c) return;
    for (const r of batch) {
      const x = c[r.c]; if (!x) continue;
      for (const k of ['pr', 'ac', 'c90', 'c70']) { if (x[k] != null) r[k] = x[k]; else delete r[k]; }
      chipOk++;
    }
  };
  const batches = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
  let finished = 0, printed = 0;
  if (batches.length) {
    // 第一批的 asfund 先单独跑：npx 首次运行要下载包，避免多个 npx 并发写缓存目录冲突
    const b0 = batches[0], codes0 = b0.map(r => wsSym(r.c)).join(','), lab0 = `批次 1/${batches.length}`;
    const f0 = await fetchOne('asfund', codes0, lab0);
    const all = batches.map((batch, bi) => ({ batch, bi, preFund: bi === 0 ? f0 : undefined }));
    let cursor = 0;
    const work = async ({ batch, bi, preFund }) => {
      const codes = batch.map(r => wsSym(r.c)).join(','), label = `批次 ${bi + 1}/${batches.length}`;
      const pFund = preFund !== undefined ? Promise.resolve(preFund) : fetchOne('asfund', codes, label);
      const [f, c] = await Promise.all([pFund, fetchOne('chip', codes, label)]);
      applyFund(batch, f); applyChip(batch, c);
      finished += batch.length;
      const n = Math.min(finished, todo.length);
      if (n - printed >= BATCH || n === todo.length) {
        printed = n;
        console.log(`  ${n}/${todo.length}  资金 ${flowOk} · 筹码 ${chipOk}  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
      }
    };
    const workers = Array.from({ length: Math.min(CONCURRENCY, all.length) }, async () => {
      while (cursor < all.length) await work(all[cursor++]);
    });
    await Promise.all(workers);
  }
  if (!flowOk && !chipOk) { console.error('资金流/筹码全部拉取失败，未修改 data.json'); process.exit(1); }
}

// 应用/更新「资金筹码调整」：base = 调整前分数（b 备份），重复运行不会叠加；base 为 0（含一票否决）的策略保持 0
// B2 使用独立的资金筹码调整（只保留筹码项，资金流对 B2 两段行情方向相反），其余策略共用一个调整值；r.fa 存通用值，r.fa2 存 B2 值（不同时）
// 活跃市值调整 r.av / r.av2 由 scripts/amv.mjs 在其后按同一 base 重算（r.b 始终保留），重复运行不叠加
// 主线突破为纯量价策略：不叠加资金筹码与 AMV 加减分；AMV 只做 5 日门控（r.bk=0 时封顶 35，由 amv.mjs 写入）
const KEYS = Array.isArray(d.keys) && d.keys.length >= 5 ? d.keys : ['B1', 'B2', 'B3', '砖型图', '单针下20', '主线突破'];
const boIdx = KEYS.indexOf('主线突破');
let adjN = 0; const dist = {};
// B3 非小阳线封顶 70 分在资金加分后仍须成立（否则资金加分可把 70 抬到 80+，绕过回测校准）
const b3NonSmallYang = r => {
  if (r.b3c === 1) return true;
  const rs = d.details && d.details[r.c] && d.details[r.c].B3;
  return Array.isArray(rs) && rs.some(x => /^非小阳线/.test(String(Array.isArray(x) ? x[0] : (x && x.t) || '')));
};
for (const r of d.stocks) {
  const base = r.b || r.s;
  const adjGen = fundAdjust(r).adj;
  const adjB2 = fundAdjust(r, 'B2').adj;
  const adjs = KEYS.map(k => k === 'B2' ? adjB2 : k === '主线突破' ? 0 : adjGen);
  r.b = base; r.fa = adjGen;
  if (adjB2 !== adjGen) r.fa2 = adjB2; else delete r.fa2;
  const av = r.av || 0, av2 = r.av2 != null ? r.av2 : av;
  const avs = KEYS.map(k => k === 'B2' ? av2 : k === '主线突破' ? 0 : av);
  r.s = base.map((v, i) => v > 0 ? Math.max(0, Math.min(100, v + (adjs[i] || 0) + (avs[i] || 0))) : 0);
  if (r.b1c === 1 && r.s[0] > 75) r.s[0] = 75;   // B1 放量下跌封顶在资金加分后仍生效
  if (r.s[2] > 70 && b3NonSmallYang(r)) r.s[2] = 70;
  if (boIdx >= 0 && r.s.length > boIdx && r.bk === 0) r.s[boIdx] = Math.min(r.s[boIdx], 35);
  if (adjGen) { adjN++; dist[adjGen] = (dist[adjGen] || 0) + 1; }
}
d.flowAt = new Date().toISOString();
fs.writeFileSync(OUT, JSON.stringify(d));
console.log(`完成: 资金流 ${flowOk}/${todo.length} 只, 筹码 ${chipOk}/${todo.length} 只, 调整 ${adjN} 只 ${JSON.stringify(dist)}, 用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
