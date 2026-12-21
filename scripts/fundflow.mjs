// 拉取东方财富概念/行业板块资金流（今日、5日、10日主力净额等），输出 site/fundflow.json
// 用法: node scripts/fundflow.mjs
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
dns.setDefaultResultOrder('ipv4first');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site', 'fundflow.json');
const HOSTS = ['https://push2.eastmoney.com', 'https://82.push2.eastmoney.com', 'https://push2delay.eastmoney.com'];
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Referer': 'https://quote.eastmoney.com/',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};
const FIELDS = 'f12,f14,f2,f3,f62,f184,f66,f69,f72,f75,f78,f81,f84,f87,f124,f164,f165,f174,f175,f104,f105,f106,f204,f205,f207,f208';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const num = x => { const v = Number(x); return Number.isFinite(v) ? v : null; };
const yi = x => { const v = num(x); return v == null ? null : Math.round(v / 1e6) / 100; };   // 元 → 亿元(2位)
const r2 = x => { const v = num(x); return v == null ? null : Math.round(v * 100) / 100; };

async function fetchPage(fsParam, pn) {
  const qs = `pn=${pn}&pz=100&po=1&np=1&fltt=2&invt=2&fid=f62&fs=${fsParam}&fields=${FIELDS}`;
  let lastErr = null;
  for (let t = 0; t < 5; t++) {
    const host = HOSTS[t % HOSTS.length];
    try {
      const res = await fetch(`${host}/api/qt/clist/get?${qs}`, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      const d = j && j.data;
      if (d && Array.isArray(d.diff)) return { total: d.total || 0, diff: d.diff };
      throw new Error('empty data');
    } catch (e) {
      lastErr = e;
      if (t < 4) await sleep(2000 * (t + 1));
    }
  }
  throw lastErr;
}

async function fetchBoard(fsParam) {
  const first = await fetchPage(fsParam, 1);
  const total = first.total;
  const pages = Math.max(1, Math.ceil(total / 100));
  const diff = [...first.diff];
  for (let pn = 2; pn <= pages; pn++) {
    await sleep(1200 + Math.floor(Math.random() * 500));
    const pg = await fetchPage(fsParam, pn);
    diff.push(...pg.diff);
  }
  return { total, diff };
}

function normalize(x) {
  const c = String(x.f12 || '');
  const n = String(x.f14 || '').trim();
  if (!c || !n) return null;
  return {
    c, n,
    pct: r2(x.f3),
    main: yi(x.f62), mainPct: r2(x.f184),
    super: yi(x.f66), superPct: r2(x.f69),
    big: yi(x.f72), bigPct: r2(x.f75),
    mid: yi(x.f78), small: yi(x.f84),
    d5: yi(x.f164), d5Pct: r2(x.f165),
    d10: yi(x.f174), d10Pct: r2(x.f175),
    up: num(x.f104), down: num(x.f105), flat: num(x.f106),
    lead: x.f204 ? String(x.f204) : null, leadC: x.f205 ? String(x.f205) : null,
    weak: x.f207 ? String(x.f207) : null, weakC: x.f208 ? String(x.f208) : null,
    t: num(x.f124),
  };
}

function bjParts(tsSec) {
  if (!tsSec) return { date: '', time: '' };
  const iso = new Date(tsSec * 1000 + 8 * 3600e3).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

// 剔除指数成分、融资融券、基金/机构重仓、财务预告、地域、涨跌停复盘等非题材标签
const NON_THEME_RE = /(融资融券|深股通|沪股通|富时罗素|标准普尔|MSCI|HS300|上证\d+|深成500|深证100|创业板综|创业成份|央视50|中证\d+|权重股|行业龙头|超级品牌|茅指数|宁组合|百元股|低价股|微盘股|微盘精选|小盘股|中盘股|大盘股|小盘成长|小盘价值|中盘成长|中盘价值|大盘成长|大盘价值|高成长股|价值股|高市盈率|低市盈率|高市净率|低市净率|破净股|长期破净|破发股|破增发价股|定增破发|红利股|红利破净股|风格$|基金|社保|养老金|QFII|机构|券商重仓|券商金股|信托|私募|保险|外资|北上|证金|大基金|股东户数|回购计划|增持计划|减持计划|减持|增持|股权激励|股权分散|股权集中|控制权变更|举牌|即将解禁|近期解禁|定增股|定增预案|增发|转债标的|AB股|AH股|B股|GDR|次新股|ST股|微利股|连续亏损|风险提示|近期摘帽|最近复牌|昨日|涨停|跌停|连板|炸板|触板|首板|龙虎榜|高振幅|高换手|资金前十|成交前十|热股|百日新高|历史新高|历史新低|近期新高|近期新低|题材股|趋势股|反转股|超跌股|预盈|预亏|预增|预减|扭亏|首亏|高送转|久不分红|贬值受益|海外业务|深圳特区|长江三角|自贸|雄安新区|滨海新区|东北振兴|西部大开发|京津冀|成渝特区|粤港|海峡|新疆|西藏|宁夏|广西|内蒙|海南|参股新三板|参股券商|参股保险|参股银行|创投|独角兽|专精特新|IPO受益|科创板做市|北交所概念|统一大市场)/;

// 行业列表含一/二/三级板块：同名去重（优先不带后缀，其次 Ⅱ，最后 Ⅲ）
function dedupeIndustry(list) {
  const baseOf = n => { const m = n.match(/^(.*?)([ⅡⅢ])$/); return m ? { b: m[1], l: m[2] === 'Ⅱ' ? 2 : 3 } : { b: n, l: 1 }; };
  const map = new Map();
  for (const r of list) {
    const { b, l } = baseOf(r.n);
    const cur = map.get(b);
    if (!cur || l < cur.l) map.set(b, { l, r });
  }
  return [...map.values()].map(x => x.r);
}

function applyFilters(payload) {
  const clean = r => { const { leadPct, weakPct, t, ...rest } = r; return rest; };
  payload.industry = dedupeIndustry(payload.industry || []).map(clean);
  payload.concept = (payload.concept || []).filter(r => !NON_THEME_RE.test(r.n)).map(clean);
  return payload;
}

if (process.argv.includes('--filter-existing')) {
  const cur = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  applyFilters(cur);
  fs.writeFileSync(OUT, JSON.stringify(cur));
  console.log(`已过滤现有数据：行业 ${cur.industry.length}、概念 ${cur.concept.length}`);
  process.exit(0);
}

console.log('拉取东方财富行业板块资金流…');
const ind = await fetchBoard('m:90+t:2+f:!50');
console.log(`行业板块：${ind.total} 个`);
await sleep(2500);
console.log('拉取东方财富概念板块资金流…');
const con = await fetchBoard('m:90+t:3+f:!50');
console.log(`概念板块：${con.total} 个`);

const norm = (arr) => arr.map(x => normalize(x)).filter(Boolean).filter(r => r.main != null || r.d5 != null || r.d10 != null);
const industry = norm(ind.diff);
const concept = norm(con.diff);
if (industry.length < 30 || concept.length < 80) {
  console.error(`板块数据过少（行业 ${industry.length}、概念 ${concept.length}），中止且不覆盖`);
  process.exit(1);
}
const byMain = (a, b) => (b.main || 0) - (a.main || 0);
industry.sort(byMain); concept.sort(byMain);
const sample = [...industry, ...concept].find(r => r.t) || {};
const { date, time } = bjParts(sample.t);
const payload = applyFilters({
  updated: new Date().toISOString(),
  source: '东方财富',
  date, time,
  industry: industry.map(r => { const { t, ...rest } = r; return rest; }),
  concept: concept.map(r => { const { t, ...rest } = r; return rest; }),
});
fs.writeFileSync(OUT, JSON.stringify(payload));
const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
console.log(`完成：行业 ${payload.industry.length}、概念 ${payload.concept.length}，数据时间 ${date} ${time}，写入 ${OUT}（${kb}KB）`);
