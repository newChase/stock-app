// 拉取东方财富数据中心个股事件风险：股东减持、限售解禁、财报预约披露、业绩预告，输出 site/events.json
// 使用 datacenter.eastmoney.com 报表接口（GitHub Actions 可访问）。
// 用法: node scripts/events.mjs
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
dns.setDefaultResultOrder('ipv4first');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site', 'events.json');
const BASE = 'https://datacenter.eastmoney.com/api/data/v1/get';
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Referer': 'https://data.eastmoney.com/',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};
const WIN = { reduceDays: 30, unlockDays: 30, reportDays: 14, forecastDays: 60 };
const UNLOCK_MIN_RATIO = 1;   // 解禁占总股本 ≥1% 才提示，过滤小额解禁噪音
const NEG_FORECAST = new Set(['预减', '预亏', '首亏', '续亏', '略减', '增亏']);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const num = x => { const v = Number(x); return Number.isFinite(v) ? v : null; };
const r2 = x => { const v = num(x); return v == null ? null : Math.round(v * 100) / 100; };
const r1 = x => { const v = num(x); return v == null ? null : Math.round(v * 10) / 10; };

const bjToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3);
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
      if (t < 3) await sleep(1500 * (t + 1));
    }
  }
  throw lastErr;
}

async function dcGet(report, params) {
  const rows = [];
  let pages = 1;
  for (let pn = 1; pn <= pages; pn++) {
    const qs = new URLSearchParams({ reportName: report, columns: 'ALL', pageNumber: String(pn), pageSize: '5000', source: 'WEB', client: 'WEB', ...params });
    const result = await fetchJson(`${BASE}?${qs}`);
    if (!Array.isArray(result.data)) throw new Error('bad data from ' + report);
    if (pn === 1) pages = Math.max(1, result.pages || 1);
    rows.push(...result.data);
    if (pn < pages) await sleep(800);
  }
  return rows;
}

function ensureStock(stocks, code) {
  if (!stocks[code]) stocks[code] = {};
  return stocks[code];
}

const today = bjToday();
const stocks = {};
const counts = { reduce: 0, unlock: 0, report: 0, forecast: 0 };
console.log(`事件风险扫描基准日（北京时间）：${today}`);

// 1) 股东减持公告（近 reduceDays 天已发生的减持，按公告日）
{
  const start = addDays(today, -WIN.reduceDays);
  const rows = await dcGet('RPT_SHARE_HOLDER_INCREASE', {
    filter: `(DIRECTION="减持")(NOTICE_DATE>='${start}')(NOTICE_DATE<='${today}')`,
    sortColumns: 'NOTICE_DATE', sortTypes: '-1',
  });
  const agg = {};
  for (const x of rows) {
    const code = String(x.SECURITY_CODE || '').trim();
    if (!/^\d{6}$/.test(code)) continue;
    const date = ds(x.NOTICE_DATE);
    if (!date) continue;
    const shares = Math.abs(num(x.CHANGE_NUM_SYMBOL) != null ? num(x.CHANGE_NUM_SYMBOL) : (num(x.CHANGE_NUM) || 0));
    const a = agg[code] || (agg[code] = { date: '', n: 0, shares: 0, holders: [] });
    if (date > a.date) a.date = date;
    a.n++;
    a.shares += shares;
    const holder = String(x.HOLDER_NAME || '').trim();
    if (holder && a.holders.length < 2 && !a.holders.includes(holder)) a.holders.push(holder);
  }
  for (const [code, a] of Object.entries(agg)) {
    ensureStock(stocks, code).reduce = {
      date: a.date, daysAgo: dayDiff(a.date, today), n: a.n,
      shares: r2(a.shares), holders: a.holders,
    };
    counts.reduce++;
  }
  console.log(`股东减持公告（近 ${WIN.reduceDays} 天）：${rows.length} 条 → ${Object.keys(agg).length} 只`);
}

await sleep(600);

// 2) 限售解禁（未来 unlockDays 天内，解禁占总股本 ≥ UNLOCK_MIN_RATIO%）
{
  const end = addDays(today, WIN.unlockDays);
  const rows = await dcGet('RPT_LIFT_STAGE', {
    filter: `(FREE_DATE>='${today}')(FREE_DATE<='${end}')`,
    sortColumns: 'FREE_DATE', sortTypes: '1',
  });
  const agg = {};
  for (const x of rows) {
    const code = String(x.SECURITY_CODE || '').trim();
    if (!/^\d{6}$/.test(code)) continue;
    const date = ds(x.FREE_DATE);
    if (!date) continue;
    const ratio = (num(x.TOTAL_RATIO) || 0) * 100;
    const a = agg[code] || (agg[code] = { date, ratio: 0, shares: 0, mcap: 0, type: '' });
    if (date < a.date) a.date = date;
    a.ratio += ratio;
    a.shares += num(x.ABLE_FREE_SHARES) || 0;
    a.mcap += num(x.LIFT_MARKET_CAP) || 0;
    if (!a.type && x.FREE_SHARES_TYPE) a.type = String(x.FREE_SHARES_TYPE).trim();
  }
  for (const [code, a] of Object.entries(agg)) {
    if (a.ratio < UNLOCK_MIN_RATIO) continue;
    ensureStock(stocks, code).unlock = {
      date: a.date, daysLeft: dayDiff(today, a.date),
      ratio: r2(a.ratio), shares: r1(a.shares), mcap: r2(a.mcap / 1e4),   // mcap: 万元 → 亿元
      type: a.type.slice(0, 40),
    };
    counts.unlock++;
  }
  console.log(`限售解禁（未来 ${WIN.unlockDays} 天，占总股本≥${UNLOCK_MIN_RATIO}%）：${rows.length} 条 → ${counts.unlock} 只`);
}

await sleep(600);

// 3) 财报预约披露（未来 reportDays 天内，尚未披露）
{
  const end = addDays(today, WIN.reportDays);
  const rows = await dcGet('RPT_PUBLIC_BS_APPOIN', {
    filter: `(APPOINT_PUBLISH_DATE>='${today}')(APPOINT_PUBLISH_DATE<='${end}')`,
    sortColumns: 'APPOINT_PUBLISH_DATE', sortTypes: '1',
  });
  const agg = {};
  for (const x of rows) {
    const code = String(x.SECURITY_CODE || '').trim();
    if (!/^\d{6}$/.test(code)) continue;
    if (x.ACTUAL_PUBLISH_DATE || String(x.IS_PUBLISH) === '1') continue;
    const date = ds(x.APPOINT_PUBLISH_DATE);
    if (!date) continue;
    const label = (String(x.REPORT_TYPE_NAME || '').trim() ||
      `${x.REPORT_YEAR || ''}年${{ '03-31': '一季报', '06-30': '中报', '09-30': '三季报', '12-31': '年报' }[ds(x.REPORT_DATE).slice(5)] || '财报'}`).replace(/\s+/g, '');
    if (!agg[code] || date < agg[code].date) agg[code] = { date, type: label.slice(0, 20) };
  }
  for (const [code, a] of Object.entries(agg)) {
    ensureStock(stocks, code).report = { date: a.date, daysLeft: dayDiff(today, a.date), type: a.type };
    counts.report++;
  }
  console.log(`财报预约披露（未来 ${WIN.reportDays} 天）：${rows.length} 条 → ${counts.report} 只`);
}

await sleep(600);

// 4) 业绩预告（近 forecastDays 天公告的负面预告）
{
  const start = addDays(today, -WIN.forecastDays);
  const rows = await dcGet('RPT_PUBLIC_OP_NEWPREDICT', {
    filter: `(NOTICE_DATE>='${start}')(NOTICE_DATE<='${today}')`,
    sortColumns: 'NOTICE_DATE', sortTypes: '-1',
  });
  const pick = {};
  for (const x of rows) {
    if (x.IS_LATEST && String(x.IS_LATEST) !== 'T') continue;
    const code = String(x.SECURITY_CODE || '').trim();
    if (!/^\d{6}$/.test(code)) continue;
    const type = String(x.PREDICT_TYPE || '').trim();
    if (!NEG_FORECAST.has(type)) continue;
    const date = ds(x.NOTICE_DATE);
    if (!date) continue;
    const fin = String(x.PREDICT_FINANCE || '');
    const isParent = /归属于.*股东.*净利润|归母净利润/.test(fin);
    const prev = pick[code];
    if (prev && (prev.isParent || !isParent)) continue;
    const rd = ds(x.REPORT_DATE);
    const report = /^\d{4}-\d{2}-\d{2}$/.test(rd)
      ? rd.slice(0, 4) + ({ '03-31': '一季报', '06-30': '中报', '09-30': '三季报', '12-31': '年报' }[rd.slice(5)] || '财报')
      : '';
    pick[code] = {
      isParent, report,
      forecast: {
        date, daysAgo: dayDiff(date, today), report, type,
        ampLower: num(x.ADD_AMP_LOWER), ampUpper: num(x.ADD_AMP_UPPER),
        amtLower: num(x.PREDICT_AMT_LOWER), amtUpper: num(x.PREDICT_AMT_UPPER),
      },
    };
  }
  for (const [code, p] of Object.entries(pick)) {
    ensureStock(stocks, code).forecast = p.forecast;
    counts.forecast++;
  }
  console.log(`负面业绩预告（近 ${WIN.forecastDays} 天）：${rows.length} 条 → ${counts.forecast} 只`);
}

const total = Object.keys(stocks).length;
const out = {
  updated: new Date().toISOString(),
  date: today,
  source: '东方财富数据中心',
  window: WIN,
  thresholds: { unlockMinRatio: UNLOCK_MIN_RATIO },
  counts,
  stocks,
};
if (total < 5) { console.error('事件风险数据异常偏少，放弃写入', counts); process.exit(1); }
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`完成：共 ${total} 只有事件提示（减持 ${counts.reduce}、解禁 ${counts.unlock}、财报 ${counts.report}、负面预告 ${counts.forecast}）→ ${path.relative(ROOT, OUT)}`);
