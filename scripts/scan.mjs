// 全市场扫描：一次性拉取全部 A 股日线 -> 计算六个策略评分 -> 输出 site/data.json
// 数据源：腾讯行情（qt.gtimg.cn 股票池 + fqkline 前复权日线）
// 腾讯 WAF 对批量请求会临时拦截（返回 501 HTML），这里通过多主机轮换 + 全局冷却退避来自动恢复
// 用法: node scripts/scan.mjs [--limit N]   (--limit 仅用于本地快速试跑)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { scoreStock, shapeSignature, encodeShape, turnoverRisk, TURN, calcTradePlan, PLAN_KEYS } = require('../site/scorer.js');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', 'data.json');
const KLINE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', 'kline');
const KEEP_BARS = 400;       // 每只股票保存的日K根数（供图表使用：250日窗口 + 114日均线预热）
const limitArg = process.argv.indexOf('--limit');
const LIMIT = limitArg > 0 ? +process.argv[limitArg + 1] : 0;

const KLINE_BARS = 640;      // 日线根数；周线由日线合成，不再单独请求
const CONCURRENCY = Math.max(1, +(process.env.SCAN_CONCURRENCY || 4));
const SLEEP_MS = Math.max(0, +(process.env.SCAN_SLEEP || 60));   // 每只股票请求后的间隔（GitHub Actions 可调小）
const WAIT_TRIES = Math.max(1, +(process.env.SCAN_WAIT_TRIES || 120));   // 开跑前等待接口限流恢复的最多次数（每次 8s）
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1. 股票池：枚举代码段，批量行情接口过滤出真实存在的股票 ----------
function candidateCodes() {
  const r = (mkt, a, b) => Array.from({ length: b - a + 1 }, (_, i) => mkt + String(a + i).padStart(6, '0'));
  return [
    ...r('sh', 600000, 605999), ...r('sh', 688000, 689999),
    ...r('sz', 1, 3999), ...r('sz', 300000, 302999),
  ];
}

async function loadUniverse() {
  const codes = candidateCodes();
  const out = new Map();
  for (let i = 0; i < codes.length; i += 500) {
    let text = null;
    for (let t = 0; t < 8 && text === null; t++) {
      try {
        const res = await fetch('https://qt.gtimg.cn/q=' + codes.slice(i, i + 500).join(','), { signal: AbortSignal.timeout(15000) });
        const body = new TextDecoder('gbk').decode(await res.arrayBuffer());
        if (body.startsWith('v_')) text = body;
      } catch { /* retry */ }
      if (text === null) await sleep(1500 * (t + 1));
    }
    if (text === null) { console.warn('行情批次失败', i); continue; }
    for (const m of text.matchAll(/v_(s[hz]\d{6})="([^"]*)"/g)) {
      const p = m[2].split('~');
      if (!p[1] || !(+p[3] > 0)) continue;           // 无效 / 无报价
      out.set(m[1], { sym: m[1], code: p[2], name: p[1].replace(/\s/g, ''), turn: parseFloat(p[38]), fmv: parseFloat(p[44]) });
    }
  }
  return out;
}

// ---------- 2. K 线（腾讯前复权日线，多主机轮换 + 全局冷却） ----------
const HOSTS = [
  'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get',
  'https://ifzq.gtimg.cn/appstock/app/fqkline/get',
  'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get',
];
let blockedUntil = 0, hostIdx = 0, blockStrikes = 0;

// 开跑前先等接口限流解除（上一次批量扫描后通常会限流几分钟）
async function waitForApi() {
  for (let i = 0; i < WAIT_TRIES; i++) {
    try {
      const res = await fetch(`${HOSTS[0]}?param=sh600519,day,,,5,qfq`, { signal: AbortSignal.timeout(10000) });
      const text = await res.text();
      if (text.trimStart().startsWith('{')) return true;
    } catch { /* retry */ }
    if (i % 3 === 0) console.log(`  接口限流中，等待恢复… (${i * 8}s)`);
    await sleep(8000);
  }
  return false;
}

async function fetchDaily(sym) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const wait = blockedUntil - Date.now();
    if (wait > 0) { await sleep(wait); continue; }
    const host = HOSTS[hostIdx % HOSTS.length];
    try {
      const res = await fetch(`${host}?param=${sym},day,,,${KLINE_BARS},qfq`, { signal: AbortSignal.timeout(15000) });
      const text = await res.text();
      if (text.trimStart().startsWith('{')) {
        const d = JSON.parse(text);
        const ks = d?.data?.[sym]?.qfqday;
        if (!ks) return [];                          // 正常返回但无数据（新股/退市）
        blockStrikes = 0;
        return ks.map(k => ({ date: k[0], open: +k[1], close: +k[2], high: +k[3], low: +k[4], vol: +(k[5] || 0) }));
      }
      // 被 WAF 拦截：轮换主机并全局冷却
      hostIdx++;
      blockStrikes = Math.min(blockStrikes + 1, 6);
      blockedUntil = Date.now() + 4000 * blockStrikes;
    } catch {
      hostIdx++;
      await sleep(500 + attempt * 500);
    }
  }
  return null;
}

function toWeekly(dk) {
  const out = []; let cur = null;
  for (const d of dk) {
    const dt = new Date(d.date + 'T00:00:00Z');
    const mon = new Date(dt - ((dt.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
    if (mon !== cur) { out.push({ ...d }); cur = mon; }
    else { const w = out[out.length - 1]; w.high = Math.max(w.high, d.high); w.low = Math.min(w.low, d.low); w.close = d.close; w.vol += d.vol; }
  }
  return out;
}

// ---------- 3. 主流程 ----------
const WEEK = { 白线之上: 2, 黄线之上: 1, 黄线之下: 0, 数据不足: -1 };
const KEYS = ['B1', 'B2', 'B3', '砖型图', '单针下20', '主线突破'];
const r1 = x => Math.round(x * 100) / 100;

console.log('加载股票池…');
let universe = [...(await loadUniverse()).values()];
if (LIMIT) universe = universe.slice(0, LIMIT);
console.log('有效股票', universe.length);
if (!LIMIT && universe.length < 3000) { console.error('股票池异常（过少），中止且不覆盖 data.json'); process.exit(1); }

const results = [];
const dateCount = {};
const allDates = new Set();
let failed = 0, done = 0, lastLog = 0;
const queue = [...universe];
const t0 = Date.now();
if (!LIMIT) { console.log('检测接口状态…'); await waitForApi(); }

async function worker() {
  while (queue.length) {
    const info = queue.pop();
    const dk = await fetchDaily(info.sym);
    done++;
    if (!dk || dk.length < 60) { failed++; continue; }
    const last = dk[dk.length - 1].date;
    dateCount[last] = (dateCount[last] || 0) + 1;
    const s = scoreStock(dk, toWeekly(dk), { fv: info.fmv, code: info.code, st: /ST/i.test(info.name || '') });
    if (s) { const totalBars = dk.length; const recent = dk.slice(-KEEP_BARS); for (const d of recent) allDates.add(d.date); results.push({ ...info, last, dk: recent, totalBars, s }); }
    if (Date.now() - lastLog > 3000) { lastLog = Date.now(); console.log(`  ${done}/${universe.length}  ${((Date.now() - t0) / 1000).toFixed(0)}s  host=${hostIdx % HOSTS.length} blocked=${blockedUntil > Date.now()}`); }
    await sleep(SLEEP_MS);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

// 以出现最多的最后交易日为"数据日期"，过滤掉停牌股（最后一根K线早于该日）
const date = Object.entries(dateCount).sort((a, b) => b[1] - a[1])[0]?.[0];
const dates = [...allDates].sort();
const dateIdx = new Map(dates.map((d, i) => [d, i]));
const stocks = [], details = {}, kfiles = [];
const r2 = x => Math.round(x * 100) / 100;
for (const r of results) {
  if (r.last !== date) continue;
  const s = r.s;
  const row = {
    c: r.code, n: r.name, p: r1(s.price), g: r1(s.chg),
    s: KEYS.map(k => s.scores[k]),
    w: WEEK[s.weekPos], y: s.whiteAboveYellow ? 1 : 0, j: r1(s.latestJ), v: r1(s.volRatio),
    m: s.macdAdj,   // MACD 辅助加减分（已并入 s 的 B1/B2/B3）
  };
  if (/ST/i.test(r.name)) row.st = 1;
  if (s.b1VolDownCap) row.b1c = 1;   // B1 相比昨日放量下跌（非黄白线间靠近黄线）→ 封顶 75 分
  if (s.b1VolDownExc) row.b1x = 1;   // B1 相比昨日放量下跌，但黄白线间更靠近黄线 → 例外不封顶
  // 主力出货六种方式：dh=1 一票否决（全部策略 0 分）；dm=MEDIUM 命中条数（每条 −30）；dd=信号明细
  if (s.distItems && s.distItems.length) {
    if (s.distVeto) row.dh = 1;
    if (s.distMed) row.dm = s.distMed;
    row.dd = s.distItems.map(x => [x.id, x.level === 'HIGH' ? 'H' : 'M', x.date, x.detail]);
  }
  // 可交易性字段：a=今日成交额(亿元,估算)  l=上市交易日数  zt=今日涨停封板/一字板
  const kb = r.dk[r.dk.length - 1], kp = r.dk[r.dk.length - 2];
  row.o = r1(kb.open);   // 今日开盘价（用于判断放量大阴线实体跌幅）
  const chgT = (kb.close - kp.close) / kp.close * 100;
  const limPct = /ST/i.test(r.name) ? 5 : /^(30|68)/.test(r.code) ? 20 : 10;
  // 腾讯科创板（688/689）日K成交量单位是股，主板/创业板是手（×100 股）
  row.a = r1((/^68/.test(r.code) ? kb.vol : kb.vol * 100) * kb.close / 1e8);
  row.l = r.totalBars;
  if (kb.close >= kb.high && chgT >= limPct - 0.3) row.zt = 1;
  if ((s.details.B3.reasons || []).some(x => /^非小阳线/.test(x.t))) row.b3c = 1;   // B3 非小阳线封顶标记（资金/活跃市值加分后仍须 ≤70）
  // 换手率警戒线：今日换手取行情字段38(%)，近10日按成交量比例折算（流通股本不变假设），流通市值取字段44(亿)
  if (isFinite(r.turn) && r.turn >= 0 && r.fmv > 0 && kb.vol > 0) {
    const turns = r.dk.slice(-TURN.RECENT).map(d => r.turn * d.vol / kb.vol);
    row.t = r1(r.turn); row.tx = r1(Math.max(...turns)); row.tn = turns.filter(x => x >= TURN.WARN).length; row.fv = Math.round(r.fmv);
  }
  const turnPen = turnoverRisk(row).pen;   // ≤0
  if (turnPen) row.s = row.s.map(v => Math.max(0, Math.min(100, v + turnPen)));
  // 近20根K线的形态签名（经典模板匹配 / 踩坑记忆用）
  const sig = shapeSignature(r.dk.slice(-20));
  if (sig) row.sh = encodeShape(sig);
  // 各策略止损价 / 止盈价（与详情页交易计划共用 calcTradePlan；K线先取两位小数与列表图表一致）
  const barsP = r.dk.slice(-60).map(d => ({ date: d.date, open: r2(d.open), high: r2(d.high), low: r2(d.low), close: r2(d.close) }));
  row.sl = PLAN_KEYS.map(k => { const p = calcTradePlan(barsP, k); return p ? p.stop : null; });
  row.tg = PLAN_KEYS.map((k, i) => { const p = calcTradePlan(barsP, k, row.s[i]); return p && p.target != null ? p.target : null; });
  stocks.push(row);
  // 图表用日K：[[日期索引, 开, 高, 低, 收, 量(手)], ...]
  kfiles.push([r.code, JSON.stringify({ c: r.code, b: r.dk.map(d => [dateIdx.get(d.date), r2(d.open), r2(d.high), r2(d.low), r2(d.close), Math.round(d.vol)]) })]);
  if (Math.max(...row.s) >= 50) {           // 只保留有看点的股票的评分明细，控制体积（含 MACD/换手调整后的分数）
    details[r.code] = { ...Object.fromEntries(KEYS.map(k => [k, s.details[k].reasons.map(x => [x.t, x.v])])), MACD: s.macdReasons.map(x => [x.t, x.v]) };
  }
}
stocks.sort((a, b) => Math.max(...b.s) - Math.max(...a.s));

if (results.length < universe.length * 0.5) { console.error(`有效结果过少 ${results.length}/${universe.length}，中止且不覆盖 data.json`); process.exit(1); }
// 写出每只股票的K线文件（先清空旧目录，避免残留退市/停牌股）
fs.mkdirSync(KLINE_DIR, { recursive: true });
for (const f of fs.readdirSync(KLINE_DIR)) if (f.endsWith('.json')) fs.unlinkSync(path.join(KLINE_DIR, f));
for (const [code, body] of kfiles) fs.writeFileSync(path.join(KLINE_DIR, code + '.json'), body);

fs.writeFileSync(OUT, JSON.stringify({
  date, generated: new Date().toISOString(), keys: KEYS, amtFix: 1,
  total: stocks.length, failed, stocks, details, dates,
}));
const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
console.log(`完成: 数据日期 ${date}, 入选 ${stocks.length} 只, 失败 ${failed}, 明细 ${Object.keys(details).length} 只, data.json ${kb}KB, 用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);

// ---------- 4. 资金流/筹码补充（腾讯自选股 WeStock CLI 批量，约 3~5 分钟；失败不影响主扫描结果）----------
if (!LIMIT && !process.env.SKIP_FLOW) {
  console.log('拉取主力资金与筹码（腾讯自选股 WeStock）…');
  try {
    execFileSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'flow.mjs')], { stdio: 'inherit', timeout: 30 * 60 * 1000 });
  } catch (e) { console.warn('资金流/筹码补充失败（不影响评分数据）:', e.message); }
}

// ---------- 5. 活跃市值（指南针 0AMV 复刻）+ 复盘验证：先算活跃市值写入 site/amv.json，再验证昨日评分 > 80 ----------
if (!LIMIT) {
  try {
    execFileSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'amv.mjs')], { stdio: 'inherit', timeout: 5 * 60 * 1000 });
  } catch (e) { console.warn('活跃市值计算失败（不影响评分数据）:', e.message); }
  try {
    execFileSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'hotflow.mjs')], { stdio: 'inherit', timeout: 5 * 60 * 1000 });
  } catch (e) { console.warn('多头资金热点记录失败（不影响评分数据）:', e.message); }
  try {
    execFileSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'review.mjs')], { stdio: 'inherit', timeout: 60 * 1000 });
  } catch (e) { console.warn('复盘验证失败（不影响评分数据）:', e.message); }
}
