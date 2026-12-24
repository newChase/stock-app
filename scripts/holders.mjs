// 拉取东方财富数据中心十大流通股东：识别社保基金、养老金、汇金/证金、大基金、国新诚通、国家基金等“国家队”属性，输出 site/holders.json
// 使用 datacenter.eastmoney.com 报表接口（GitHub Actions 可访问）。
// 用法: node scripts/holders.mjs
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
dns.setDefaultResultOrder('ipv4first');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site', 'holders.json');
const BASE = 'https://datacenter.eastmoney.com/api/data/v1/get';
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Referer': 'https://data.eastmoney.com/',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};
const COLS = 'SECURITY_CODE,SECURITY_NAME_ABBR,END_DATE,HOLDER_NAME,HOLDER_TYPE,HOLD_NUM,FREE_HOLDNUM_RATIO,HOLDER_RANK';
const TAG_ORDER = ['社保基金', '养老金', '汇金证金', '大基金', '国新诚通', '国家基金'];
const MIN_QUARTER_ROWS = 20000;   // 最新季度需有足够多股东记录，避免财报披露初期选到不完整季度

const sleep = ms => new Promise(r => setTimeout(r, ms));
const num = x => { const v = Number(x); return Number.isFinite(v) ? v : null; };
const r2 = x => { const v = num(x); return v == null ? null : Math.round(v * 100) / 100; };
const bjToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const ds = x => String(x || '').slice(0, 10);

async function fetchJson(url) {
  let lastErr = null;
  for (let t = 0; t < 4; t++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      if (j && j.result) return j.result;
      throw new Error('empty result: ' + ((j && j.message) || 'no result'));
    } catch (e) {
      lastErr = e;
      if (t < 3) await sleep(1200 * (t + 1));
    }
  }
  throw lastErr;
}

function pageUrl(pageNumber, pageSize, filter) {
  const qs = new URLSearchParams({
    reportName: 'RPT_F10_EH_FREEHOLDERS', columns: COLS, filter,
    pageNumber: String(pageNumber), pageSize: String(pageSize),
    sortColumns: 'SECURITY_CODE,HOLDER_RANK', sortTypes: '1,1',
    source: 'WEB', client: 'WEB',
  });
  return `${BASE}?${qs}`;
}

// 取最近一个已披露较完整的季度末（03-31/06-30/09-30/12-31）
async function pickReportDate() {
  const today = bjToday();
  const curY = Number(today.slice(0, 4));
  const cands = [];
  for (let y = curY; y >= curY - 1; y--) {
    for (const md of ['12-31', '09-30', '06-30', '03-31']) {
      const d = `${y}-${md}`;
      if (d <= today) cands.push(d);
    }
  }
  cands.sort((a, b) => b.localeCompare(a));
  let best = null;
  for (const d of cands.slice(0, 5)) {
    try {
      const res = await fetchJson(pageUrl(1, 1, `(END_DATE='${d}')`));
      const count = Number(res.count) || 0;
      console.log(`  候选报告期 ${d}：${count} 条股东记录`);
      if (!best || count > best.count) best = { date: d, count };
      if (count >= MIN_QUARTER_ROWS) return d;
      await sleep(300);
    } catch (e) {
      console.warn(`  候选报告期 ${d} 查询失败：${e.message}`);
    }
  }
  if (!best || !best.count) throw new Error('未找到可用的股东报告期');
  return best.date;
}

function classifyHolder(name, type) {
  const n = String(name || '');
  const t = String(type || '');
  const tags = [];
  if (t === '全国社保基金' || /全国社保基金|全国社会保障基金|社保基金/.test(n)) tags.push('社保基金');
  if (t === '基本养老基金' || /基本养老保险基金/.test(n)) tags.push('养老金');
  if (/中央汇金|中国证券金融股份有限公司|证金公司/.test(n)) tags.push('汇金证金');
  if (/国家集成电路产业投资基金/.test(n)) tags.push('大基金');
  if (/国新投资有限公司|中国国新控股|中国诚通控股|诚通金控/.test(n)) tags.push('国新诚通');
  if (/国家制造业转型升级基金|国家绿色发展基金|国家中小企业发展基金/.test(n)) tags.push('国家基金');
  return tags;
}

const today = bjToday();
console.log(`股东国家队属性扫描基准日（北京时间）：${today}`);
const reportDate = await pickReportDate();
console.log(`采用报告期：${reportDate}`);

const first = await fetchJson(pageUrl(1, 5000, `(END_DATE='${reportDate}')`));
const pages = Math.max(1, Number(first.pages) || 1);
const pageRows = new Array(pages);
pageRows[0] = Array.isArray(first.data) ? first.data : [];
let nextPage = 2;
async function worker() {
  while (nextPage <= pages) {
    const pn = nextPage++;
    pageRows[pn - 1] = (await fetchJson(pageUrl(pn, 5000, `(END_DATE='${reportDate}')`))).data || [];
    if (pn % 6 === 0) console.log(`  已拉取 ${pn - 1}/${pages} 页`);
    await sleep(120);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
const rows = pageRows.flat();
console.log(`股东记录 ${rows.length} 条（${pages} 页）`);

const stockMap = new Map();
const counts = {};
for (const x of rows) {
  const code = String(x.SECURITY_CODE || '').trim();
  if (!/^\d{6}$/.test(code)) continue;
  const name = String(x.HOLDER_NAME || '').trim();
  if (!name) continue;
  const tags = classifyHolder(name, x.HOLDER_TYPE);
  if (!tags.length) continue;
  for (const t of tags) counts[t] = (counts[t] || 0) + 1;
  let s = stockMap.get(code);
  if (!s) { s = { name: String(x.SECURITY_NAME_ABBR || '').trim(), tags: new Set(), holders: new Map() }; stockMap.set(code, s); }
  for (const t of tags) s.tags.add(t);
  const ratio = r2(x.FREE_HOLDNUM_RATIO);
  const prev = s.holders.get(name);
  if (!prev || (ratio != null && (prev.r == null || ratio > prev.r))) {
    s.holders.set(name, { n: name, t: tags, r: ratio, rank: num(x.HOLDER_RANK) });
  }
}

const stocks = {};
for (const [code, s] of [...stockMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const tags = TAG_ORDER.filter(t => s.tags.has(t));
  const holders = [...s.holders.values()]
    .sort((a, b) => (b.r || 0) - (a.r || 0) || (a.rank || 99) - (b.rank || 99))
    .map(h => ({ n: h.n, t: h.t, r: h.r }));
  stocks[code] = { name: s.name, tags, holders };
}

const out = {
  reportDate,
  updated: new Date().toISOString(),
  tags: TAG_ORDER,
  stocks,
};
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`国家队/社保股东命中 ${Object.keys(stocks).length} 只：` + TAG_ORDER.map(t => `${t} ${Object.values(stocks).filter(s => s.tags.includes(t)).length}`).join(' / '));
console.log(`已写入 ${path.relative(ROOT, OUT)}（${(fs.statSync(OUT).size / 1024).toFixed(1)} KB）`);
