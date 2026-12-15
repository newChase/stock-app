// 为已生成的 data.json 补充"可交易性"字段（不重新请求行情，直接用 site/kline 里的日K推算）
// 字段：a=今日成交额(亿元,估算)  l=上市交易日数(封顶400)  zt=今日涨停封板/一字板
// 新版 scan.mjs 会直接输出这些字段，本脚本仅用于给旧数据补齐
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { shapeSignature, encodeShape } = createRequire(import.meta.url)('../site/scorer.js');

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const dataFile = path.join(root, 'data.json');
const d = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
const r1 = x => Math.round(x * 100) / 100;
let patched = 0, missing = 0;
for (const row of d.stocks) {
  const kf = path.join(root, 'kline', row.c + '.json');
  if (!fs.existsSync(kf)) { missing++; continue; }
  const b = JSON.parse(fs.readFileSync(kf, 'utf8')).b;
  if (!b || b.length < 2) { missing++; continue; }
  const kb = b[b.length - 1], kp = b[b.length - 2];
  const [o, h, l, c, v] = [kb[1], kb[2], kb[3], kb[4], kb[5]];
  const chg = (c - kp[4]) / kp[4] * 100;
  const lim = /ST/i.test(row.n) ? 5 : /^(30|68)/.test(row.c) ? 20 : 10;
  row.a = r1(v * 100 * c / 1e8);
  row.l = b.length < 400 ? b.length : 400;
  if (c >= h && chg >= lim - 0.3) row.zt = 1;
  // 形态签名 sh：近20根K线（收盘位置+量能比）
  const bars = b.map(k => ({ open: k[1], high: k[2], low: k[3], close: k[4], vol: k[5] }));
  const sig = shapeSignature(bars);
  if (sig) row.sh = encodeShape(sig);
  patched++;
}
fs.writeFileSync(dataFile, JSON.stringify(d));
const cnt = { st: 0, new: 0, zt: 0, lowAmt: 0, lowPrice: 0 };
for (const r of d.stocks) {
  if (r.st) cnt.st++;
  if ((r.l || 0) < 240) cnt.new++;
  if (r.zt) cnt.zt++;
  if (r.a < 1) cnt.lowAmt++;
  if (r.p < 2) cnt.lowPrice++;
}
console.log('已补充', patched, '只，缺失K线', missing, '只；分布：', cnt);
