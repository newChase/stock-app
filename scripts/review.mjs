// 复盘验证：每个交易日收盘后（北京时间 15:00 之后），用当天收盘价验证上一交易日各策略评分 > 80 的股票：
//   pct > 0           → 走好（good）
//   -4% < pct <= 0    → 观察区（watch）
//   pct <= -4%        → 走坏（bad）
// 只统计主板（60/00，不含双创）且流通市值 ≥ 60 亿的股票（与选股页默认筛选一致）
// 结果写入 site/review.json（按策略分开存放），并把今天评分 > 80 的股票存为待验证快照
// 用法: node scripts/review.mjs [--force]   （--force 跳过"15:00 后"的时间判断，仅测试用）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const DATA_FILE = path.join(SITE, 'data.json');
const REVIEW_FILE = path.join(SITE, 'review.json');
const KEYS = ['B1', 'B2', 'B3', '砖型图', '单针下20', '主线突破'];
const MIN_SCORE = 80;       // 评分 > 80 才纳入验证
const BAD_PCT = -4;         // 收盘跌幅 ≥ 4% → 走坏
const MIN_FV = 60;          // 只统计流通市值 ≥ 60 亿（亿）
const isMainBoard = c => /^(60|00)/.test(c);   // 只统计主板（排除创业板 300/301、科创板 688/689）
const FORCE = process.argv.includes('--force');

const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
const today = d.date;
// 北京时间是否已过 15:00（盘中/开盘前的扫描只存快照，不验证）
const bjHour = new Date(Date.now() + 8 * 3600 * 1000).getUTCHours();
const afterClose = FORCE || bjHour >= 15;

let rev;
try { rev = JSON.parse(fs.readFileSync(REVIEW_FILE, 'utf8')); } catch { rev = null; }
if (!rev) rev = { minScore: MIN_SCORE, thr: { good: 0, bad: BAD_PCT }, pending: [], lists: {} };
rev.minScore = MIN_SCORE; rev.thr = { good: 0, bad: BAD_PCT };
if (!Array.isArray(rev.pending)) rev.pending = [];
if (!rev.lists) rev.lists = {};
for (const k of KEYS) if (!rev.lists[k]) rev.lists[k] = { good: [], bad: [], watch: [] };
for (const k of KEYS) for (const t of ['good', 'bad', 'watch']) if (!Array.isArray(rev.lists[k][t])) rev.lists[k][t] = [];
if (!rev.feat || typeof rev.feat !== 'object') rev.feat = {};

// 选出日特征快照（键：选出日|代码），供复盘页统计"走好/走坏背后原因"
const r2 = x => x == null || !isFinite(x) ? null : Math.round(x * 100) / 100;
function featOf(r) {
  const o = { j: r2(r.j), g: r2(r.g), w: r.w, y: r.y, v: r2(r.v), m: r.m, a: r2(r.a) };
  if (r.t != null) { o.t = r2(r.t); o.tx = r2(r.tx); o.tn = r.tn; }
  if (r.fv != null) o.fv = r.fv;
  if (r.dh) o.dh = 1;
  if (r.dm) o.dm = r.dm;
  if (r.fa) o.fa = r.fa;
  if (r.fa2 != null) o.fa2 = r.fa2;
  if (r.av) o.av = r.av;
  if (r.av2 != null) o.av2 = r.av2;
  if (r.mf != null) o.mf = r2(r.mf);
  if (r.mf5 != null) o.mf5 = r2(r.mf5);
  if (r.jf != null) o.jf = r2(r.jf);
  if (r.pr != null) o.pr = r2(r.pr);
  if (r.c90 != null) o.c90 = r2(r.c90);
  if (r.c70 != null) o.c70 = r2(r.c70);
  if (r.ac != null) o.ac = r2(r.ac);
  return o;
}

const byCode = new Map(d.stocks.map(r => [r.c, r]));
function closeOn(code) {
  const r = byCode.get(code);
  if (r && r.p > 0) return r.p;
  try {
    const k = JSON.parse(fs.readFileSync(path.join(SITE, 'kline', code + '.json'), 'utf8'));
    const last = k.b[k.b.length - 1];
    if (last && d.dates[last[0]] === today) return +last[4];
  } catch { /* 停牌/退市 */ }
  return null;
}

let verifiedN = 0; const cnt = { good: 0, bad: 0, watch: 0 };
if (afterClose && rev.pending.length) {
  const seen = new Set();
  for (const k of KEYS) for (const t of ['good', 'bad', 'watch']) for (const e of rev.lists[k][t]) seen.add(k + '|' + e.d + '|' + e.c);
  const keep = [];
  for (const p of rev.pending) {
    if (!p || !(p.date < today)) { keep.push(p); continue; }   // 今天/未来的快照留到下一个交易日收盘验证
    for (const k of KEYS) {
      const picks = (p.picks && p.picks[k]) || [];
      for (const arr of picks) {
        const [c, n, pickP, score] = arr;
        if (seen.has(k + '|' + p.date + '|' + c)) continue;
        if (!isMainBoard(c)) continue;
        const pf = rev.feat && rev.feat[p.date + '|' + c];
        if (pf && pf.fv != null && pf.fv < MIN_FV) continue;
        const q = closeOn(c);
        if (q == null || !(pickP > 0)) continue;
        const pct = Math.round((q - pickP) / pickP * 10000) / 100;
        const bucket = pct > rev.thr.good ? 'good' : (pct <= rev.thr.bad ? 'bad' : 'watch');
        rev.lists[k][bucket].push({ c, n, d: p.date, v: today, p: pickP, q, pct, s: score });
        seen.add(k + '|' + p.date + '|' + c);
        verifiedN++; cnt[bucket]++;
      }
    }
  }
  rev.pending = keep;
}

// 保存今天评分 > 80 的快照（同一天重复扫描会覆盖成最新价格）
const picks = {};
let snapN = 0;
for (let i = 0; i < KEYS.length; i++) {
  const arr = [];
  for (const r of d.stocks) if (r.s[i] > MIN_SCORE && isMainBoard(r.c) && (r.fv == null || r.fv >= MIN_FV)) {
    arr.push([r.c, r.n, r.p, r.s[i]]);
    rev.feat[today + '|' + r.c] = featOf(r);
  }
  picks[KEYS[i]] = arr; snapN += arr.length;
}
rev.pending = rev.pending.filter(p => p.date !== today);
rev.pending.push({ date: today, picks });
rev.pending.sort((a, b) => a.date < b.date ? -1 : 1);
rev.pending = rev.pending.slice(-5);   // 最多留 5 个未验证快照，防止文件无限增大
// 清理已被验证/淘汰的特征快照，避免 review.json 无限膨胀
{
  const used = new Set();
  for (const p of rev.pending) for (const k of KEYS) for (const a of ((p.picks && p.picks[k]) || [])) used.add(p.date + '|' + a[0]);
  for (const k of KEYS) for (const t of ['good', 'bad', 'watch']) for (const e of rev.lists[k][t]) used.add(e.d + '|' + e.c);
  const feat = {};
  for (const key of Object.keys(rev.feat)) if (used.has(key)) feat[key] = rev.feat[key];
  rev.feat = feat;
}
rev.updated = new Date().toISOString();

fs.writeFileSync(REVIEW_FILE, JSON.stringify(rev));
const snapTxt = KEYS.map((k, i) => `${k} ${picks[k].length}`).join(' / ');
if (!afterClose) console.log(`复盘: 未到收盘时间（北京时间 15:00 后验证），仅保存 ${today} 评分>${MIN_SCORE} 快照 ${snapN} 条（${snapTxt}）`);
else console.log(`复盘: 验证 ${verifiedN} 条（走好 ${cnt.good} / 观察 ${cnt.watch} / 走坏 ${cnt.bad}），保存 ${today} 评分>${MIN_SCORE} 快照 ${snapN} 条（${snapTxt}）`);
