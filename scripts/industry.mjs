// 拉取全市场股票所属行业（东方财富行情列表 f100 字段），输出 site/industry.json：{ updated, count, map:{ 代码: 行业 } }
// 用法: node scripts/industry.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', 'industry.json');
const FS = 'm:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23';
const BASE = 'https://push2.eastmoney.com/api/qt/clist/get';
const UA = { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://quote.eastmoney.com/' };

async function fetchPage(pn) {
  const url = `${BASE}?pn=${pn}&pz=100&po=1&np=1&fltt=2&invt=2&fid=f12&fs=${FS}&fields=f12,f14,f100`;
  for (let t = 0; t < 3; t++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      const d = j && j.data;
      if (d && Array.isArray(d.diff)) return { total: d.total || 0, diff: d.diff };
    } catch (e) { if (t === 2) throw e; await new Promise(r => setTimeout(r, 800 * (t + 1))); }
  }
  return { total: 0, diff: [] };
}

const first = await fetchPage(1);
const total = first.total;
const pages = Math.max(1, Math.ceil(total / 100));
console.log(`行业列表：共 ${total} 只，${pages} 页`);
const map = {};
const addAll = diff => { for (const x of diff) if (x && x.f12 && x.f100) map[String(x.f12)] = String(x.f100).replace(/[ⅡⅢ]+$/, ''); };
addAll(first.diff);
let cursor = 2;
const worker = async () => {
  while (cursor <= pages) {
    const pn = cursor++;
    const pg = await fetchPage(pn);
    addAll(pg.diff);
  }
};
await Promise.all(Array.from({ length: 6 }, worker));
const count = Object.keys(map).length;
if (count < 3000) { console.error('行业数据过少，中止且不覆盖:', count); process.exit(1); }
fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), count, map }));
console.log(`完成: ${count} 只写入 ${OUT}（${(fs.statSync(OUT).size / 1024).toFixed(0)}KB）`);
