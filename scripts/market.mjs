// 生成大盘量价与市场情绪 site/market.json：三大指数涨跌/量比 + 全市场涨跌家数/成交额/涨跌停
// 数据：腾讯指数日K（sh000001/sz399001/sz399006）+ 本次扫描 site/data.json
// 用法: node scripts/market.mjs
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
dns.setDefaultResultOrder('ipv4first');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'site', 'data.json');
const OUT = path.join(ROOT, 'site', 'market.json');
const HOSTS = [
  'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get',
  'https://ifzq.gtimg.cn/appstock/app/fqkline/get',
  'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get',
];
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = x => Math.round(x * 100) / 100;

async function fetchIndex(sym) {
  let lastErr = null;
  for (let h = 0; h < HOSTS.length; h++) {
    for (let t = 0; t < 2; t++) {
      try {
        const res = await fetch(`${HOSTS[h]}?param=${sym},day,,,60,qfq`, { headers: UA, signal: AbortSignal.timeout(15000) });
        const text = await res.text();
        if (!text.trimStart().startsWith('{')) throw new Error('接口被限流');
        const j = JSON.parse(text);
        const node = (j && j.data && j.data[sym]) || {};
        const ks = node.qfqday || node.day;
        if (!Array.isArray(ks) || ks.length < 22) throw new Error('无指数数据');
        return ks.map(k => ({ d: String(k[0]).slice(0, 10), o: +k[1], c: +k[2], h: +k[3], l: +k[4], v: +(k[5] || 0) }));
      } catch (e) { lastErr = e; if (t === 0) await sleep(800); }
    }
  }
  throw lastErr || new Error('fetch index failed ' + sym);
}

function indexStats(rows) {
  const n = rows.length;
  const t = rows[n - 1], p = rows[n - 2];
  const pct = (t.c / p.c - 1) * 100;
  const avg5 = rows.slice(n - 6, n - 1).reduce((s, x) => s + x.v, 0) / 5;
  const avg20 = rows.slice(n - 21, n - 1).reduce((s, x) => s + x.v, 0) / 20;
  const vrPrev = p.v > 0 ? t.v / p.v : 1;
  const vr5 = avg5 > 0 ? t.v / avg5 : 1;
  const vr20 = avg20 > 0 ? t.v / avg20 : 1;
  let signal = { k: 'flat', label: '震荡', level: 'neutral' };
  if (pct > 0.05 && vrPrev < 1) signal = { k: 'shrink_up', label: '缩量上涨', level: 'warn' };
  else if (pct > 0.2 && vrPrev >= 1.15) signal = { k: 'heavy_up', label: '放量上涨', level: 'ok' };
  else if (pct < -0.05 && vrPrev > 1.05) signal = { k: 'heavy_down', label: '放量下跌', level: 'risk' };
  else if (Math.abs(pct) <= 0.2 && vrPrev > 1.2) signal = { k: 'heavy_stall', label: '放量滞涨', level: 'warn' };
  else if (pct < -0.05 && vrPrev <= 1) signal = { k: 'shrink_down', label: '缩量下跌', level: 'neutral' };
  return {
    date: t.d, close: r2(t.c), pct: r2(pct),
    volPrevRatio: r2(vrPrev), volRatio5: r2(vr5), volRatio20: r2(vr20),
    signal,
    history: rows.slice(-6).map((x, i, arr) => {
      const prev = i > 0 ? arr[i - 1] : rows[n - 7];
      return { d: x.d, pct: r2((x.c / prev.c - 1) * 100), vr: r2(prev.v > 0 ? x.v / prev.v : 1) };
    }).slice(-5),
  };
}

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
if (!data || !Array.isArray(data.stocks) || data.stocks.length < 3000) { console.error('data.json 异常，跳过 market'); process.exit(1); }
const dataDate = String(data.date || '');

console.log('拉取指数日K…');
const out = { updated: new Date().toISOString(), date: dataDate, indices: {}, breadth: {}, signals: [] };
for (const [key, sym, name] of [['sh', 'sh000001', '上证指数'], ['sz', 'sz399001', '深证成指'], ['cyb', 'sz399006', '创业板指']]) {
  const rows = await fetchIndex(sym);
  const use = rows.filter(r => !dataDate || r.d <= dataDate);
  if (use.length < 22) throw new Error(sym + ' 与数据日期不匹配');
  const st = indexStats(use);
  out.indices[key] = { sym, name, ...st };
  if (key !== 'sh') await sleep(300);
}

// 全市场情绪（来自全市场扫描结果）
let up = 0, down = 0, flat = 0, limitUp = 0, limitDown = 0, amount = 0;
const gs = [];
for (const r of data.stocks) {
  if (r.g != null && Number.isFinite(r.g)) {
    if (r.g > 0.001) up++; else if (r.g < -0.001) down++; else flat++;
    gs.push(r.g);
    if (r.g <= -9.8) limitDown++;
  }
  if (r.a != null && Number.isFinite(r.a)) amount += (!data.amtFix && /^68/.test(r.c)) ? r.a / 100 : r.a;
  if (r.zt) limitUp++;
}
gs.sort((a, b) => a - b);
const medianPct = gs.length ? gs[Math.floor(gs.length / 2)] : null;
out.breadth = { up, down, flat, limitUp, limitDown, amount: Math.round(amount), medianPct: medianPct == null ? null : r2(medianPct) };

const sh = out.indices.sh, sz = out.indices.sz, cyb = out.indices.cyb;
const sig = [];
if (sh.signal.k === 'shrink_up') {
  const sev = sh.volRatio5 < 0.85 ? '明显缩量' : '温和缩量';
  sig.push({ k: 'shrink_up', level: 'warn', title: '大盘缩量上涨',
    text: `上证 ${sh.pct >= 0 ? '+' : ''}${sh.pct}% 但成交量较昨日缩小 ${Math.round((1 - sh.volPrevRatio) * 100)}%（5日均量 ${sh.volRatio5}x、20日均量 ${sh.volRatio20}x，${sev}）：增量资金不足，反弹容易冲高回落，不追高、控制仓位。` });
}
if (sh.signal.k === 'heavy_down') sig.push({ k: 'heavy_down', level: 'risk', title: '大盘放量下跌', text: `上证 ${sh.pct}% 且成交量较昨日放大 ${Math.round((sh.volPrevRatio - 1) * 100)}%：抛压集中释放，次日易惯性下探，不接飞刀、等缩量止跌。` });
if (sh.signal.k === 'heavy_stall') sig.push({ k: 'heavy_stall', level: 'warn', title: '大盘放量滞涨', text: `上证 ${sh.pct >= 0 ? '+' : ''}${sh.pct}% 但成交明显放大（昨日 ${sh.volPrevRatio}x）：多空分歧加大，警惕高位回落。` });
if (sh.signal.k === 'shrink_down') sig.push({ k: 'shrink_down', level: 'neutral', title: '大盘缩量下跌', text: `上证 ${sh.pct}% 且缩量：抛压有所衰减，但未放量收涨前只算企稳观察，不急于抄底。` });
if (sh.signal.k === 'heavy_up') sig.push({ k: 'heavy_up', level: 'ok', title: '大盘放量上涨', text: `上证 +${sh.pct}% 且成交量较昨日放大 ${Math.round((sh.volPrevRatio - 1) * 100)}%：量价配合较好，可重点看强势主线，仍按个股纪律执行。` });
if (sh.pct > 0.2 && down > up * 1.1) sig.push({ k: 'breadth_div', level: 'warn', title: '指数与个股分化', text: `上证涨 ${sh.pct}%，但全市场下跌 ${down} 家 > 上涨 ${up} 家（权重护盘/赚指数不赚钱），题材接力弱，谨防冲高回落。` });
if (sh.pct < -0.2 && up > down * 1.1) sig.push({ k: 'breadth_resist', level: 'neutral', title: '指数跌个股强', text: `上证跌 ${sh.pct}%，但全市场上涨 ${up} 家 > 下跌 ${down} 家，小盘/题材相对活跃，注意权重拖累。` });
if (up > down * 2.5 && up > 2500) sig.push({ k: 'broad_up', level: 'ok', title: '普涨', text: `全市场上涨 ${up} 家 / 下跌 ${down} 家，赚钱效应好；仍需看成交额能否持续放大。` });
if (down > up * 2.5 && down > 2500) sig.push({ k: 'broad_down', level: 'risk', title: '普跌', text: `全市场下跌 ${down} 家 / 上涨 ${up} 家，亏钱效应明显，控制仓位、不抄底。` });
if (sh.volRatio20 < 0.8) sig.push({ k: 'low_vol20', level: 'warn', title: '量能低于20日均量', text: `上证成交量仅为近20日均量的 ${sh.volRatio20}x，市场偏冷清；存量博弈下持续性差，只做最强主线。` });
out.signals = sig;

fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`大盘 ${out.date}：上证 ${sh.pct >= 0 ? '+' : ''}${sh.pct}%（量 ${sh.volPrevRatio}x/昨，${sh.signal.label}）深成 ${sz.pct >= 0 ? '+' : ''}${sz.pct}% 创业板 ${cyb.pct >= 0 ? '+' : ''}${cyb.pct}%；涨 ${up} 跌 ${down}，成交 ${out.breadth.amount} 亿，信号 ${sig.map(x => x.title).join('、') || '无'} → ${path.relative(ROOT, OUT)}`);
