// 拉取东方财富数据中心概念/行业板块资金流，输出 site/fundflow.json（+ 概念每日快照 site/fundflow_history.json）
// 使用 datacenter.eastmoney.com 报表接口（GitHub Actions 可访问；push2.eastmoney.com 会拒绝机房 IP）。
// 用法: node scripts/fundflow.mjs
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
dns.setDefaultResultOrder('ipv4first');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site', 'fundflow.json');
const HIST = path.join(ROOT, 'site', 'fundflow_history.json');
const BASE = 'https://datacenter.eastmoney.com/api/data/v1/get';
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Referer': 'https://data.eastmoney.com/',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};
const KEEP_DAYS = 12;   // 概念快照保留最近 12 个交易日，用于计算 5 日/10 日累计

const sleep = ms => new Promise(r => setTimeout(r, ms));
const num = x => { const v = Number(x); return Number.isFinite(v) ? v : null; };
const yi = x => { const v = num(x); return v == null ? null : Math.round(v / 1e6) / 100; };   // 元 → 亿元(2位)
const r2 = x => { const v = num(x); return v == null ? null : Math.round(v * 100) / 100; };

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
      if (t < 3) await sleep(1500 * (t + 1));
    }
  }
  throw lastErr;
}

async function dcGet(report, params, firstOnly = false) {
  const rows = [];
  let pages = 1;
  for (let pn = 1; pn <= pages; pn++) {
    const qs = new URLSearchParams({ reportName: report, columns: 'ALL', pageNumber: String(pn), pageSize: '5000', source: 'WEB', client: 'WEB', ...params });
    const result = await fetchJson(`${BASE}?${qs}`);
    if (!Array.isArray(result.data)) throw new Error('bad data from ' + report);
    if (pn === 1) pages = firstOnly ? 1 : Math.max(1, result.pages || 1);
    rows.push(...result.data);
    if (pn < pages) await sleep(800);
  }
  return rows;
}

// 剔除指数成分、融资融券、基金/机构重仓、财务预告、地域等非题材标签
const NON_THEME_RE = /(融资融券|深股通|沪股通|富时罗素|标准普尔|MSCI|HS300|上证\d+|深成500|深证100|创业板综|创业成份|央视50|中证\d+|权重股|行业龙头|超级品牌|茅指数|宁组合|百元股|低价股|微盘股|微盘精选|小盘股|中盘股|大盘股|小盘成长|小盘价值|中盘成长|中盘价值|大盘成长|大盘价值|高成长股|价值股|高市盈率|低市盈率|高市净率|低市净率|破净股|长期破净|破发股|破增发价股|定增破发|红利股|红利破净股|风格$|基金|社保|养老金|QFII|机构|券商重仓|券商金股|信托|私募|保险|外资|北上|证金|大基金|股东户数|回购计划|增持计划|减持计划|减持|增持|股权激励|股权分散|股权集中|控制权变更|举牌|即将解禁|近期解禁|定增股|定增预案|增发|转债标的|AB股|AH股|B股|GDR|次新股|ST股|微利股|连续亏损|风险提示|近期摘帽|最近复牌|昨日|涨停|跌停|连板|炸板|触板|首板|龙虎榜|高振幅|高换手|资金前十|成交前十|热股|百日新高|历史新高|历史新低|近期新高|近期新低|题材股|趋势股|反转股|超跌股|预盈|预亏|预增|预减|扭亏|首亏|高送转|久不分红|贬值受益|海外业务|深圳特区|长江三角|自贸|雄安新区|滨海新区|东北振兴|西部大开发|京津冀|成渝特区|粤港|海峡|新疆|西藏|宁夏|广西|内蒙|海南|参股新三板|参股券商|参股保险|参股银行|创投|独角兽|专精特新|IPO受益|科创板做市|北交所概念|统一大市场)/;

function normRow(r, d5, d10, stripSuffix) {
  let n = String(r.BOARD_NAME || '').trim();
  if (stripSuffix) n = n.replace(/[ⅡⅢ]$/, '');
  if (!r.BOARD_CODE || !n) return null;
  return {
    c: String(r.BOARD_CODE), n,
    pct: r2(r.CHANGE_RATE),
    main: yi(r.NET_INFLOW), mainPct: r2(r.NET_INFLOW_RATIO),
    super: yi(r.SUPERDEAL_NET), superPct: r2(r.SUPERDEAL_NET_RATIO),
    big: yi(r.BIGDEAL_NET), bigPct: r2(r.BIGDEAL_NET_RATIO),
    mid: yi(r.MIDDEAL_NET), small: yi(r.SMALLDEAL_NET),
    d5, d5Pct: null, d10, d10Pct: null,
    lead: r.MAX_NETINFLOW_SEC ? String(r.MAX_NETINFLOW_SEC).trim() : null,
  };
}

console.log('拉取东方财富数据中心板块资金流…');
const latest = await dcGet('RPT_INDUSTRY_FUNDFLOW', { columns: 'TRADE_DATE,BOARD_NAME', pageSize: '1', sortColumns: 'TRADE_DATE', sortTypes: '-1' }, true);
const tradeDate = String(latest[0] && latest[0].TRADE_DATE || '').slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) { console.error('无法获取最新交易日', latest[0]); process.exit(1); }
const dateFilter = `(TRADE_DATE='${tradeDate}')`;

await sleep(600);
const indToday = await dcGet('RPT_INDUSTRY_FUNDFLOW', { filter: dateFilter, sortColumns: 'NET_INFLOW', sortTypes: '-1', pageSize: '500' });
await sleep(600);
const conToday = await dcGet('RPT_CONCEPT_FUNDFLOW', { filter: dateFilter, sortColumns: 'NET_INFLOW', sortTypes: '-1', pageSize: '1000' });
console.log(`交易日 ${tradeDate}：行业 ${indToday.length} 个，概念 ${conToday.length} 个`);

// 行业 5日/10日：数据中心有行业历史，直接取近 40 天逐日数据自行累计
const startDate = new Date(Date.parse(tradeDate + 'T00:00:00Z') - 40 * 86400e3).toISOString().slice(0, 10);
await sleep(600);
const indHist = await dcGet('RPT_INDUSTRY_FUNDFLOW', {
  columns: 'BOARD_CODE,TRADE_DATE,NET_INFLOW',
  filter: `(TRADE_DATE>='${startDate}')`,
  sortColumns: 'TRADE_DATE', sortTypes: '-1', pageSize: '5000',
});
const indDates = [...new Set(indHist.map(r => String(r.TRADE_DATE || '').slice(0, 10)).filter(d => d && d <= tradeDate))].sort();
const indMap = new Map();
for (const r of indHist) indMap.set(String(r.BOARD_CODE) + '|' + String(r.TRADE_DATE || '').slice(0, 10), num(r.NET_INFLOW));
const indSum = (code, n) => {
  const ds = indDates.slice(-n);
  if (ds.length < n) return null;
  let s = 0;
  for (const d of ds) { const v = indMap.get(code + '|' + d); if (v == null) return null; s += v; }
  return Math.round(s / 1e6) / 100;
};
const industry = indToday.map(r => normRow(r, indSum(String(r.BOARD_CODE), 5), indSum(String(r.BOARD_CODE), 10), true)).filter(Boolean);

// 概念 5日/10日：数据中心概念报表只有最新一日，按交易日落盘快照到 site/fundflow_history.json 累积
let hist = { dates: [], concept: {} };
try {
  const h = JSON.parse(fs.readFileSync(HIST, 'utf8'));
  if (h && typeof h.concept === 'object' && Array.isArray(h.dates)) hist = h;
} catch { /* 首次运行 */ }
const dateSet = new Set(hist.dates);
dateSet.add(tradeDate);
const histDates = [...dateSet].filter(d => d <= tradeDate).sort().slice(-KEEP_DAYS);
const hcon = hist.concept || {};
const rawCodes = new Set(conToday.map(r => String(r.BOARD_CODE)));
for (const [code, m] of Object.entries(hcon)) {
  if (!rawCodes.has(code)) { delete hcon[code]; continue; }
  for (const d of Object.keys(m)) if (!histDates.includes(d)) delete m[d];
}
for (const r of conToday) {
  const code = String(r.BOARD_CODE);
  if (!code) continue;
  const m = hcon[code] || (hcon[code] = {});
  m[tradeDate] = yi(r.NET_INFLOW);
}
const conSum = (code, n) => {
  const ds = histDates.slice(-n);
  if (ds.length < n) return null;
  const m = hcon[code] || {};
  let s = 0;
  for (const d of ds) { const v = num(m[d]); if (v == null) return null; s += v; }
  return Math.round(s * 100) / 100;
};
const conceptAll = conToday.map(r => normRow(r, conSum(String(r.BOARD_CODE), 5), conSum(String(r.BOARD_CODE), 10), false)).filter(Boolean);
const concept = conceptAll.filter(r => !NON_THEME_RE.test(r.n));

if (industry.length < 80 || concept.length < 200) {
  console.error(`板块数据过少（行业 ${industry.length}、概念 ${concept.length}），中止且不覆盖`);
  process.exit(1);
}
const byMain = (a, b) => (b.main == null ? -Infinity : b.main) - (a.main == null ? -Infinity : a.main);
industry.sort(byMain); concept.sort(byMain);
const payload = {
  updated: new Date().toISOString(),
  source: '东方财富数据中心',
  date: tradeDate,
  time: '',
  historyDays: histDates.length,
  industry,
  concept,
};
fs.writeFileSync(OUT, JSON.stringify(payload));
fs.writeFileSync(HIST, JSON.stringify({ updated: payload.updated, dates: histDates, concept: hcon }));
const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
console.log(`完成：行业 ${industry.length}、概念 ${concept.length}，数据日期 ${tradeDate}，概念快照 ${histDates.length} 天（${histDates[0]}~${histDates[histDates.length - 1]}），写入 ${OUT}（${kb}KB）`);
