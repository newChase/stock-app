// 指南针 0AMV（活跃市值 / 活筹指数）复刻：读取本次扫描的 site/data.json + site/kline/*.json，计算逐股活筹池并汇总。
// 公式来自公开复刻研究（WdBlink/compass-0amv-imitate，与官方 64 日读数对照）：
//   q[i,t] = 当日换手率；f[i,t] = q + (12/13)·(1−q)·f[i,t−1]；V[i,t] = close·float_shares·f；0AMV = ΣV。
// 历史换手按当日成交量相对最新成交量折算（流通股本不变假设，与换手率警戒线口径一致）。
// 输出 site/amv.json：{date, level, chg, signal, regime, history:[{d,l,c,s,reg}]}（近 180 个交易日）。
// 同时把「活跃市值调整」（scorer.js → amvAdjust）应用到 site/data.json 各策略分数（基于 flow.mjs 的 r.b 基础分重算，重复运行不叠加）。
// 用法: node scripts/amv.mjs [--data site/data.json --kline site/kline --out site/amv.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { amvAdjust, planRR } = require(path.join(ROOT, 'site', 'scorer.js'));
const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const DATA_FILE = path.resolve(arg('--data', path.join(ROOT, 'site', 'data.json')));
const KLINE_DIR = path.resolve(arg('--kline', path.join(ROOT, 'site', 'kline')));
const OUT_FILE = path.resolve(arg('--out', path.join(ROOT, 'site', 'amv.json')));

const DECAY = 12 / 13, INIT_WINDOW = 32;
// 点位对齐系数：把复刻点位缩放到指南针官方显示量级（用 2026-07-27~10-30 官方 64 日读数均值比例标定；不影响日涨跌幅）
const LEVEL_FACTOR = 1.03255e-8;   // CNY 合计 → 官方量级点位
const HISTORY_DAYS = 180;
const isA = c => /^(600|601|603|605|688|689|000|001|002|003|300|301|302)/.test(c);

const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
const dates = d.dates || [];
const stocks = (d.stocks || []).filter(r => isA(r.c));
const S = stocks.length;
if (!S) { console.error('amv: 没有可用股票'); process.exit(1); }

// 先扫描各股 K 线得到实际用到的日期索引范围（data.dates 可能包含更早的历史日期）
const files = new Array(S);
let minIdx = Infinity, maxIdx = -Infinity;
for (let i = 0; i < S; i++) {
  const code = stocks[i].c;
  try {
    const k = JSON.parse(fs.readFileSync(path.join(KLINE_DIR, code + '.json'), 'utf8'));
    const b = k && k.b;
    if (!b || !b.length) continue;
    files[i] = b;
    if (b[0][0] < minIdx) minIdx = b[0][0];
    if (b[b.length - 1][0] > maxIdx) maxIdx = b[b.length - 1][0];
  } catch { /* 停牌/无 K 线 */ }
}
if (!isFinite(minIdx) || maxIdx < minIdx) { console.error('amv: 没有可用的 K 线数据'); process.exit(1); }
const nD = maxIdx - minIdx + 1;
if (nD > 500) { console.error('amv: K 线日期跨度过大', nD); process.exit(1); }

const close = Array.from({ length: nD }, () => new Float64Array(S));
const q = Array.from({ length: nD }, () => new Float64Array(S));
const has = Array.from({ length: nD }, () => new Uint8Array(S));
const fsh = new Float64Array(S);
for (let i = 0; i < S; i++) {
  const r = stocks[i], b = files[i];
  if (!b || !b.length || !(r.p > 0) || !(r.fv > 0)) continue;
  fsh[i] = r.fv * 1e8 / r.p;
  const last = b[b.length - 1];
  const lastVol = last[5];
  for (const x of b) {
    const t = x[0] - minIdx;
    if (t < 0 || t >= nD) continue;
    const c = x[4], vol = x[5];
    if (!(c > 0)) continue;
    close[t][i] = c; has[t][i] = 1;
    let qq = (r.t != null && lastVol > 0) ? (r.t / 100) * vol / lastVol : (vol * 100) / fsh[i];
    if (!(qq >= 0)) qq = 0;
    if (qq > 1) qq = 1;
    q[t][i] = qq;
  }
}

// 逐股活筹比例 f（robust 初始化：前 32 个交易日用截至当日的换手中位数估计初始池；停牌日冻结）
const prev = new Float64Array(S), out = Array.from({ length: nD }, () => new Float64Array(S));
const intercept = new Float64Array(S), retained = new Float64Array(S).fill(1);
const qbuf = Array.from({ length: INIT_WINDOW + 2 }, () => new Float64Array(S));
for (let t = 0; t < nD; t++) {
  for (let i = 0; i < S; i++) qbuf[t % qbuf.length][i] = q[t][i];
  for (let i = 0; i < S; i++) {
    const quoted = has[t][i] === 1;
    const qv = q[t][i];
    const keep = quoted ? DECAY * (1 - qv) : 1.0;
    if (t < INIT_WINDOW) {
      const arr = new Float64Array(t + 1);
      for (let s = 0; s <= t; s++) arr[s] = qbuf[s % qbuf.length][i];
      arr.sort();
      const med = arr[arr.length >> 1];
      const seed = med / Math.max(1 - DECAY * (1 - med), 1e-6);
      intercept[i] = qv + keep * intercept[i];
      retained[i] = keep * retained[i];
      const pv = intercept[i] + retained[i] * seed;
      out[t][i] = quoted ? pv : (t ? out[t - 1][i] : 0);
    } else {
      const pv = qv + keep * prev[i];
      prev[i] = pv;
      out[t][i] = pv;
    }
  }
  if (t === INIT_WINDOW - 1) for (let i = 0; i < S; i++) prev[i] = out[INIT_WINDOW - 1][i];
}

// 汇总 0AMV：停牌日沿用上一笔活筹市值
const levels = new Float64Array(nD);
const lastVal = new Float64Array(S);
for (let t = 0; t < nD; t++) {
  let sum = 0;
  for (let i = 0; i < S; i++) {
    if (has[t][i] === 1 && fsh[i] > 0) lastVal[i] = close[t][i] * fsh[i] * out[t][i];
    sum += lastVal[i];
  }
  levels[t] = sum * LEVEL_FACTOR;
}

const r1 = x => Math.round(x * 10) / 10;
const r2 = x => Math.round(x * 100) / 100;
const signalOf = c => c >= 4 ? 2 : c >= 0 ? 1 : c > -2 ? 0 : c > -2.3 ? -1 : -2;
let regime = 0;
const all = [];
for (let t = 0; t < nD; t++) {
  const date = dates[minIdx + t];
  if (!date) continue;
  const chg = t > 0 && levels[t - 1] > 0 ? (levels[t] / levels[t - 1] - 1) * 100 : null;
  if (chg == null) continue;
  const sig = signalOf(chg);
  if (chg >= 4) regime = 1; else if (chg <= -2.3) regime = -1;
  all.push({ d: date, l: r1(levels[t]), c: r2(chg), s: sig, reg: regime });
}
if (!all.length) { console.error('amv: 无有效数据'); process.exit(1); }
// 去掉开头可能存在的异常巨额跳变日（第一根 K 线贡献从 0 跳升），并截取近 HISTORY_DAYS 天
let start = 0;
for (let i = 0; i < all.length; i++) { if (Math.abs(all[i].c) < 30) { start = i; break; } }
const hist = all.slice(Math.max(start, all.length - HISTORY_DAYS));
const last = hist[hist.length - 1];
const result = {
  date: last.d,
  updated: new Date().toISOString(),
  level: last.l,
  chg: last.c,
  signal: last.s,     // 2 多头确认(≥+4%) / 1 震荡(0~4%) / 0 偏弱(-2~0) / -1 预警(-2.3~-2) / -2 空头(≤-2.3%)
  regime: last.reg,   // 1 多头区间 / 0 中性 / -1 空头区间（按 ≥+4% 翻多、≤-2.3% 翻空的状态机）
  history: hist,
};
fs.writeFileSync(OUT_FILE, JSON.stringify(result));
console.log(`amv: ${last.d} 点位 ${last.l} 日涨跌 ${last.c > 0 ? '+' : ''}${last.c}% 信号 ${last.s} 区间 ${last.reg} 历史 ${hist.length} 天`);

// ---------- 应用/更新「活跃市值调整」到评分（不改动 r.b / r.fa / r.fa2，只用它们重算最终 r.s）----------
const hist20 = hist.slice(-20);
const ma20 = hist20.length ? hist20.reduce((s, x) => s + x.l, 0) / hist20.length : null;
const maDev = ma20 ? (last.l / ma20 - 1) * 100 : null;
// AMV 5日变化：主线突破的入场环境门控（回测：AMV5日≥0 才出手；<0 封顶 35 分）
const a5 = hist.length >= 6 && hist[hist.length - 6].l > 0 ? (last.l / hist[hist.length - 6].l - 1) * 100 : null;
const keysN = Array.isArray(d.keys) && d.keys.length >= 5 ? d.keys : ['B1', 'B2', 'B3', '砖型图', '单针下20', '主线突破'];
const boIdx = keysN.indexOf('主线突破');
const b3Cap = r => {
  if (r.b3c === 1) return true;
  const rs = d.details && d.details[r.c] && d.details[r.c].B3;
  return Array.isArray(rs) && rs.some(x => /^非小阳线/.test(String(Array.isArray(x) ? x[0] : (x && x.t) || '')));
};
let avN = 0; const avDist = {};
for (const r of d.stocks) {
  const genFa = r.fa || 0, b2Fa = r.fa2 != null ? r.fa2 : genFa;
  const prevGen = r.av || 0, prevB2 = r.av2 != null ? r.av2 : prevGen;
  const base = r.b ? r.b : r.s.map((v, i) => Math.max(0, v - (keysN[i] === 'B2' ? prevB2 : keysN[i] === '主线突破' ? 0 : prevGen)));
  const avGen = amvAdjust(last.c, maDev, 'B1').adj;
  const avB2 = amvAdjust(last.c, maDev, 'B2').adj;
  r.av = avGen;
  if (avB2 !== avGen) r.av2 = avB2; else delete r.av2;
  r.s = base.map((v, i) => {
    if (!(v > 0)) return 0;
    const k = keysN[i];
    // 主线突破为纯量价策略：AMV 只做 5 日门控，不叠加当日/均线加减分
    const fa = k === 'B2' ? b2Fa : k === '主线突破' ? 0 : genFa;
    const av = k === 'B2' ? avB2 : k === '主线突破' ? 0 : avGen;
    return Math.max(0, Math.min(100, v + fa + av));
  });
  if (r.b1c === 1 && r.s[0] > 75) r.s[0] = 75;   // B1 放量下跌封顶在 AMV 加分后仍生效
  if (r.s[2] > 70 && b3Cap(r)) r.s[2] = 70;
  if (boIdx >= 0 && r.s.length > boIdx) {
    const raw = r.s[boIdx] || 0;
    if (a5 == null) { delete r.bk; }
    else {
      r.bk = a5 < 0 ? 0 : 1;
      if (a5 < 0) r.s[boIdx] = Math.min(raw, 35);
    }
    const det = d.details && d.details[r.c] && d.details[r.c]['主线突破'];
    if (Array.isArray(det) && a5 != null) {
      const kept = det.filter(x => !/^AMV 5日/.test(String(Array.isArray(x) ? x[0] : (x && x.t) || '')));
      kept.push(a5 < 0
        ? ['AMV 5日 ' + a5.toFixed(2) + '% <0（环境不符：主线突破暂停开仓，封顶35分）', 35 - raw]
        : ['AMV 5日 ' + (a5 > 0 ? '+' : '') + a5.toFixed(2) + '% ≥0（环境符合，不额外加减分）', 0]);
      d.details[r.c]['主线突破'] = kept;
    }
  }
  // 评分挂钩止盈价：评分 80~89 +0.5R、≥90 +1R（仅 B1/B2/B3）；基础分已含换手/资金/筹码/活跃市值调整
  if (Array.isArray(r.sl) && r.p > 0) {
    r.tg = keysN.map((k, i) => {
      if (r.sl[i] == null) return null;
      const risk = r.p - r.sl[i]; if (!(risk > 0)) return null;
      const rr = planRR(k, r.s[i]);
      if (k === '砖型图') return +Math.max(r.p * 1.05, r.p + 1.5 * risk).toFixed(2);
      return rr != null ? +(r.p + rr * risk).toFixed(2) : null;
    });
  }
  if (avGen) { avN++; avDist[avGen] = (avDist[avGen] || 0) + 1; }
}
d.amvAt = new Date().toISOString();
fs.writeFileSync(DATA_FILE, JSON.stringify(d));
console.log(`amv 调整: 活跃市值相对20日均线 ${maDev == null ? '-' : (maDev > 0 ? '+' : '') + maDev.toFixed(2) + '%'} → 调整 ${amvAdjust(last.c, maDev, 'B1').adj > 0 ? '+' : ''}${amvAdjust(last.c, maDev, 'B1').adj} 分（${avN} 只）`);
