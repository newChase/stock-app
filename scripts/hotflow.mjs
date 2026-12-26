// 活跃市值多头区间资金热点记录 + 选股优先加分
// 1) 当 AMV 处于多头区间（amv.history 当日 reg=1）时，记录当日主力净流入前 N 的概念/行业到 site/hotflow.json
// 2) 汇总最近若干多头日的累计净流入，得到生效中的热点概念/行业
// 3) 热点板块成分股触发 B1/B2/B3/砖型图/单针下20 时 +bonus 分（不含主线突破；原封顶规则仍生效）
// 用法: node scripts/hotflow.mjs [--amv ...] [--fundflow ...] [--industry ...] [--data ...] [--out ...] [--members ...] [--no-fetch]
// 说明：扫描流程在 amv.mjs 后自动调用；GitHub Actions 在 fundflow.mjs 更新当日板块资金后再调用一次以记录当日多头数据。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { planRR } = require(path.join(ROOT, 'site', 'scorer.js'));
const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const AMV_FILE = path.resolve(arg('--amv', path.join(ROOT, 'site', 'amv.json')));
const FUND_FILE = path.resolve(arg('--fundflow', path.join(ROOT, 'site', 'fundflow.json')));
const IND_FILE = path.resolve(arg('--industry', path.join(ROOT, 'site', 'industry.json')));
const DATA_FILE = path.resolve(arg('--data', path.join(ROOT, 'site', 'data.json')));
const OUT_FILE = path.resolve(arg('--out', path.join(ROOT, 'site', 'hotflow.json')));
const MEMBERS_FILE = path.resolve(arg('--members', path.join(ROOT, 'site', 'board_members.json')));
const NO_FETCH = process.argv.includes('--no-fetch');

const CFG = {
  topConcept: 10,        // 每个多头日记录的主力净流入前 N 概念
  topIndustry: 8,        // 每个多头日记录的主力净流入前 N 行业
  keepBullDays: 60,      // 历史最多保留多少多头日快照
  lookbackBullDays: 20,  // 汇总热点时看最近多少个多头日
  validAfterDays: 20,    // 最后多头日后热点保留的交易日数
  bonus: 5,              // 热点板块个股优先加分（B1/B2/B3/砖型图/单针下20）
  membersTtlDays: 7,     // 概念成分股缓存有效期（天）
};
const HOT_EXCLUDE = new Set(['主线突破']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = x => Math.round(x * 100) / 100;
const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };

const amv = readJson(AMV_FILE, null);
if (!amv || !Array.isArray(amv.history)) { console.error('hotflow: 缺少可用 amv.json'); process.exit(1); }
const ff = readJson(FUND_FILE, null);
if (!ff || !Array.isArray(ff.concept) || !Array.isArray(ff.industry)) { console.error('hotflow: 缺少可用 fundflow.json'); process.exit(1); }

const amvHist = amv.history.filter(x => x && x.d).slice().sort((a, b) => String(a.d).localeCompare(String(b.d)));
const tradeDate = String(ff.date || '');
const amvRec = amvHist.find(x => x.d === tradeDate) || (amv.date === tradeDate ? { d: amv.date, c: amv.chg, s: amv.signal, reg: amv.regime } : null);

let prev = readJson(OUT_FILE, null);
let history = (prev && Array.isArray(prev.history)) ? prev.history.filter(x => x && x.date) : [];

const pickTop = (arr, top) => (arr || [])
  .filter(x => x && x.c && x.n && Number(x.main) > 0)
  .slice().sort((a, b) => (+b.main || 0) - (+a.main || 0))
  .slice(0, top)
  .map(x => ({
    c: String(x.c), n: String(x.n),
    main: r2(+x.main || 0), mainPct: x.mainPct == null ? null : r2(+x.mainPct),
    d5: x.d5 == null ? null : r2(+x.d5), d10: x.d10 == null ? null : r2(+x.d10),
    lead: x.lead || null,
  }));

let recordedToday = false;
if (tradeDate && amvRec && amvRec.reg === 1) {
  const snap = {
    date: tradeDate,
    amvChg: amvRec.c == null ? null : r2(+amvRec.c),
    amvSignal: amvRec.s == null ? null : amvRec.s,
    concept: pickTop(ff.concept, CFG.topConcept),
    industry: pickTop(ff.industry, CFG.topIndustry),
  };
  history = history.filter(x => x.date !== tradeDate);
  history.push(snap);
  history.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  recordedToday = true;
}
if (history.length > CFG.keepBullDays) history = history.slice(history.length - CFG.keepBullDays);

const recentBull = history.slice(-CFG.lookbackBullDays);
function aggregate(key, top) {
  const m = new Map();
  for (const snap of recentBull) {
    for (const x of (snap[key] || [])) {
      let e = m.get(x.c);
      if (!e) {
        e = { c: x.c, n: x.n, sumMain: 0, days: 0, lastDate: snap.date, lastMain: 0, mainPct: null, d5: null, d10: null, lead: null };
        m.set(x.c, e);
      }
      e.sumMain += (+x.main || 0);
      e.days++;
      e.lastDate = snap.date;
      e.lastMain = +x.main || 0;
      e.mainPct = x.mainPct; e.d5 = x.d5; e.d10 = x.d10;
      if (x.lead) e.lead = x.lead;
    }
  }
  return [...m.values()]
    .map(e => ({ ...e, sumMain: r2(e.sumMain), lastMain: r2(e.lastMain) }))
    .sort((a, b) => b.sumMain - a.sumMain || b.days - a.days)
    .slice(0, top);
}
const hot = { concept: aggregate('concept', CFG.topConcept), industry: aggregate('industry', CFG.topIndustry) };

const dateList = amvHist.map(x => x.d);
if (amv.date && !dateList.includes(amv.date)) dateList.push(amv.date);
const latestDate = amv.date || dateList[dateList.length - 1] || tradeDate;
const lastBullDate = history.length ? history[history.length - 1].date : null;
let ageTradingDays = null;
if (lastBullDate) {
  const idx = dateList.indexOf(lastBullDate);
  ageTradingDays = idx >= 0 ? Math.max(0, dateList.length - 1 - idx) : 9999;
}
const active = !!(lastBullDate && ageTradingDays != null && ageTradingDays <= CFG.validAfterDays);
const status = {
  active,
  lastBullDate,
  ageTradingDays,
  validAfterDays: CFG.validAfterDays,
  remainingTradingDays: active ? Math.max(0, CFG.validAfterDays - ageTradingDays) : 0,
  amvDate: latestDate,
  amvRegime: amv.regime == null ? null : amv.regime,
  amvSignal: amv.signal == null ? null : amv.signal,
  amvChg: amv.chg == null ? null : r2(+amv.chg),
  recordedToday,
  bullDayCount: history.length,
};

// ---------- 热点概念成分股（东方财富数据中心核心题材；行业直接用 industry.json）----------
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Referer': 'https://data.eastmoney.com/',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};
async function fetchJson(url) {
  let lastErr = null;
  for (let t = 0; t < 3; t++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      if (j && j.result) return j.result;
      throw new Error('empty result');
    } catch (e) { lastErr = e; if (t < 2) await sleep(1000 * (t + 1)); }
  }
  throw lastErr;
}
async function fetchBoardMembers(codes, nameMap) {
  const out = new Map(codes.map(c => [c, []]));
  const filter = `(NEW_BOARD_CODE in (${codes.map(c => '"' + c.replace(/"/g, '') + '"').join(',')}))`;
  let page = 1, pages = 1;
  for (; page <= pages; page++) {
    const qs = new URLSearchParams({
      reportName: 'RPT_F10_CORETHEME_BOARDTYPE',
      columns: 'SECURITY_CODE,NEW_BOARD_CODE',
      pageNumber: String(page), pageSize: '500',
      source: 'WEB', client: 'WEB', filter,
    });
    const result = await fetchJson(`https://datacenter.eastmoney.com/api/data/v1/get?${qs}`);
    if (!Array.isArray(result.data)) throw new Error('bad board members data');
    if (page === 1) pages = Math.max(1, result.pages || Math.ceil((result.count || result.data.length) / 500));
    for (const row of result.data) {
      const code = String(row.NEW_BOARD_CODE || '');
      const stock = String(row.SECURITY_CODE || '');
      if (out.has(code) && /^\d{6}$/.test(stock)) out.get(code).push(stock);
    }
    if (page < pages) await sleep(250);
  }
  return out;
}

let mem = readJson(MEMBERS_FILE, null) || {};
if (!mem.boards || typeof mem.boards !== 'object') mem.boards = {};
const hotConceptCodes = hot.concept.map(x => x.c);
let fetchedBoards = 0;
if (active && hotConceptCodes.length) {
  const now = Date.now();
  const need = hotConceptCodes.filter(code => {
    const b = mem.boards[code];
    if (!b || !Array.isArray(b.stocks) || !b.stocks.length) return true;
    const t = Date.parse(b.updated || '');
    return !isFinite(t) || (now - t) > CFG.membersTtlDays * 86400e3;
  });
  if (need.length && !NO_FETCH) {
    try {
      const nameMap = new Map(hot.concept.map(x => [x.c, x.n]));
      const got = await fetchBoardMembers(need, nameMap);
      const stamp = new Date().toISOString();
      for (const code of need) {
        const stocks = [...new Set(got.get(code) || [])];
        mem.boards[code] = { n: nameMap.get(code) || '', updated: stamp, stocks };
      }
      fetchedBoards = need.length;
    } catch (e) {
      console.warn('hotflow: 拉取概念成分股失败（沿用已有缓存）:', String(e && e.message || e));
    }
  }
  const keep = new Set(hotConceptCodes);
  for (const code of Object.keys(mem.boards)) if (!keep.has(code)) delete mem.boards[code];
  mem.updated = new Date().toISOString();
  fs.writeFileSync(MEMBERS_FILE, JSON.stringify(mem));
}

const indMap = (readJson(IND_FILE, {}) || {}).map || {};
const hotIndNames = new Set(hot.industry.map(x => x.n));
const conceptSets = [];
if (active) {
  for (const x of hot.concept) {
    const b = mem.boards[x.c];
    if (b && Array.isArray(b.stocks) && b.stocks.length) conceptSets.push({ n: x.n, set: new Set(b.stocks) });
  }
}
function matchedBoards(code) {
  const out = [];
  if (!active) return out;
  const iname = indMap[code];
  if (iname && hotIndNames.has(iname)) out.push('行业·' + iname);
  for (const cb of conceptSets) if (cb.set.has(String(code))) out.push('概念·' + cb.n);
  return out;
}

// ---------- 应用到 data.json 评分 ----------
const d = readJson(DATA_FILE, null);
if (!d || !Array.isArray(d.stocks)) { console.error('hotflow: 缺少可用 data.json'); process.exit(1); }
const keys = Array.isArray(d.keys) && d.keys.length >= 5 ? d.keys : ['B1', 'B2', 'B3', '砖型图', '单针下20', '主线突破'];
const boIdx = keys.indexOf('主线突破');
const b3Cap = r => {
  if (r.b3c === 1) return true;
  const rs = d.details && d.details[r.c] && d.details[r.c].B3;
  return Array.isArray(rs) && rs.some(x => /^非小阳线/.test(String(Array.isArray(x) ? x[0] : (x && x.t) || '')));
};
function baseVal(r, i, key) {
  if (Array.isArray(r.b) && r.b[i] != null) return r.b[i];
  const cur = (r.s && r.s[i]) || 0;
  if (!(cur > 0) || key === '主线突破') return cur;
  const fa = key === 'B2' ? (r.fa2 != null ? r.fa2 : (r.fa || 0)) : (r.fa || 0);
  const av = key === 'B2' ? (r.av2 != null ? r.av2 : (r.av || 0)) : (r.av || 0);
  return Math.max(0, cur - fa - av - (r.ho || 0));
}

let hotStocks = 0, hotConceptsHit = 0, hotIndustriesHit = 0;
for (const r of d.stocks) {
  const matched = matchedBoards(String(r.c));
  const det = d.details && d.details[r.c];
  if (det) {
    for (const k of Object.keys(det)) {
      if (Array.isArray(det[k])) det[k] = det[k].filter(x => !/^多头资金热点/.test(String(Array.isArray(x) ? x[0] : (x && x.t) || '')));
    }
  }
  const newS = r.s.slice();
  let applied = false;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === '主线突破') continue;
    const bv = baseVal(r, i, k);
    if (!(bv > 0)) { newS[i] = 0; continue; }
    const fa = k === 'B2' ? (r.fa2 != null ? r.fa2 : (r.fa || 0)) : (r.fa || 0);
    const av = k === 'B2' ? (r.av2 != null ? r.av2 : (r.av || 0)) : (r.av || 0);
    let val = bv + fa + av + (matched.length ? CFG.bonus : 0);
    val = Math.max(0, Math.min(100, val));
    if (k === 'B1' && r.b1c === 1 && val > 75) val = 75;
    if (k === 'B3' && val > 70 && b3Cap(r)) val = 70;
    newS[i] = val;
    if (matched.length && val > 0) {
      applied = true;
      if (det && Array.isArray(det[k])) det[k].push([`多头资金热点（${matched.join(' / ')}）+${CFG.bonus}`, CFG.bonus]);
    }
  }
  r.s = newS;
  if (applied) {
    r.ho = CFG.bonus;
    r.hb = matched.slice(0, 6);
    hotStocks++;
    if (matched.some(x => x.startsWith('概念·'))) hotConceptsHit++;
    if (matched.some(x => x.startsWith('行业·'))) hotIndustriesHit++;
  } else {
    r.ho = 0;
    delete r.hb;
  }
  if (Array.isArray(r.sl) && r.p > 0) {
    r.tg = keys.map((k, i) => {
      if (r.sl[i] == null) return null;
      const risk = r.p - r.sl[i]; if (!(risk > 0)) return null;
      const rr = planRR(k, r.s[i]);
      if (k === '砖型图') return +Math.max(r.p * 1.05, r.p + 1.5 * risk).toFixed(2);
      return rr != null ? +(r.p + rr * risk).toFixed(2) : null;
    });
  }
}

const payload = {
  updated: new Date().toISOString(),
  source: '东方财富数据中心资金流 + 活跃市值 + industry.json',
  date: tradeDate,
  config: CFG,
  status,
  hot,
  history,
};
fs.writeFileSync(OUT_FILE, JSON.stringify(payload));
d.hotAt = new Date().toISOString();
d.hotActive = active;
fs.writeFileSync(DATA_FILE, JSON.stringify(d));
console.log(`hotflow: 多头日记录 ${history.length} 天${recordedToday ? '（今日已记录）' : ''}，状态 ${active ? '生效中' : '未生效'}${lastBullDate ? `，最后多头日 ${lastBullDate}（${ageTradingDays} 日前）` : ''}；热点概念 ${hot.concept.length} / 行业 ${hot.industry.length}；命中个股 ${hotStocks}（概念 ${hotConceptsHit}/行业 ${hotIndustriesHit}，抓取概念成分 ${fetchedBoards} 个）`);
