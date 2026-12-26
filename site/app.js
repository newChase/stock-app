// ===== 状态 =====
const KEYS = ['B1', 'B2', 'B3', '砖型图', '单针下20', '主线突破'];
const WEEK_TXT = ['黄线之下', '黄线之上', '白线之上', '数据不足'];
const DIVE_VOL = 1.5;            // 放量：今日量 ≥ 前20日均量 1.5 倍
const BIG_BEAR_BODY = -3;        // 放量大阴线：阴线实体跌幅 ≥3% 且放量
function diveInfo(r) {
  const jNeg = r.j != null && r.j < 0;
  const gNeg = r.g != null && r.g < 0;
  const heavy = r.v != null && r.v >= DIVE_VOL;
  const bodyPct = (r.o != null && r.o > 0) ? (r.p / r.o - 1) * 100 : null;
  const bigBear = heavy && (bodyPct != null ? bodyPct <= BIG_BEAR_BODY : (r.g != null && r.g <= BIG_BEAR_BODY));
  const heavyFall = jNeg && gNeg && heavy;
  return { jNeg, gNeg, heavy, bodyPct, bigBear, heavyFall, fail: heavyFall || bigBear };
}
let DATA = null;                 // data.json 全市场评分结果
let curStrat = -1;               // -1 = 综合最高分，0..5 = 指定策略
let pickLimit = 50;
let currentDetail = null;
let detailNav = null;            // 详情页相邻切换列表 {items:[{code,opts}|{templateKind,templateId}], idx}
let tplTab = 'all';              // 模板页当前分组
let IND_MAP = new Map();         // 代码 -> 所属行业（industry.json）
let indLoading = null;
function industryOf(code) { return IND_MAP.get(String(code)) || ''; }
function loadIndustryMap() {
  if (indLoading) return indLoading;
  indLoading = fetch('industry.json?t=' + Date.now(), { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(j => {
      if (j && j.map) {
        IND_MAP = new Map(Object.entries(j.map));
        if ($('page-pick') && $('page-pick').classList.contains('active')) renderPick();
        if ($('page-search') && $('page-search').classList.contains('active')) doSearch();
        if ($('page-watch') && $('page-watch').classList.contains('active')) renderWatch();
        if ($('page-holdings') && $('page-holdings').classList.contains('active')) renderHoldings();
      }
    })
    .catch(() => {});
  return indLoading;
}
let EVENTS = null;               // events.json 个股事件风险（减持/解禁/财报/负面预告）
let eventsLoading = null;
function loadEvents() {
  if (eventsLoading) return eventsLoading;
  eventsLoading = fetch('events.json?t=' + Date.now(), { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(j => {
      if (j && j.stocks) {
        EVENTS = j;
        if ($('page-pick') && $('page-pick').classList.contains('active')) renderPick();
        if ($('page-holdings') && $('page-holdings').classList.contains('active')) renderHoldings();
        const ed = $('event-detail');
        if (ed && currentDetail) ed.innerHTML = eventDetailHtml(currentDetail);
      }
    })
    .catch(() => {});
  return eventsLoading;
}
function eventRisks(code) {
  const e = EVENTS && EVENTS.stocks && EVENTS.stocks[String(code)];
  if (!e) return [];
  const w = EVENTS.window || {}, out = [];
  if (e.reduce) {
    const r = e.reduce, hs = (r.holders || []).length ? '，' + r.holders.slice(0, 2).join('、') : '';
    out.push({ k: 'reduce', cls: 'r', short: `减持 ${r.daysAgo}天前`,
      title: `股东减持：${r.date} 公告（${r.daysAgo}天前）${r.n}条，合计约 ${r.shares} 万股${hs}`,
      text: `股东减持公告：近 ${w.reduceDays || 30} 天共 ${r.n} 条，最新 ${r.date}，合计约 ${r.shares} 万股${hs}` });
  }
  if (e.unlock) {
    const u = e.unlock;
    out.push({ k: 'unlock', cls: 'y', short: `解禁 ${u.ratio}%`,
      title: `限售解禁：${u.date}（${u.daysLeft}天后）约 ${u.mcap} 亿元，占总股本 ${u.ratio}%`,
      text: `限售解禁：${u.date}（${u.daysLeft}天后）解禁 ${u.shares} 万股，占总股本 ${u.ratio}%，参考市值约 ${u.mcap} 亿元${u.type ? '（' + u.type + '）' : ''}` });
  }
  if (e.report) {
    const p = e.report;
    out.push({ k: 'report', cls: 'y', short: `财报 ${p.daysLeft}天后`,
      title: `财报披露：${p.date}（${p.daysLeft}天后）预约披露 ${p.type}`,
      text: `财报预约披露：${p.date}（${p.daysLeft}天后）${p.type}` });
  }
  if (e.forecast) {
    const f = e.forecast;
    const amp = (f.ampLower != null && f.ampUpper != null) ? `，预计同比 ${f.ampLower}% ~ ${f.ampUpper}%` : '';
    out.push({ k: 'forecast', cls: 'r', short: `业绩${f.type}`,
      title: `负面业绩预告：${f.report ? f.report + ' ' : ''}${f.type}（${f.date} 公告${amp}）`,
      text: `负面业绩预告：${f.date} 公告${f.report ? ' ' + f.report : ''} ${f.type}${amp}` });
  }
  return out;
}
function hasEventRisk(r) {
  const e = EVENTS && EVENTS.stocks && EVENTS.stocks[String(r.c)];
  return !!(e && (e.reduce || e.unlock || e.report || e.forecast));
}
function eventTags(r) {
  return eventRisks(r.c).map(x => `<span class="tag ${x.cls}">${esc(x.short)}</span>`).join('');
}
function eventDetailHtml(r) {
  if (!EVENTS) return '';
  const risks = eventRisks(r.c), w = EVENTS.window || {};
  return `<div class="card" style="margin:0 0 12px;${risks.length ? 'border-color:rgba(245,158,11,.5)' : ''}">
    <h3>⚠ 事件风险 <span style="font-size:11px;font-weight:400;color:var(--muted)">（基准日 ${esc(EVENTS.date || '')}）</span></h3>
    ${risks.length
      ? risks.map(x => `<div class="reason-item neg">⚠ ${esc(x.text)}</div>`).join('')
      : `<div class="plan-note" style="color:var(--green)">✅ 近期无减持、解禁、财报披露、负面业绩预告提示</div>`}
    <div class="plan-note">排雷窗口：近${w.reduceDays || 30}天股东减持公告 · 未来${w.unlockDays || 30}天限售解禁（占总股本≥${(EVENTS.thresholds && EVENTS.thresholds.unlockMinRatio) || 1}%）· 未来${w.reportDays || 14}天财报预约披露 · 近${w.forecastDays || 60}天负面业绩预告。数据来自东方财富数据中心，仅作排雷参考。</div>
  </div>`;
}
let HOLDERS = null, holdersLoading = null;   // holders.json 社保/国家队股东属性
function loadHolders() {
  if (holdersLoading) return holdersLoading;
  holdersLoading = fetch('holders.json?t=' + Date.now(), { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(j => {
      if (j && j.stocks) {
        HOLDERS = j;
        if ($('page-pick') && $('page-pick').classList.contains('active')) renderPick();
        if ($('page-search') && $('page-search').classList.contains('active')) doSearch();
        if ($('page-watch') && $('page-watch').classList.contains('active')) renderWatch();
        const hd = $('holder-detail');
        if (hd && currentDetail) hd.innerHTML = holderDetailHtml(currentDetail);
      }
    })
    .catch(() => {});
  return holdersLoading;
}
function holderInfo(code) { return (HOLDERS && HOLDERS.stocks && HOLDERS.stocks[String(code)]) || null; }
function holderLabels(code) { const h = holderInfo(code); return h && Array.isArray(h.tags) ? h.tags : []; }
function holderBadges(r) {
  const labels = holderLabels(r.c);
  if (!labels.length) return '';
  const h = holderInfo(r.c);
  const title = (h.holders || []).map(x => `${x.n}${x.r != null ? ' ' + x.r + '%' : ''}`).join('\n');
  return labels.map(t => `<span class="holder-flag" title="${esc(title)}">🏛 ${esc(t)}</span>`).join('');
}
function holderDetailHtml(r) {
  if (!HOLDERS) return '';
  const h = holderInfo(r.c);
  if (!h) return '';
  const rd = HOLDERS.reportDate || '';
  const qName = { '03': '一季报', '06': '中报', '09': '三季报', '12': '年报' }[rd.slice(5, 7)] || '';
  const period = rd ? `${rd.slice(0, 4)}${qName} · ${rd}` : '';
  return `<div class="card holder-card" style="margin:0 0 12px">
    <h3>🏛 国家队 / 社保股东 <span style="font-size:11px;font-weight:400;color:var(--muted)">（${esc(period)} · 十大流通股东）</span></h3>
    <div class="detail-row"><span class="detail-key">属性</span><span class="detail-val">${h.tags.map(t => `<span class="holder-flag">🏛 ${esc(t)}</span>`).join(' ')}</span></div>
    ${(h.holders || []).map(x => `<div class="detail-row"><span class="detail-key" style="font-size:12px;text-align:left">${esc(x.n)}</span><span class="detail-val">${x.r != null ? `占流通股 ${x.r}%` : '-'}</span></div>`).join('')}
    <div class="plan-note">识别口径：全国社保基金、基本养老保险基金、中央汇金/中国证券金融、国家集成电路产业投资基金（大基金）、国新/诚通、国家制造业转型升级/绿色发展/中小企业发展基金。数据来自东方财富数据中心十大流通股东，仅作参考。</div>
  </div>`;
}
let MACRO = null, macroLoading = null;   // macro.json 宏观避险日历
let MARKET = null, marketLoading = null; // market.json 大盘量价与情绪
function bjTodayStr() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }
function dateDiffDays(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3); }
function loadMacro() {
  if (macroLoading) return macroLoading;
  macroLoading = fetch('macro.json?t=' + Date.now(), { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(j => { if (j && Array.isArray(j.events)) { MACRO = j; refreshMarketUi(); } })
    .catch(() => {});
  return macroLoading;
}
function loadMarket() {
  if (marketLoading) return marketLoading;
  marketLoading = fetch('market.json?t=' + Date.now(), { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(j => { if (j && j.indices) { MARKET = j; refreshMarketUi(); } })
    .catch(() => {});
  return marketLoading;
}
function refreshMarketUi() {
  if ($('macro-card')) $('macro-card').innerHTML = macroCardHtml();
  if ($('market-card')) $('market-card').innerHTML = marketCardHtml();
  if ($('hold-macro')) $('hold-macro').innerHTML = macroHoldAlertHtml();
  if ($('page-pick') && $('page-pick').classList.contains('active')) renderPick();
}
function macroInfo() {
  if (!MACRO) return null;
  const today = bjTodayStr();
  const evs = (MACRO.events || []).filter(e => (e.avoidEnd || e.date) >= today);
  const active = evs.filter(e => e.level === 'high' && e.avoidStart && e.avoidEnd && today >= e.avoidStart && today <= e.avoidEnd);
  const high = evs.filter(e => e.level === 'high' && e.date >= today).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const next = high[0] || null;
  const nextDays = next ? dateDiffDays(today, next.date) : null;
  return { today, active, high, next, nextDays, evs };
}
function macroCardHtml() {
  if (!MACRO) return '';
  const s = macroInfo(); if (!s) return '';
  const active = s.active;
  const inWindow = (MACRO.events || []).filter(e => e.date >= s.today && dateDiffDays(s.today, e.date) <= 21);
  const rows = inWindow.slice(0, 4);
  const rowHtml = e => {
    const dl = dateDiffDays(s.today, e.date);
    const when = dl === 0 ? '今天' : dl === 1 ? '明天' : dl + '天后';
    const tag = e.level === 'high' ? `<span class="tag r">高</span>` : `<span class="tag y">中</span>`;
    const avoid = e.level === 'high' && e.avoidStart && dl <= 7 ? ` · 避险期 ${esc(e.avoidStart.slice(5))}~${esc((e.avoidEnd || e.date).slice(5))}` : '';
    const desc = e.desc && dl <= 7 ? `<div class="macro-desc">${esc(e.desc)}${avoid}</div>` : '';
    return `<div class="macro-row">${tag}<b>${esc(e.date.slice(5))} ${esc(e.time || '')}</b> ${esc(e.title)} <span style="color:var(--muted)">· ${when}${e.estimated ? '（预计）' : ''}</span>${desc}</div>`;
  };
  let head;
  if (active.length) {
    head = `<div class="h-alert red">⛔ 当前处于宏观避险期：${esc(active.map(e => `${e.date.slice(5)} ${e.time} ${e.title}`).join('；'))}。建议暂停新开仓、降低仓位/空仓观望，等事件落地后再做。</div>`;
  } else if (s.next && s.nextDays <= 3) {
    head = `<div class="h-alert yellow">⚠ 避险预告：${esc(s.next.date.slice(5))} ${esc(s.next.time || '')} ${esc(s.next.title)}（${s.nextDays === 0 ? '今天' : s.nextDays === 1 ? '明天' : s.nextDays + '天后'}）。建议提前减仓，避险期间尽量不持股。</div>`;
  } else if (s.next) {
    head = `<div class="h-alert green">✅ 当前不在重点避险期；下次：${esc(s.next.date.slice(5))} ${esc(s.next.time || '')} ${esc(s.next.title)}（${s.nextDays}天后）</div>`;
  } else {
    head = `<div class="h-alert yellow">⚠ 宏观日历暂无未来事件，请更新 scripts/macro.mjs 后重新运行</div>`;
  }
  return `<div class="card" style="margin:12px 12px 8px;padding:10px 12px;${active.length ? 'border-color:rgba(239,68,68,.55)' : ''}">
    <h3>🌍 宏观避险日历 <span style="font-size:11px;font-weight:400;color:var(--muted);text-transform:none">（基准日 ${esc(MACRO.date || '')}）</span></h3>
    ${head}
    ${rows.length ? `<div style="margin-top:6px">${rows.map(rowHtml).join('')}</div>` : ''}
    <div class="plan-note" style="margin-top:6px">避险窗口：美国CPI/PPI/非农/PCE（北京时间21:30公布）→ 公布当日尾盘前减仓、次日观察；美联储议息（凌晨03:00）→ 前一日至决议日；国内重要数据/会议→ 当日。关税/贸易/地缘突发当天不新开仓、不抄底；事件不改个股评分。</div>
  </div>`;
}
function openTipHtml() {
  const ls = (typeof LESSONS !== 'undefined' && Array.isArray(LESSONS)) ? LESSONS : [];
  const l = ls.find(x => x.id === '2026-12-23-opening-gap-down') || ls.find(x => /开盘被砸盘|低开应对/.test(x.title || ''));
  if (!l) return '';
  return `<details class="open-tip">
    <summary>🚨 开盘被砸盘提醒 <span>低开&gt;3% + 板块弱 + 无承接 → 先兑现；15 分钟站不回均价线 → 减仓</span></summary>
    <div class="open-tip-body">
      <div><b>低开标尺</b>：0~2% 看均价线；2~3% 15 分钟站不回均价线减仓；3~5% 板块弱/反弹不过均价线优先卖；&gt;5% 高危不抄底；直砸跌停附近先风控。</div>
      <div><b>更关键</b>：高位加速股更危险；板块集体低开可能共振修复，个股单独砸多是资金出逃；放量下跌/反弹无量/高点下移偏弱，缩量急跌+大单承接拉回均价线可能是洗盘；跌破前日低点/均价线/关键均线比跌幅更可靠；高开低走同理。</div>
      <div><b>9:25–9:40 五问</b>：低开≤−3%？板块弱？5~15 分钟站回均价线？下跌放量+反弹无量？跌破前日低点/均线？低开不多但全天压均价线、反弹越来越弱也要卖。</div>
    </div>
  </details>`;
}
function macroHoldAlertHtml() {
  if (!MACRO) return '';
  const s = macroInfo(); if (!s) return '';
  if (s.active.length) {
    return `<div class="h-alert red" style="margin:12px 12px 0">⛔ 宏观避险期：${esc(s.active.map(e => `${e.date.slice(5)} ${e.time} ${e.title}`).join('；'))}。建议已持仓降低仓位、尾盘前减仓，避险期间尽量不持股。</div>`;
  }
  if (s.next && s.nextDays <= 2) {
    const when = s.nextDays === 0 ? '今天' : s.nextDays === 1 ? '明天' : s.nextDays + '天后';
    return `<div class="h-alert yellow" style="margin:12px 12px 0">⚠ 避险预告：${esc(s.next.date.slice(5))} ${esc(s.next.time || '')} ${esc(s.next.title)}（${when}）。建议提前降低仓位，避险期间尽量不持股。</div>`;
  }
  return '';
}
function marketCardHtml() {
  if (!MARKET) return '';
  const m = MARKET, ind = m.indices || {};
  const list = [ind.sh, ind.sz, ind.cyb].filter(Boolean);
  const idxHtml = list.map(x => `<div class="mkt-pill"><span>${esc(x.name)}</span><b style="color:${x.pct >= 0 ? 'var(--red)' : 'var(--green)'}">${x.pct >= 0 ? '+' : ''}${x.pct}%</b><span>量 ${x.volPrevRatio}x/昨 · 20日 ${x.volRatio20}x</span></div>`).join('');
  const sigHtml = (m.signals || []).map(s => {
    const cls = s.level === 'risk' ? 'red' : s.level === 'warn' ? 'yellow' : s.level === 'ok' ? 'green' : 'blue';
    const ic = s.level === 'risk' ? '⛔' : s.level === 'warn' ? '⚠' : s.level === 'ok' ? '✅' : 'ℹ';
    return `<div class="h-alert ${cls}">${ic} <b>${esc(s.title)}</b>：${esc(s.text)}</div>`;
  }).join('');
  const b = m.breadth || {};
  const amt = b.amount != null ? (b.amount >= 10000 ? (b.amount / 10000).toFixed(2) + ' 万亿' : b.amount + ' 亿') : '-';
  const med = b.medianPct != null ? (b.medianPct >= 0 ? '+' : '') + b.medianPct + '%' : '-';
  const br = `涨 <b style="color:var(--red)">${b.up ?? '-'}</b> / 跌 <b style="color:var(--green)">${b.down ?? '-'}</b>${b.limitUp ? ` · 涨停 ${b.limitUp}` : ''}${b.limitDown ? ` · 跌超9.8% ${b.limitDown}` : ''} · 成交 ${amt} · 中位数 ${med}`;
  const hist = ((ind.sh && ind.sh.history) || []).map(x => `<span class="mkt-h">${esc(x.d.slice(5))} <b style="color:${x.pct >= 0 ? 'var(--red)' : 'var(--green)'}">${x.pct >= 0 ? '+' : ''}${x.pct}%</b> ${x.vr < 0.9 ? '缩量' : x.vr > 1.1 ? '放量' : '平量'}</span>`).join('');
  return `<div class="card" style="margin:0 12px 8px;padding:10px 12px">
    <h3>📊 大盘量价与情绪 <span style="font-size:11px;font-weight:400;color:var(--muted);text-transform:none">（${esc(m.date || '')}）</span></h3>
    <div class="mkt-grid">${idxHtml}</div>
    <div class="plan-note" style="margin-top:4px">${br}</div>
    ${sigHtml}
    ${hist ? `<div class="plan-note" style="margin-top:6px">近5日上证（涨跌 / 量能）：${hist}</div>` : ''}
    <div class="plan-note">口诀：缩量上涨（指数涨但量比昨天小）多为增量资金不足，容易冲高回落；放量下跌/放量滞涨/普跌同样要防；放量普涨才较健康。量能对比为上证指数成交量。</div>
  </div>`;
}
let watchlist = JSON.parse(localStorage.getItem('watchlist2') || '[]');

// ===== 工具 =====
const $ = id => document.getElementById(id);
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function showToast(msg) {
  let t = $('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast';
    t.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:#333;color:#fff;padding:8px 18px;border-radius:20px;font-size:13px;z-index:999;transition:opacity .3s;pointer-events:none';
    document.body.appendChild(t); }
  t.textContent = msg; t.style.opacity = 1;
  clearTimeout(t._t); t._t = setTimeout(() => t.style.opacity = 0, 2000);
}
function scoreColor(s) { return s >= 70 ? 'var(--green)' : s >= 50 ? 'var(--yellow)' : 'var(--red)'; }
function scoreClass(s) { return s >= 70 ? 'sc-high' : s >= 50 ? 'sc-mid' : 'sc-low'; }
function rawScore(r) { return curStrat < 0 ? Math.max(...r.s) : r.s[curStrat]; }
function scoreOf(r) { return effScore(r, rawScore(r)); }   // 有效分 = 原始分 − 踩坑形态扣分

// ===== 导航 =====
function navTo(page, el) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  $('page-' + page).classList.add('active');
  if (el) el.classList.add('active');
  if (page === 'pick') renderPick();
  if (page === 'search') doSearch();
  if (page === 'review') renderReview();
  if (page === 'holdings') { renderHoldings(); maybeAutoSyncHoldings(); }
  if (page === 'flow') renderFlow();
  if (page === 'watch') renderWatch();
  if (page === 'template') renderTemplate();
  if (page === 'strat') renderStratLessons();
}

// ===== 结果卡片 =====
function itemHtml(r, sc, label) {
  const pen = negPenalty(r);
  const pm = posMatches(r)[0];
  const tr = (typeof turnoverRisk === 'function') ? turnoverRisk(r) : { tags: [] };
  const fu = (typeof fundAdjust === 'function') ? fundAdjust(r) : { tags: [] };
  // 止损价 / 止盈价（按当前列表所选策略；scan/flow 写入 r.sl / r.tg 数组）
  const ki = KEYS.indexOf(label);
  const sl = (r.sl && ki >= 0) ? r.sl[ki] : null, tgBase = (r.tg && ki >= 0) ? r.tg[ki] : null;
  const planScore = (r.s && ki >= 0) ? r.s[ki] : null;
  const planRr = (sl != null && typeof planRR === 'function') ? planRR(label, planScore) : null;
  const tgUse = (sl != null && r.p > 0 && planRr != null) ? +((label === '砖型图' ? Math.max(r.p * 1.05, r.p + 1.5 * (r.p - sl)) : r.p + planRr * (r.p - sl))).toFixed(2) : tgBase;
  const planLine = (sl != null && tgUse != null && r.p > 0)
    ? `<div class="ri-plan">买点 <span>¥${r.p.toFixed(2)}</span>　止损 <span class="plan-bad">¥${sl.toFixed(2)}</span>（${((sl / r.p - 1) * 100).toFixed(1).replace('-', '−')}%）　止盈 <span class="plan-ok">¥${tgUse.toFixed(2)}</span>（+${((tgUse / r.p - 1) * 100).toFixed(1)}%）${planRr != null ? `　盈亏比 <b>${planRr}:1</b>` : ''}</div>` : '';
  const distTag = r.dh ? `<span class="tag r">主力出货·否决</span>` : (r.dm ? `<span class="tag r">出货警告 −${r.dm * 30}</span>` : '');
  const hotTag = (r.hb && r.hb.length) ? `<span class="tag y" title="${esc(r.hb.join(' / '))}（多头资金热点，相关策略 +${r.ho || 5} 分）">🔥多头热点 +${r.ho || 5}</span>` : '';
  const extraTags = distTag + hotTag + (pen ? `<span class="tag r">踩坑相似 打分−${pen.pen}</span>` : '') +
    tr.tags.map(g => `<span class="tag ${g.cls}">${esc(g.t)}</span>`).join('') +
    fu.tags.map(g => `<span class="tag ${g.cls}">${esc(g.t)}</span>`).join('') +
    discTags(r) +
    eventTags(r) +
    (pm && pm.sim >= POS_SHOW ? `<span class="tag p">≈${esc(pm.t.name)} ${Math.round(pm.sim * 100)}%</span>` : '') +
    (r.m != null && Math.abs(r.m) >= 10 ? `<span class="tag ${r.m > 0 ? 'b' : 'r'}">MACD ${r.m > 0 ? '+' : ''}${r.m}</span>` : '');
  return `<div class="result-item${holderLabels(r.c).length ? ' has-hq' : ''}" onclick="openDetail('${r.c}')">
    <div class="score-ring">
      <div class="ring-wrap">
        <svg width="72" height="72" viewBox="0 0 72 72">
          <circle cx="36" cy="36" r="30" fill="none" stroke="var(--border)" stroke-width="6"/>
          <circle cx="36" cy="36" r="30" fill="none" stroke="${scoreColor(sc)}" stroke-width="6"
            stroke-dasharray="${Math.round(sc * 1.885)} 188.5" stroke-linecap="round"/>
        </svg>
        <div class="ring-num ${scoreClass(sc)}">${sc}</div>
      </div>
      <div class="score-label">${label}</div>
    </div>
    <div class="ri-info">
      <div class="ri-name">${esc(r.n)} <span style="color:var(--muted);font-weight:400;font-size:13px">${r.c}</span>${holderBadges(r)}${industryOf(r.c) ? `<span class="ind-tag">${esc(industryOf(r.c))}</span>` : ''}</div>
      <div class="ri-meta">¥${r.p.toFixed(2)} &nbsp;
        <span style="color:${r.g >= 0 ? 'var(--red)' : 'var(--green)'}">${r.g >= 0 ? '+' : ''}${r.g.toFixed(2)}%</span>
        &nbsp;· 周线:${WEEK_TXT[r.w] || '-'}
      </div>
      ${planLine}
      <div class="ri-badges">${extraTags}${KEYS.map((k, i) => `<span class="tag ${r.s[i] >= 70 ? 'g' : r.s[i] >= 50 ? 'y' : 'r'}">${k} ${r.s[i]}</span>`).join('')}</div>
    </div>
  </div>`;
}
function bestLabel(r) { const i = r.s.indexOf(Math.max(...r.s)); return KEYS[i]; }

// ===== 交易纪律（来自个人账本复盘结论，2026-12-20）=====
function amv5Change() {
  if (!AMV || !Array.isArray(AMV.history) || AMV.history.length < 6) return null;
  const h = AMV.history, a = h[h.length - 6], b = h[h.length - 1];
  return (a && b && a.l > 0) ? (b.l / a.l - 1) * 100 : null;
}
function discTags(r) {
  const out = [];
  const bo = r.s && r.s[5] >= 80;   // 主线突破：J 值偏高是强势特征，不套用“J≥70 不追高”提示
  const dv = diveInfo(r);
  if (dv.bigBear) out.push(`<span class="tag r">放量大阴线</span>`);
  else if (dv.heavyFall) out.push(`<span class="tag r">J&lt;0 放量下跌</span>`);
  else if (dv.jNeg) out.push(`<span class="tag y">J&lt;0 ${dv.gNeg ? '缩量续跌' : '超跌区'}</span>`);
  else if (r.g != null && r.g <= -3) out.push(`<span class="tag y">当日跌${Math.abs(r.g).toFixed(1)}% 未放量</span>`);
  if (r.b1c) out.push(`<span class="tag r">B1放量下跌·封顶75</span>`);
  else if (r.b1x) out.push(`<span class="tag y">B1放量下跌·黄线例外</span>`);
  if (r.j != null && r.j >= 70 && !bo) out.push(`<span class="tag y">J≥70 不追高</span>`);
  return out.join('');
}
function discAmvHtml() {
  const a5 = amv5Change();
  if (a5 == null) return `<div class="disc-amv"><b>活跃市值5日</b><span>加载中…</span></div>`;
  const weak = a5 < 0;
  return `<div class="disc-amv ${weak ? 'weak' : 'ok'}">
    <b>${weak ? '⚠ 市场环境偏弱' : '✅ 市场环境正常'}</b>
    <span class="amv5">AMV 5日 ${a5 > 0 ? '+' : ''}${a5.toFixed(2)}%${AMV && AMV.date ? ' · ' + esc(AMV.date) : ''}</span>
    <span>${weak ? '新开仓减半，只看最高分≥80，禁止补仓' : '按纪律执行：高分优先 · 单只首仓≤3万 · 最多2笔 · -5%止损'}</span>
  </div>`;
}
function discDetailHtml(r) {
  const maxS = Math.max(...r.s);
  const boBest = r.s && r.s[5] >= 80 && r.s[5] >= maxS;
  const a5 = amv5Change();
  const row = (cls, k, v) => `<div class="detail-row"><span class="detail-key">${k}</span><span class="detail-val ${cls}">${v}</span></div>`;
  const rows = [];
  rows.push(row(maxS >= 80 ? 'disc-ok' : maxS >= 60 ? 'disc-warn' : 'disc-bad', '最高分', `${maxS} 分 · ${maxS >= 80 ? '✓ ≥80，重点候选' : maxS >= 60 ? '⚠ 60~80，需额外确认' : '✕ <60，建议放弃'}`));
  const j = r.j, g = r.g, dv = diveInfo(r);
  const jCls = j == null ? '' : (j < 0 && dv.fail) ? 'disc-bad' : j < 0 ? 'disc-warn' : j <= 40 ? 'disc-ok' : j < 70 ? 'disc-warn' : boBest ? 'disc-warn' : 'disc-bad';
  const jTxt = j == null ? '-' : `${j.toFixed(1)} · ${j < 0
    ? (dv.bigBear ? 'J<0 且当日放量大阴线，不接飞刀'
      : dv.heavyFall ? 'J<0 且当日放量下跌，不接飞刀'
      : dv.gNeg ? 'J<0 超跌区，当日下跌但未放量（不接飞刀只针对放量续跌）'
      : 'J<0 超跌区，当日收涨/止跌可跟踪')
    : j <= 40 ? '0~40 相对较优' : j < 70 ? '40~70 偏高' : boBest ? '≥70 强势突破可接受（主线突破不套用追高过滤）' : '≥70 不追高'}`;
  rows.push(row(jCls, 'KDJ-J', jTxt));
  const gCls = g == null ? '' : g <= -3 ? (dv.bigBear ? 'disc-bad' : 'disc-warn') : g < 0 ? 'disc-warn' : 'disc-ok';
  const gTxt = g == null ? '-' : `${g >= 0 ? '+' : ''}${g.toFixed(2)}% · ${g <= -3
    ? (dv.bigBear ? `放量大阴线（实体 ${dv.bodyPct != null ? dv.bodyPct.toFixed(1) + '%' : '≤−3%'}，量比 ${r.v != null ? r.v.toFixed(1) + 'x' : '放量'}）`
      : '当日大跌但未放量（不直接判飞刀）')
    : g < 0 ? (dv.heavyFall ? '下跌且放量，不接飞刀' : '下跌未放量，观察是否止跌') : '非下跌日'}`;
  rows.push(row(gCls, '当日涨跌', gTxt));
  rows.push(row(a5 == null ? '' : a5 < 0 ? 'disc-warn' : 'disc-ok', 'AMV 5日', a5 == null ? '加载中…' : `${a5 > 0 ? '+' : ''}${a5.toFixed(2)}% · ${a5 < 0 ? (boBest ? '环境偏弱：主线突破暂停开仓（要求 AMV5日≥0）' : '环境偏弱：新开仓减半，只做最高分≥80') : '环境正常'}`));
  rows.push(`<div class="plan-note">仓位：单只首仓≤3万、单只总仓≤5万、最多2笔；<b>禁止≥3笔摊平补仓</b>。止损：参考交易计划，亏损 -4%~-5% 坚决处理（主线突破按 −6%）；盈利单按趋势持有，目标 8~14 天（主线突破可持有数周~数月），不 1~2 天乱卖。</div>`);
  return `<div class="card" style="margin:0 0 12px">
    <h3>🛡 交易纪律检查 <span style="font-size:11px;font-weight:400;color:var(--muted)">（来自个人账本复盘）</span></h3>
    ${rows.join('')}
  </div>`;
}

// ===== 选股页 =====
function renderSeg() {
  $('pick-seg').innerHTML = [-1, ...KEYS.map((_, i) => i)].map(i =>
    `<button class="btn btn-sm ${curStrat === i ? 'btn-primary' : 'btn-ghost'}" onclick="setStrat(${i})">${i < 0 ? '综合' : KEYS[i]}</button>`).join('');
}
function high80Text() { return curStrat < 0 ? '仅任一策略≥80' : `仅${KEYS[curStrat]}≥80`; }
function syncHigh80Label() {
  const txt = $('lbl-high80-txt'), lbl = $('lbl-high80');
  if (txt) txt.textContent = high80Text();
  if (lbl) lbl.title = curStrat < 0 ? '个人账本：任一策略≥80才显示' : `只显示当前策略（${KEYS[curStrat]}）≥80 的股票；导出也按当前筛选结果`;
}
function setStrat(i) { curStrat = i; pickLimit = 50; renderSeg(); syncHigh80Label(); renderPick(); $('page-pick').scrollTop = 0; }

function filtered() {
  if (!DATA) return [];
  const min = +$('f-min').value, onlyWeek = $('f-week').checked, noSt = $('f-st').checked;
  const minAmt = +$('f-amt').value, noNew = $('f-new').checked, noZt = $('f-zt').checked, noLow = $('f-low').checked;
  const noTurnEl = $('f-turn'), noTurn = noTurnEl ? noTurnEl.checked : false;
  const noDistEl = $('f-dist'), noDist = noDistEl ? noDistEl.checked : false;
  const mainEl = $('f-main'), mainOnly = mainEl ? mainEl.checked : false;
  const noFvEl = $('f-fv'), noFv60 = noFvEl ? noFvEl.checked : false;
  const noEvEl = $('f-event'), noEvent = noEvEl ? noEvEl.checked : false;
  // 可选筛选：主力资金（今日/5日净流入）、筹码（获利盘 30-70% / 集中度<20 / 现价高于平均成本）
  const flowF = ($('f-flow') || {}).value || '', chipF = ($('f-chip') || {}).value || '';
  const flowOk = r => flowF === '' ||
    (r.mf != null && (flowF === 'mf' ? r.mf > 0 : flowF === 'mf5' ? (r.mf5 != null && r.mf5 > 0) : (r.mf > 0 && r.mf5 != null && r.mf5 > 0)));
  const chipOk = r => chipF === '' ||
    (chipF === 'pr' ? (r.pr != null && r.pr >= 30 && r.pr <= 70) :
     chipF === 'conc' ? (r.c90 != null && r.c90 < 20) :
     chipF === 'above' ? (r.ac != null && r.p > r.ac) : true);
  // 交易纪律过滤（个人账本复盘）
  const highEl = $('f-high80'), highOnly = highEl ? highEl.checked : false;
  const diveEl = $('f-dive'), noDive = diveEl ? diveEl.checked : false;
  const j70El = $('f-j70'), noJ70 = j70El ? j70El.checked : false;
  const amvEl = $('f-amv'), amvGate = amvEl ? amvEl.checked : false;
  const a5 = amv5Change();
  const failDive = r => diveInfo(r).fail;
  const failJ70 = r => r.j != null && r.j >= 70;
  const amvWeakBlock = amvGate && a5 != null && a5 < 0;
  // 可交易性过滤：ST、次新（上市不足240个交易日）、涨停封板/一字板、成交额、低价股、换手率风险
  const fails = r =>
    (noSt && r.st) ||
    (noNew && (r.l || 0) < 240) ||
    (noZt && r.zt) ||
    (r.a != null && r.a < minAmt) ||
    (noLow && r.p < 2) ||
    (noFv60 && r.fv != null && r.fv < 60) ||
    (noTurn && turnoverRisk(r).block) ||
    (noDist && (r.dh || r.dm)) ||
    (noEvent && hasEventRisk(r)) ||
    (mainOnly && !isMainBoard(r.c)) ||
    (noDive && failDive(r)) ||
    (noJ70 && failJ70(r)) ||
    amvWeakBlock ||
    !flowOk(r) || !chipOk(r);
  const highOk = r => curStrat < 0 ? Math.max(...r.s) >= 80 : scoreOf(r) >= 80;
  const passedScore = DATA.stocks.filter(r => (highOnly ? highOk(r) : scoreOf(r) >= min) && (!onlyWeek || r.w === 2));
  const list = passedScore.filter(r => !fails(r));
  const drop = { st: 0, new: 0, zt: 0, amt: 0, low: 0, fv: 0, turn: 0, dist: 0, event: 0, main: 0, dive: 0, j70: 0, amv: 0, flow: 0, chip: 0 };
  for (const r of passedScore) {
    if (noSt && r.st) drop.st++;
    if (noNew && (r.l || 0) < 240) drop.new++;
    if (noZt && r.zt) drop.zt++;
    if (r.a != null && r.a < minAmt) drop.amt++;
    if (noLow && r.p < 2) drop.low++;
    if (noFv60 && r.fv != null && r.fv < 60) drop.fv++;
    if (noTurn && turnoverRisk(r).block) drop.turn++;
    if (noDist && (r.dh || r.dm)) drop.dist++;
    if (noEvent && hasEventRisk(r)) drop.event++;
    if (mainOnly && !isMainBoard(r.c)) drop.main++;
    if (noDive && failDive(r)) drop.dive++;
    if (noJ70 && failJ70(r)) drop.j70++;
    if (amvWeakBlock) drop.amv++;
    if (flowF && !flowOk(r)) drop.flow++;
    if (chipF && !chipOk(r)) drop.chip++;
  }
  list.sort((a, b) => scoreOf(b) - scoreOf(a) || Math.max(...b.s) - Math.max(...a.s));
  list._drop = drop;
  return list;
}
function renderPick() {
  const el = $('pick-list');
  const amvBox = $('disc-amv');
  if (amvBox) amvBox.innerHTML = discAmvHtml();
  const hotBoxPick = $('disc-hot');
  if (hotBoxPick) hotBoxPick.innerHTML = discHotHtml();
  const tipBox = $('open-tip');
  if (tipBox) tipBox.innerHTML = openTipHtml();
  syncHigh80Label();
  if (!DATA) { el.innerHTML = `<div class="loader"><div class="spinner"></div><div style="color:var(--muted);font-size:13px">正在加载全市场评分…</div></div>`; return; }
  const list = filtered();
  const d = list._drop || {};
  const dropTxt = [d.st && `ST ${d.st}`, d.new && `次新 ${d.new}`, d.zt && `涨停封板 ${d.zt}`, d.amt && `成交额不足 ${d.amt}`, d.low && `<2元 ${d.low}`, d.fv && `市值<60亿 ${d.fv}`, d.turn && `换手风险 ${d.turn}`, d.dist && `主力出货 ${d.dist}`, d.event && `事件风险 ${d.event}`, d.main && `非主板 ${d.main}`, d.dive && `不接飞刀 ${d.dive}`, d.j70 && `J≥70追高 ${d.j70}`, d.amv && `AMV5日偏弱 ${d.amv}`, d.flow && `资金流不符 ${d.flow}`, d.chip && `筹码不符 ${d.chip}`].filter(Boolean).join(' · ');
  const ms = macroInfo();
  const macroGate = $('f-macro') && $('f-macro').checked;
  const macroBlock = !!(macroGate && ms && ms.active.length);
  const actDisc = [
    ($('f-high80') && $('f-high80').checked) && high80Text(),
    ($('f-dive') && $('f-dive').checked) && '不接飞刀',
    ($('f-j70') && $('f-j70').checked) && '排除J≥70',
    ($('f-amv') && $('f-amv').checked) && 'AMV5日<0不出手',
    ($('f-event') && $('f-event').checked) && ('排除事件风险' + (EVENTS ? '（' + EVENTS.date + '）' : '')),
    macroGate && '避险期暂停出手',
  ].filter(Boolean).join(' · ');
  $('stat').innerHTML = `数据日期 ${DATA.date} · 全市场 ${DATA.total} 只 · 符合条件 <b style="color:var(--text)">${list.length}</b> 只` +
    (actDisc ? `<br>纪律过滤：${actDisc}` : '') +
    (dropTxt ? `<br>已剔除：${dropTxt}` : '');
  const a5 = amv5Change();
  const amvWeak = $('f-amv') && $('f-amv').checked && a5 != null && a5 < 0;
  const boBlocked = curStrat === 5 && a5 != null && a5 < 0;
  el.innerHTML = macroBlock
    ? `<div class="empty">⛔ 当前处于宏观避险期：${esc(ms.active.map(e => `${e.date.slice(5)} ${e.time || ''} ${e.title}`).join('；'))}<br>建议暂停新开仓、避险期间尽量不持股；取消勾选「避险期暂停出手」可查看候选</div>`
    : (list.slice(0, pickLimit).map(r => itemHtml(r, scoreOf(r), curStrat < 0 ? bestLabel(r) : KEYS[curStrat])).join('')
    || (boBlocked
      ? `<div class="empty">⚠ 主线突破要求 AMV 5日≥0，当前 AMV 5日 ${a5.toFixed(2)}% 环境偏弱，策略暂停开仓（全部封顶 35 分）<br>可切到其他策略，或等 AMV 5日转正后再看</div>`
      : amvWeak
        ? `<div class="empty">⚠ AMV 5日 ${a5.toFixed(2)}% 市场偏弱，纪律过滤「AMV5日<0不出手」已暂停开仓<br>可取消该过滤查看候选，或等环境转强再出手</div>`
        : `<div class="empty">没有符合条件的股票，试试降低最低分或取消部分纪律过滤</div>`));
  $('more').style.display = (!macroBlock && list.length > pickLimit) ? '' : 'none';
  scanSyncLabel();
}
function showMore() { pickLimit += 50; renderPick(); }

// ===== 选股结果导出（仅股票代码+名称） =====
function pickExportRows() {
  if (!DATA) { alert('数据尚未加载完成，请稍后再试'); return null; }
  const ms = macroInfo();
  const macroGate = $('f-macro') && $('f-macro').checked;
  if (macroGate && ms && ms.active.length) {
    alert('当前处于宏观避险期，已暂停出票；取消「避险期暂停出手」后再导出');
    return null;
  }
  const rows = filtered().map(r => ({ c: r.c, n: r.n }));
  if (!rows.length) { alert('当前筛选结果为空，没有可导出的股票'); return null; }
  return rows;
}
function pickExportTitle(rows) {
  const s = curStrat < 0 ? '综合' : KEYS[curStrat];
  const h = ($('f-high80') && $('f-high80').checked) ? ' ≥80' : '';
  return `${s}${h} · ${DATA.date} · ${rows.length}只`;
}
function pickExportName(ext, rows) {
  const s = curStrat < 0 ? '综合' : KEYS[curStrat];
  const h = ($('f-high80') && $('f-high80').checked) ? '_high80' : '';
  return `CCStock_${s}${h}_${DATA.date}_${rows.length}只.${ext}`;
}
function exportPickText() {
  const rows = pickExportRows(); if (!rows) return;
  const text = rows.map(x => `${x.c} ${x.n}`).join('\n') + '\n';
  ensureExportModal();
  document.getElementById('export-title').textContent = pickExportTitle(rows) + ' · 文本导出（代码+名称）';
  const body = document.getElementById('export-body'); body.innerHTML = '';
  const ta = document.createElement('textarea');
  ta.className = 'export-textarea'; ta.readOnly = true; ta.value = text;
  body.appendChild(ta);
  const foot = document.getElementById('export-foot'); foot.innerHTML = '';
  const copyBtn = document.createElement('button'); copyBtn.className = 'btn btn-primary btn-sm'; copyBtn.textContent = '复制文本';
  copyBtn.onclick = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch (e) { ta.focus(); ta.select(); try { document.execCommand('copy'); } catch (_) {} }
    copyBtn.textContent = '已复制 ✓';
    setTimeout(() => { copyBtn.textContent = '复制文本'; }, 1800);
  };
  const dlBtn = document.createElement('button'); dlBtn.className = 'btn btn-ghost btn-sm'; dlBtn.textContent = '下载 .txt';
  dlBtn.onclick = () => triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), pickExportName('txt', rows));
  const hint = document.createElement('span'); hint.className = 'export-hint'; hint.textContent = `共 ${rows.length} 只 · 仅导出股票代码和名称`;
  foot.append(copyBtn, dlBtn, hint);
}
function exportPickImage() {
  const rows = pickExportRows(); if (!rows) return;
  try {
    const W = 900, PAD = 44, CW = W - PAD * 2;
    const FONT = "'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Noto Sans CJK SC',sans-serif";
    const BG = '#0d1117', TEXT = '#e6edf3', NAME = '#c9d1d9', ACCENT = '#58a6ff';
    const n = rows.length;
    const cols = n <= 60 ? 2 : (n <= 200 ? 3 : 4);
    const fs = n <= 60 ? 24 : (n <= 200 ? 22 : 20);
    const rowH = n <= 60 ? 40 : (n <= 200 ? 36 : 32);
    const codeW = Math.round(fs * 4.4);
    const gap = 22;
    const colW = (CW - gap * (cols - 1)) / cols;
    const rowsPerCol = Math.ceil(n / cols);
    const TOPS = 44, TITLE_H = 76;
    const H = Math.ceil(TOPS + TITLE_H + rowsPerCol * rowH + TOPS * 0.6);
    const scale = Math.max(0.5, Math.min(2, 14e6 / (W * H), 8000 / H));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = ACCENT; ctx.fillRect(PAD, 16, 90, 5);
    ctx.textBaseline = 'top';
    ctx.font = 'bold 30px ' + FONT; ctx.fillStyle = ACCENT;
    ctx.fillText(pickExportTitle(rows), PAD, 40);
    for (let i = 0; i < n; i++) {
      const col = Math.floor(i / rowsPerCol), row = i % rowsPerCol;
      const x = PAD + col * (colW + gap);
      const y = TOPS + TITLE_H + row * rowH;
      ctx.font = 'bold ' + fs + 'px ' + FONT; ctx.fillStyle = TEXT;
      ctx.fillText(rows[i].c, x, y);
      ctx.font = fs + 'px ' + FONT; ctx.fillStyle = NAME;
      ctx.fillText(rows[i].n, x + codeW, y, Math.max(40, colW - codeW - 2));
    }
    const done = blob => {
      if (!blob) { alert('图片生成失败，请重试'); return; }
      ensureExportModal();
      document.getElementById('export-title').textContent = pickExportTitle(rows) + ' · 图片导出（代码+名称）';
      const body = document.getElementById('export-body'); body.innerHTML = '';
      if (exportObjUrl) { URL.revokeObjectURL(exportObjUrl); exportObjUrl = null; }
      exportObjUrl = URL.createObjectURL(blob);
      const img = document.createElement('img'); img.className = 'export-img'; img.src = exportObjUrl; img.alt = pickExportTitle(rows) + '导出图片';
      body.appendChild(img);
      const foot = document.getElementById('export-foot'); foot.innerHTML = '';
      const dlBtn = document.createElement('button'); dlBtn.className = 'btn btn-primary btn-sm'; dlBtn.textContent = '下载图片';
      const fname = pickExportName('png', rows);
      dlBtn.onclick = () => triggerDownload(blob, fname);
      const hint = document.createElement('span'); hint.className = 'export-hint'; hint.textContent = `共 ${rows.length} 只 · 手机上可长按图片保存到相册`;
      foot.append(dlBtn, hint);
    };
    if (canvas.toBlob) canvas.toBlob(done, 'image/png');
    else done(new Blob([canvas.toDataURL('image/png')], { type: 'image/png' }));
  } catch (e) {
    alert('导出图片失败：' + (e && e.message ? e.message : e));
  }
}

// ===== 主板限定：沪市 60xxxx（600/601/603/605）+ 深市 00xxxx（000/001/002/003）；排除创业板 300/301、科创板 688/689 =====
function isMainBoard(code) { return /^(60|00)/.test(code); }

// ===== 实时扫描全市场（由本机 node scripts/serve.mjs 提供 /api/scan、/api/status；纯静态托管时自动隐藏） =====
let scanPoll = null;
const scanState = { available: null, running: false, handledDataAt: null };
function scanStratLabel() { return curStrat < 0 ? '综合' : KEYS[curStrat]; }
function scanIdleLabel() { return `🔄 实时扫描全市场（${scanStratLabel()}）`; }
function scanSyncLabel() {
  if (scanState.running || scanState.available === false) return;
  const b = $('scan-btn'); if (b) b.textContent = scanIdleLabel();
}
function scanSetUi(text, running) {
  const btn = $('scan-btn'), st = $('scan-status'), bar = $('scan-bar');
  if (bar) bar.style.display = '';
  if (btn) { btn.disabled = !!running; btn.textContent = running ? '⏳ 扫描中…' : scanIdleLabel(); }
  if (st) st.textContent = text || '';
}
async function refreshScanStatus(initial) {
  let st;
  try {
    const res = await fetch('api/status', { cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    st = await res.json();
  } catch (e) {
    if (scanState.available !== false) {
      scanState.available = false; scanState.running = false;
      if (scanPoll) { clearInterval(scanPoll); scanPoll = null; }
      const bar = $('scan-bar'); if (bar) bar.style.display = 'none';
    }
    return false;
  }
  scanState.available = true;
  if (initial && scanState.handledDataAt == null) scanState.handledDataAt = st.dataAt || null;
  if (st.running) {
    scanState.running = true;
    const el = Math.round((st.elapsedMs || 0) / 1000);
    const prog = st.total > 0 ? ` ${st.done}/${st.total}` : '';
    scanSetUi(`扫描中${prog} · ${el}s · ${st.phase || ''}（完成后自动显示「${scanStratLabel()}」结果）`, true);
    if (!scanPoll) scanPoll = setInterval(() => refreshScanStatus(false), 2000);
  } else {
    const wasRunning = scanState.running;
    scanState.running = false;
    if (scanPoll) { clearInterval(scanPoll); scanPoll = null; }
    if (st.exitCode === 0 && st.dataAt && st.dataAt !== scanState.handledDataAt) {
      scanState.handledDataAt = st.dataAt;
      scanSetUi('⏳ 扫描完成，正在加载最新数据…', true);
      await loadData();
      scanSetUi(`✅ 扫描完成，已更新数据（${DATA ? DATA.date : ''}）· 当前显示「${scanStratLabel()}」`, false);
      if (wasRunning) showToast('全市场扫描完成，已更新数据');
    } else if (st.exitCode != null && st.exitCode !== 0) {
      scanSetUi(`❌ ${st.phase || '扫描失败'}`, false);
    } else {
      scanSetUi(`数据日期 ${DATA ? DATA.date : '-'} · 每次扫描全部 6 个策略，完成后自动显示当前所选策略结果（约 3~9 分钟）`, false);
    }
  }
  return true;
}
async function triggerScan() {
  if (scanState.running) return;
  if (scanState.available === false) { showToast('当前页面为纯静态访问，无法触发扫描：请在本机运行 start-public.cmd 后访问'); return; }
  scanSetUi('正在启动扫描…', true);
  try {
    const res = await fetch('api/scan', { method: 'POST', headers: { 'X-Requested-With': 'cc-stock' } });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.ok) {
      if (j.busy) { scanState.running = true; if (!scanPoll) scanPoll = setInterval(() => refreshScanStatus(false), 2000); return; }
      if (j.cooldown) { scanSetUi(`刚扫描过，请 ${j.cooldown} 秒后再试`, false); return; }
      throw new Error(j.error || ('HTTP ' + res.status));
    }
    scanState.handledDataAt = null;
    scanState.running = true;
    scanSetUi(`扫描中…（完成后自动显示「${scanStratLabel()}」结果）`, true);
    if (!scanPoll) scanPoll = setInterval(() => refreshScanStatus(false), 2000);
  } catch (e) {
    scanState.running = false;
    scanSetUi('', false);
    showToast('无法连接本机服务：请在本机运行 start-public.cmd（node scripts/serve.mjs）后访问');
  }
}

// ===== 查询页 =====
function searchResults() {
  if (!DATA) return [];
  const q = ($('q').value || '').trim();
  if (!q) return [];
  return DATA.stocks.filter(r => r.c.startsWith(q) || r.c.includes(q) || r.n.toUpperCase().includes(q.toUpperCase())).slice(0, 50);
}
function doSearch() {
  const el = $('search-list');
  if (!DATA) { el.innerHTML = `<div class="empty">数据加载中…</div>`; return; }
  const q = ($('q').value || '').trim();
  if (!q) { el.innerHTML = `<div class="empty">输入 6 位代码或股票名称关键字</div>`; return; }
  const list = searchResults();
  el.innerHTML = list.map(r => itemHtml(r, effScore(r, Math.max(...r.s)), bestLabel(r))).join('') || `<div class="empty">未找到匹配股票</div>`;
}

// ===== K线图（按需拉取单只股票前复权日K，Canvas 绘制蜡烛图+成交量+白线/黄线） =====
const KLINE_HOSTS = [
  'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get',
  'https://ifzq.gtimg.cn/appstock/app/fqkline/get',
  'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get',
];
const klineCache = new Map();          // code|dataDate -> bars
const deepKlineCache = new Map();      // 模板回看：更长历史（最多800根）
let kState = null;                      // 当前详情页图表状态
let kHostIdx = 0;

function fetchWithTimeout(url, ms, opts) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(url, Object.assign({ signal: ctl.signal }, opts || {})).finally(() => clearTimeout(timer));
}

async function fetchKline(code) {
  const dataDate = DATA && DATA.date ? DATA.date : '';
  const ck = code + '|' + (dataDate || 'na');
  if (klineCache.has(ck)) return klineCache.get(ck);
  let localBars = null;
  // 1) 预生成的同站K线文件 site/kline/<code>.json（首选，不依赖外部接口）
  //    带数据日期参数 + no-store，避免浏览器缓存到昨天的旧K线
  if (DATA && Array.isArray(DATA.dates)) {
    try {
      const res = await fetchWithTimeout(`kline/${code}.json?t=${encodeURIComponent(dataDate || String(Date.now()))}`, 8000, { cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        if (j && Array.isArray(j.b) && j.b.length) {
          const bars = j.b.map(k => ({ date: DATA.dates[k[0]], open: k[1], high: k[2], low: k[3], close: k[4], vol: k[5] })).filter(b => b.date);
          if (bars.length) {
            localBars = bars;
            if (!dataDate || bars[bars.length - 1].date >= dataDate) { klineCache.set(ck, bars); return bars; }
          }
        }
      }
    } catch (e) { /* 回退到在线接口 */ }
  }
  // 2) 兜底：在线拉取腾讯前复权日K（同站文件缺失或落后于最新数据日期时）
  const sym = (code.startsWith('6') ? 'sh' : 'sz') + code;
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const host = KLINE_HOSTS[(kHostIdx + attempt) % KLINE_HOSTS.length];
    try {
      const res = await fetchWithTimeout(`${host}?param=${sym},day,,,320,qfq`, 8000, { cache: 'no-store' });
      const text = await res.text();
      if (!text.trimStart().startsWith('{')) throw new Error('接口被限流');
      const d = JSON.parse(text);
      const ks = d?.data?.[sym]?.qfqday;
      if (!ks || !ks.length) throw new Error('无K线数据');
      const bars = ks.map(k => ({ date: k[0], open: +k[1], close: +k[2], high: +k[3], low: +k[4], vol: +(k[5] || 0) }));
      kHostIdx = (kHostIdx + attempt) % KLINE_HOSTS.length;
      if (localBars && localBars[localBars.length - 1].date >= bars[bars.length - 1].date) {
        klineCache.set(ck, localBars);
        return localBars;
      }
      klineCache.set(ck, bars);
      return bars;
    } catch (e) { lastErr = e; }
  }
  if (localBars) { klineCache.set(ck, localBars); return localBars; }
  throw lastErr || new Error('网络错误');
}

async function fetchKlineDeep(code) {
  if (deepKlineCache.has(code)) return deepKlineCache.get(code);
  const sym = (code.startsWith('6') ? 'sh' : 'sz') + code;
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const host = KLINE_HOSTS[(kHostIdx + attempt) % KLINE_HOSTS.length];
    try {
      const res = await fetchWithTimeout(`${host}?param=${sym},day,,,800,qfq`, 8000, { cache: 'no-store' });
      const text = await res.text();
      if (!text.trimStart().startsWith('{')) throw new Error('接口被限流');
      const d = JSON.parse(text);
      const ks = d?.data?.[sym]?.qfqday;
      if (!ks || !ks.length) throw new Error('无K线数据');
      const bars = ks.map(k => ({ date: k[0], open: +k[1], close: +k[2], high: +k[3], low: +k[4], vol: +(k[5] || 0) }));
      deepKlineCache.set(code, bars);
      return bars;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('网络错误');
}

function toWeeklyBars(bars) {
  const out = []; let cur = null;
  for (const b of bars) {
    const dt = new Date(b.date + 'T00:00:00Z');
    const mon = new Date(dt - ((dt.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
    if (mon !== cur) { out.push({ ...b }); cur = mon; }
    else { const w = out[out.length - 1]; w.high = Math.max(w.high, b.high); w.low = Math.min(w.low, b.low); w.close = b.close; w.vol += b.vol; w.date = b.date; }
  }
  return out;
}
function buildSeries(bars) {
  const closes = bars.map(b => b.close);
  const white = calcZXBX(closes), yellow = calcZXHX(closes);
  return bars.map((b, i) => ({ ...b, white: white[i], yellow: yellow[i] }));
}
function kRangeOptions(period) { return period === 'week' ? [30, 60] : [60, 120, 250]; }

// ===== 成交量下方的副图（大盘指数 / KDJ / MACD / BOLL / 单针下20 / 砖形图，可单独隐藏） =====
const KLINE_SUBS = [
  { id: 'index', name: '大盘指数', h: 118 },
  { id: 'kdj', name: 'KDJ', h: 90 },
  { id: 'macd', name: 'MACD', h: 90 },
  { id: 'boll', name: 'BOLL', h: 90 },
  { id: 'needle', name: '单针下20', h: 90 },
  { id: 'brick', name: '砖形图', h: 90 },
];
const K_SUB_KEY = 'klineSubs_v1';
function loadKSubPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(K_SUB_KEY) || '{}') || {}; } catch (e) {}
  const out = {};
  for (const s of KLINE_SUBS) out[s.id] = p[s.id] !== false;
  return out;
}
let kSubPrefs = loadKSubPrefs();
function saveKSubPrefs() { try { localStorage.setItem(K_SUB_KEY, JSON.stringify(kSubPrefs)); } catch (e) {} }
function renderSubBar() {
  const bar = $('kline-sub-bar');
  if (bar) {
    const anyOn = KLINE_SUBS.some(s => kSubPrefs[s.id]);
    bar.innerHTML = `<span class="k-sub-label">副图</span>` +
      KLINE_SUBS.map(s => `<button class="kbtn${kSubPrefs[s.id] ? ' on' : ''}" onclick="toggleKSub('${s.id}')">${s.name}</button>`).join('') +
      `<button class="kbtn" onclick="toggleAllKSubs()">${anyOn ? '全部隐藏' : '全部显示'}</button>`;
  }
  for (const s of KLINE_SUBS) {
    const el = $('sub-' + s.id);
    if (el) el.style.display = kSubPrefs[s.id] ? '' : 'none';
  }
}
function toggleKSub(id, force) {
  kSubPrefs[id] = typeof force === 'boolean' ? force : !kSubPrefs[id];
  saveKSubPrefs();
  renderSubBar();
  if (kState && kState.series) drawKline();
}
function toggleAllKSubs() {
  const show = !KLINE_SUBS.some(s => kSubPrefs[s.id]);
  for (const s of KLINE_SUBS) kSubPrefs[s.id] = show;
  saveKSubPrefs();
  renderSubBar();
  if (kState && kState.series) drawKline();
}

function calcBOLL(closes, n = 20, k = 2) {
  const mid = [], up = [], low = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < n - 1) { mid.push(null); up.push(null); low.push(null); continue; }
    let sum = 0;
    for (let j = i - n + 1; j <= i; j++) sum += closes[j];
    const m = sum / n;
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (closes[j] - m) * (closes[j] - m);
    const sd = Math.sqrt(v / n);
    mid.push(m); up.push(m + k * sd); low.push(m - k * sd);
  }
  return { mid, up, low };
}
function buildSubIndicators(series) {
  const closes = series.map(b => b.close), highs = series.map(b => b.high), lows = series.map(b => b.low);
  return {
    kdj: calcKDJ(highs, lows, closes, 9),
    macd: calcMACD(closes),
    boll: calcBOLL(closes, 20, 2),
    wash: calcWashout(closes, lows, 3, 21),
    brick: calcBrick(closes, highs, lows),
  };
}
let idxBarsCache = null, idxLoading = null, idxErr = '';
async function fetchIndexBars() {
  if (idxBarsCache) return idxBarsCache;
  if (idxLoading) return idxLoading;
  idxLoading = (async () => {
    const sym = 'sh000001';
    let lastErr = null;
    for (let attempt = 0; attempt < KLINE_HOSTS.length; attempt++) {
      try {
        const res = await fetchWithTimeout(`${KLINE_HOSTS[attempt]}?param=${sym},day,,,640,qfq`, 8000);
        const text = await res.text();
        if (!text.trimStart().startsWith('{')) throw new Error('接口被限流');
        const d = JSON.parse(text);
        const node = (d && d.data && d.data[sym]) || {};
        const ks = node.qfqday || node.day;
        if (!ks || !ks.length) throw new Error('无指数数据');
        const bars = ks.map(k => ({ date: k[0], open: +k[1], close: +k[2], high: +k[3], low: +k[4], vol: +(k[5] || 0) }));
        idxBarsCache = bars;
        idxErr = '';
        return bars;
      } catch (e) { lastErr = e; }
    }
    idxErr = (lastErr && lastErr.message) || '加载失败';
    throw lastErr || new Error('网络错误');
  })().finally(() => { idxLoading = null; });
  return idxLoading;
}
function weekMondayOf(dateStr) {
  const dt = new Date(dateStr + 'T00:00:00Z');
  return new Date(dt - ((dt.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
}
function buildIndexSeries() {
  if (!kState || !kState.series) return;
  const bars = kState.indexBars || [], series = kState.series;
  const out = new Array(series.length).fill(null);
  if (bars.length) {
    if (kState.period === 'week') {
      const iw = toWeeklyBars(bars);
      let j = -1;
      for (let i = 0; i < series.length; i++) {
        const wk = weekMondayOf(series[i].date);
        while (j + 1 < iw.length && weekMondayOf(iw[j + 1].date) <= wk) j++;
        if (j >= 0) out[i] = iw[j];
      }
    } else {
      let j = -1;
      for (let i = 0; i < series.length; i++) {
        const d = series[i].date;
        while (j + 1 < bars.length && bars[j + 1].date <= d) j++;
        if (j >= 0) out[i] = bars[j];
      }
    }
  }
  kState.indexSeries = out;
}

function initKline(code, focusDate, trim, afterDays, markLabel) {
  kState = { code, period: 'day', range: 60, hover: -1, series: null, day: null, indexBars: null, indexSeries: null, indexState: 'loading', focusDate: focusDate || null, trim: !!trim, afterDays: Math.max(0, +afterDays || 0), markLabel: markLabel || '' };
  const info = $('kline-info'), cv = $('kline-canvas'), err = $('kline-err');
  info.textContent = 'K线加载中…';
  cv.style.display = 'none'; err.style.display = 'none';
  bindKlineEvents();
  drawKlineButtons();
  renderSubBar();
  fetchKline(code).then(async bars => {
    if (!kState || kState.code !== code) return;
    let useBars = bars;
    if (kState.trim && kState.focusDate) {
      const beforeN = useBars.filter(b => b.date <= kState.focusDate).length;
      if (beforeN < 130) {  // 黄线(知行多空线)需要114根日K，留余量；不足则在线拉800根
        try { const deep = await fetchKlineDeep(code); if (deep && deep.length) useBars = deep; } catch (e) { /* 用已有K线 */ }
        if (!kState || kState.code !== code) return;
      }
      let cutIdx = -1;
      for (let i = 0; i < useBars.length; i++) { if (useBars[i].date <= kState.focusDate) cutIdx = i; else break; }
      if (cutIdx >= 0) useBars = useBars.slice(0, Math.min(useBars.length, cutIdx + 1 + kState.afterDays));
    }
    kState.day = useBars.slice();
    rebuildSeries();
    cv.style.display = 'block';
    requestAnimationFrame(() => { drawKline(); renderPlanCard(); renderMemCard(); });
    fetchIndexBars().then(ib => {
      if (!kState || kState.code !== code) return;
      kState.indexBars = ib;
      kState.indexState = 'ok';
      buildIndexSeries();
      drawKline();
    }, () => {
      if (!kState || kState.code !== code) return;
      kState.indexState = 'err';
      kState.indexErr = idxErr || '加载失败';
      drawKline();
    });
  }).catch(e => {
    if (!kState || kState.code !== code) return;
    kState.series = null;
    info.textContent = 'K线暂时无法加载：' + (e.message || '网络错误') + '（股票评分不受影响）';
    err.style.display = '';
  });
}
function rebuildSeries() {
  if (!kState || !kState.day) return;
  const day = kState.day;
  const base = kState.period === 'week' ? toWeeklyBars(day) : day;
  // 换手率估算：流通股本不变假设，当日换手率按成交量等比折算到每根K线（周K为当周合计）
  const row = (DATA && DATA.stocks.find(x => x.c === kState.code)) || currentDetail;
  const lastDay = day[day.length - 1];
  const sameDay = !!(lastDay && DATA && lastDay.date === DATA.date);
  const todayT = (sameDay && row && row.t != null) ? row.t : null;
  const todayV = lastDay ? lastDay.vol : 0;
  const turnOf = b => (todayT != null && todayV > 0 && b.vol != null) ? todayT * b.vol / todayV : null;
  kState.series = buildSeries(base).map(b => ({ ...b, turn: turnOf(b) }));
  kState.ind = buildSubIndicators(kState.series);
  if (kState.indexBars) buildIndexSeries();
  kState.hover = -1;
}
function drawKlineButtons() {
  if (!kState) return;
  const p = kState.period, r = kState.range;
  const b = (txt, on, act) => `<button class="kbtn${on ? ' on' : ''}" onclick="${act}">${txt}</button>`;
  $('kline-ctrl').innerHTML =
    b('日K', p === 'day', "setKline('period','day')") + b('周K', p === 'week', "setKline('period','week')") +
    `<span style="flex:1"></span>` +
    kRangeOptions(p).map(x => b('近' + x + (p === 'week' ? '周' : '日'), r === x, `setKline('range',${x})`)).join('');
}
function setKline(key, val) {
  if (!kState) return;
  if (key === 'period') {
    kState.period = val;
    if (!kRangeOptions(val).includes(kState.range)) kState.range = kRangeOptions(val)[0];
  } else kState.range = val;
  rebuildSeries();
  drawKlineButtons();
  drawKline();
}
function fmtVol(v) {
  if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿手';
  if (v >= 1e4) return (v / 1e4).toFixed(1) + '万手';
  return Math.round(v) + '手';
}
function updateKlineInfo(series, start, n, hover) {
  const i = (hover >= 0 && hover < n) ? hover : n - 1;
  const b = series[start + i];
  const prev = start + i > 0 ? series[start + i - 1].close : b.open;
  const chg = prev ? (b.close - prev) / prev * 100 : 0;
  const col = chg >= 0 ? 'var(--red)' : 'var(--green)';
  $('kline-info').innerHTML =
    `<div><b style="color:var(--text)">${b.date}</b>　开 ${b.open.toFixed(2)}　高 ${b.high.toFixed(2)}　低 ${b.low.toFixed(2)}　收 <b style="color:var(--text)">${b.close.toFixed(2)}</b>　<b style="color:${col}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</b></div>` +
    `<div>成交量 ${fmtVol(b.vol)}　换手 ${b.turn != null ? b.turn.toFixed(2) + '%' : '--'}　<span style="color:#e6edf3">白线 ${b.white != null ? b.white.toFixed(2) : '--'}</span>　<span style="color:#f59e0b">黄线 ${b.yellow != null ? b.yellow.toFixed(2) : (kState && kState.period === 'week' ? '--(周K需114周)' : '--')}</span>${hover >= 0 ? '　<span style="color:var(--blue)">← 手指位置 ' + (i + 1) + '</span>' : ''}</div>`;
  refreshMemDateText();
}

function drawKline() {
  const cv = $('kline-canvas');
  if (!kState || !kState.series || !cv || cv.style.display === 'none') return;
  const series = kState.series;
  const W = cv.clientWidth || 320, H = 300;
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const n = Math.min(kState.range, series.length);
  if (n < 2) { $('kline-info').textContent = 'K线数据不足'; return; }
  const start = series.length - n;
  const vis = series.slice(start);
  const padL = 4, padR = 48, padT = 6, axisH = 16, gap = 12;
  const plotW = W - padL - padR;
  const priceH = Math.round((H - padT - axisH - gap) * 0.72);
  const volTop = padT + priceH + gap;
  const volH = H - axisH - volTop;
  const step = plotW / n;
  const x = i => padL + (i + 0.5) * step;
  const cw = Math.max(1, Math.min(step * 0.68, 10));

  let lo = Infinity, hi = -Infinity;
  for (const b of vis) {
    lo = Math.min(lo, b.low); hi = Math.max(hi, b.high);
    if (b.white != null) { lo = Math.min(lo, b.white); hi = Math.max(hi, b.white); }
    if (b.yellow != null) { lo = Math.min(lo, b.yellow); hi = Math.max(hi, b.yellow); }
  }
  const pad = (hi - lo) * 0.05 || Math.abs(hi) * 0.01 || 1;
  lo -= pad; hi += pad;
  const y = p => padT + (hi - p) / (hi - lo) * priceH;
  const UP = '#ef4444', DOWN = '#22c55e', GRID = 'rgba(139,148,158,.16)', MUTED = '#8b949e';
  ctx.font = '10px -apple-system,sans-serif';

  // 价格网格与右轴刻度
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const p = hi - (hi - lo) * g / 4, yy = Math.round(y(p)) + 0.5;
    ctx.strokeStyle = GRID;
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + plotW, yy); ctx.stroke();
    ctx.fillStyle = MUTED; ctx.fillText(p.toFixed(2), padL + plotW + 4, yy);
  }
  // 蜡烛
  for (let i = 0; i < n; i++) {
    const b = vis[i], up = b.close >= b.open, col = up ? UP : DOWN;
    const xi = Math.round(x(i)) + 0.5;
    ctx.strokeStyle = col; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xi, y(b.high)); ctx.lineTo(xi, y(b.low)); ctx.stroke();
    const yo = y(b.open), yc = y(b.close);
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(xi - cw / 2), Math.min(yo, yc), Math.max(1, Math.round(cw)), Math.max(1, Math.abs(yc - yo)));
  }
  // 白线 / 黄线
  const drawLine = (key, color) => {
    ctx.beginPath(); let started = false;
    for (let i = 0; i < n; i++) {
      const v = vis[i][key]; if (v == null) continue;
      if (!started) { ctx.moveTo(x(i), y(v)); started = true; } else ctx.lineTo(x(i), y(v));
    }
    ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.stroke();
  };
  drawLine('yellow', '#f59e0b'); drawLine('white', '#e6edf3');
  // 成交量柱
  const maxV = Math.max(...vis.map(b => b.vol), 1);
  for (let i = 0; i < n; i++) {
    const b = vis[i], up = b.close >= b.open;
    const h = Math.max(1, b.vol / maxV * volH);
    ctx.fillStyle = up ? 'rgba(239,68,68,.75)' : 'rgba(34,197,94,.75)';
    ctx.fillRect(Math.round(x(i) - cw / 2), volTop + volH - h, Math.max(1, Math.round(cw)), h);
  }
  // 教训日等标记竖线（贯穿价格与成交量）
  if (kState.markLabel && kState.focusDate) {
    const md = kState.focusDate;
    let mi = vis.findIndex(b => b.date === md);
    if (mi < 0) mi = vis.findIndex(b => b.date >= md);
    if (mi >= 0) {
      const mx = Math.round(x(mi)) + 0.5;
      ctx.save();
      ctx.setLineDash([4, 3]); ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(mx, padT); ctx.lineTo(mx, volTop + volH); ctx.stroke();
      ctx.setLineDash([]);
      const lbl = kState.markLabel;
      ctx.font = 'bold 10px -apple-system,sans-serif';
      const tw = ctx.measureText(lbl).width;
      const lx = Math.max(padL, Math.min(padL + plotW - tw - 8, mx - tw / 2 - 4));
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(lx, padT + 1, tw + 8, 15);
      ctx.fillStyle = '#0d1117';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(lbl, lx + 4, padT + 9);
      ctx.restore();
    }
  }
  ctx.fillStyle = MUTED; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(fmtVol(maxV), padL + plotW + 4, volTop + 6);
  // 日期刻度
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(vis[0].date.slice(2), padL, H - 2);
  ctx.textAlign = 'center'; ctx.fillText(vis[Math.floor(n / 2)].date.slice(2), padL + plotW / 2, H - 2);
  ctx.textAlign = 'right'; ctx.fillText(vis[n - 1].date.slice(2), padL + plotW, H - 2);

  const hov = kState.hover;
  if (hov >= 0 && hov < n) {
    // 十字光标
    ctx.strokeStyle = 'rgba(230,237,243,.55)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(Math.round(x(hov)) + 0.5, padT); ctx.lineTo(Math.round(x(hov)) + 0.5, volTop + volH); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(padL, Math.round(y(vis[hov].close)) + 0.5); ctx.lineTo(padL + plotW, Math.round(y(vis[hov].close)) + 0.5); ctx.stroke();
    ctx.setLineDash([]);
  } else {
    // 最新收盘价虚线 + 右侧价格标签
    const last = vis[n - 1], yy = y(last.close);
    ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(230,237,243,.4)';
    ctx.beginPath(); ctx.moveTo(padL, Math.round(yy) + 0.5); ctx.lineTo(padL + plotW, Math.round(yy) + 0.5); ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = 'bold 10px -apple-system,sans-serif';
    ctx.fillStyle = last.close >= last.open ? UP : DOWN;
    ctx.fillRect(padL + plotW + 1, yy - 8, padR - 3, 16);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(last.close.toFixed(2), padL + plotW + 4, yy + 0.5);
  }
  updateKlineInfo(series, start, n, hov);
  drawSubcharts();
}

function fmtAxis(v) {
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 100) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return v.toFixed(3);
}
function subLine(ctx, arr, y, x, color, width = 1.2) {
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v == null || !isFinite(v)) continue;
    if (!started) { ctx.moveTo(x(i), y(v)); started = true; } else ctx.lineTo(x(i), y(v));
  }
  if (!started) return;
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}
function subCrosshair(g) {
  if (g.hov < 0) return;
  const { ctx, x, padT, plotH, hov } = g;
  const xx = Math.round(x(hov)) + 0.5;
  ctx.strokeStyle = 'rgba(230,237,243,.45)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + plotH); ctx.stroke();
  ctx.setLineDash([]);
}
function drawSubcharts() {
  if (!kState || !kState.series) return;
  const series = kState.series;
  const n = Math.min(kState.range, series.length);
  if (n < 2) return;
  const start = series.length - n;
  const vis = series.slice(start);
  const ind = kState.ind || (kState.ind = buildSubIndicators(series));
  const hov = (kState.hover >= 0 && kState.hover < n) ? kState.hover : -1;
  const iShow = hov >= 0 ? hov : n - 1;
  for (const s of KLINE_SUBS) {
    if (!kSubPrefs[s.id]) continue;
    const wrap = $('sub-' + s.id);
    if (wrap && wrap.style.display === 'none') continue;
    const cv = $('sub-' + s.id + '-cv');
    if (!cv) continue;
    const W = cv.clientWidth || 320, H = s.h;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const padL = 4, padR = 48, padT = 4, padB = 4;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const step = plotW / n;
    const x = i => padL + (i + 0.5) * step;
    const cw = Math.max(1, Math.min(step * 0.68, 10));
    const g = { ctx, W, H, padL, padR, padT, padB, plotW, plotH, step, x, cw, n, start, vis, ind, hov, iShow };
    ctx.font = '10px -apple-system,sans-serif';
    if (s.id === 'index') drawSubIndex(g);
    else if (s.id === 'kdj') drawSubKdj(g);
    else if (s.id === 'macd') drawSubMacd(g);
    else if (s.id === 'boll') drawSubBoll(g);
    else if (s.id === 'needle') drawSubNeedle(g);
    else if (s.id === 'brick') drawSubBrick(g);
  }
}
function drawSubIndex(g) {
  const { ctx, padL, plotW, padT, plotH, n, start, iShow, x, step, H } = g;
  const GRID = 'rgba(139,148,158,.16)', MUTED = '#8b949e';
  const vEl = $('sub-index-v');
  if (kState.indexState === 'loading') {
    if (vEl) vEl.textContent = '加载中…';
    ctx.fillStyle = MUTED; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('上证指数加载中…', padL + plotW / 2, H / 2);
    return;
  }
  const all = kState.indexSeries || [];
  const vals = all.slice(start, start + n);
  const avail = vals.filter(b => b && isFinite(b.open) && isFinite(b.high) && isFinite(b.low) && isFinite(b.close));
  if (kState.indexState === 'err' || !avail.length) {
    if (vEl) vEl.textContent = '加载失败';
    ctx.fillStyle = MUTED; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('上证指数数据暂不可用', padL + plotW / 2, H / 2);
    return;
  }
  let lo = Math.min(...avail.map(b => b.low)), hi = Math.max(...avail.map(b => b.high));
  const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.005 || 1;
  lo -= pad; hi += pad;
  const y = p => padT + (hi - p) / (hi - lo) * plotH;
  ctx.strokeStyle = GRID; ctx.lineWidth = 1;
  for (const p of [hi, (hi + lo) / 2, lo]) { const yy = Math.round(y(p)) + 0.5; ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + plotW, yy); ctx.stroke(); }
  // 上证指数 K线（蜡烛图）：与个股 K 线同一日期轴
  const cwI = Math.max(1, Math.min(step * 0.68, 8));
  for (let i = 0; i < n; i++) {
    const b = vals[i]; if (!b) continue;
    const up = b.close >= b.open, col = up ? '#ef4444' : '#22c55e';
    const xi = Math.round(x(i)) + 0.5;
    ctx.strokeStyle = col; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xi, y(b.high)); ctx.lineTo(xi, y(b.low)); ctx.stroke();
    const yo = y(b.open), yc = y(b.close);
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(xi - cwI / 2), Math.min(yo, yc), Math.max(1, Math.round(cwI)), Math.max(1, Math.abs(yc - yo)));
  }
  ctx.fillStyle = MUTED; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '9px -apple-system,sans-serif';
  ctx.fillText(fmtAxis(hi), padL + plotW + 4, padT + 5);
  ctx.fillText(fmtAxis(lo), padL + plotW + 4, padT + plotH - 5);
  subCrosshair(g);
  let i = iShow;
  while (i > 0 && !vals[i]) i--;
  const b = vals[i];
  if (b) {
    let prevBar = i > 0 ? vals[i - 1] : null;
    if (!prevBar && start + i > 0) prevBar = all[start + i - 1];
    const prev = prevBar && prevBar.close;
    const pct = prev ? (b.close / prev - 1) * 100 : null;
    const col = pct == null ? 'var(--muted)' : pct >= 0 ? 'var(--red)' : 'var(--green)';
    if (vEl) vEl.innerHTML = `<b style="color:var(--text)">${b.close.toFixed(2)}</b>${pct != null ? ` <b style="color:${col}">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</b>` : ''}`;
  } else if (vEl) vEl.textContent = '--';
}
function drawSubKdj(g) {
  const { ctx, padL, plotW, padT, plotH, n, start, x, iShow } = g;
  const GRID = 'rgba(139,148,158,.16)';
  const K = g.ind.kdj.K.slice(start, start + n), D = g.ind.kdj.D.slice(start, start + n), J = g.ind.kdj.J.slice(start, start + n);
  let lo = Math.min(...K, ...D, ...J, 0), hi = Math.max(...K, ...D, ...J, 100);
  const pad = (hi - lo) * 0.05 || 1; lo -= pad; hi += pad;
  const y = p => padT + (hi - p) / (hi - lo) * plotH;
  ctx.setLineDash([3, 3]); ctx.strokeStyle = GRID; ctx.lineWidth = 1;
  for (const lv of [20, 80]) { const yy = Math.round(y(lv)) + 0.5; ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + plotW, yy); ctx.stroke(); }
  ctx.setLineDash([]);
  subLine(ctx, K, y, x, '#e6edf3'); subLine(ctx, D, y, x, '#f59e0b'); subLine(ctx, J, y, x, '#a855f7');
  ctx.fillStyle = '#8b949e'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '9px -apple-system,sans-serif';
  ctx.fillText('80', padL + plotW + 4, y(80)); ctx.fillText('20', padL + plotW + 4, y(20));
  subCrosshair(g);
  const vEl = $('sub-kdj-v');
  if (vEl) vEl.innerHTML = `<span style="color:#e6edf3">K ${K[iShow].toFixed(1)}</span> <span style="color:#f59e0b">D ${D[iShow].toFixed(1)}</span> <span style="color:#a855f7">J ${J[iShow].toFixed(1)}</span>`;
}
function drawSubMacd(g) {
  const { ctx, padL, plotW, padT, plotH, n, start, x, cw, iShow } = g;
  const m = g.ind.macd;
  const dif = m.dif.slice(start, start + n), dea = m.dea.slice(start, start + n), hist = m.hist.slice(start, start + n);
  let lo = Math.min(...dif, ...dea, ...hist, 0), hi = Math.max(...dif, ...dea, ...hist, 0);
  const pad = (hi - lo) * 0.08 || 0.01; lo -= pad; hi += pad;
  const y = p => padT + (hi - p) / (hi - lo) * plotH;
  const y0 = Math.round(y(0)) + 0.5;
  ctx.strokeStyle = 'rgba(139,148,158,.4)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, y0); ctx.lineTo(padL + plotW, y0); ctx.stroke();
  for (let i = 0; i < n; i++) {
    const v = hist[i]; if (v == null) continue;
    const yy = y(v);
    ctx.fillStyle = v >= 0 ? 'rgba(239,68,68,.75)' : 'rgba(34,197,94,.75)';
    ctx.fillRect(Math.round(x(i) - cw / 2), Math.min(y0, yy), Math.max(1, Math.round(cw)), Math.max(1, Math.abs(yy - y0)));
  }
  subLine(ctx, dif, y, x, '#e6edf3'); subLine(ctx, dea, y, x, '#f59e0b');
  ctx.fillStyle = '#8b949e'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '9px -apple-system,sans-serif';
  ctx.fillText('0', padL + plotW + 4, y0);
  subCrosshair(g);
  const vEl = $('sub-macd-v');
  const f3 = v => Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
  if (vEl) {
    const hv = hist[iShow];
    vEl.innerHTML = `<span style="color:#e6edf3">DIF ${f3(dif[iShow])}</span> <span style="color:#f59e0b">DEA ${f3(dea[iShow])}</span> <span style="color:${hv >= 0 ? 'var(--red)' : 'var(--green)'}">柱 ${hv >= 0 ? '+' : ''}${f3(hv)}</span>`;
  }
}
function drawSubBoll(g) {
  const { ctx, padL, plotW, padT, plotH, n, start, x, vis, iShow } = g;
  const b = g.ind.boll;
  const up = b.up.slice(start, start + n), mid = b.mid.slice(start, start + n), low = b.low.slice(start, start + n);
  const cls = vis.map(v => v.close);
  const cand = [...up, ...mid, ...low, ...cls].filter(v => v != null && isFinite(v));
  let lo = Math.min(...cand), hi = Math.max(...cand);
  const pad = (hi - lo) * 0.05 || Math.abs(hi) * 0.01 || 1; lo -= pad; hi += pad;
  const y = p => padT + (hi - p) / (hi - lo) * plotH;
  ctx.strokeStyle = 'rgba(139,148,158,.16)'; ctx.lineWidth = 1;
  for (const p of [hi, (hi + lo) / 2, lo]) { const yy = Math.round(y(p)) + 0.5; ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + plotW, yy); ctx.stroke(); }
  let first = -1, last = -1;
  for (let i = 0; i < n; i++) { if (up[i] != null && low[i] != null) { if (first < 0) first = i; last = i; } }
  if (first >= 0) {
    ctx.beginPath();
    for (let i = first; i <= last; i++) { if (up[i] == null) continue; const yy = y(up[i]); if (i === first) ctx.moveTo(x(i), yy); else ctx.lineTo(x(i), yy); }
    for (let i = last; i >= first; i--) { if (low[i] == null) continue; ctx.lineTo(x(i), y(low[i])); }
    ctx.closePath();
    ctx.fillStyle = 'rgba(79,156,249,.08)'; ctx.fill();
  }
  subLine(ctx, up, y, x, '#ef4444', 1.1);
  subLine(ctx, mid, y, x, '#f59e0b', 1.2);
  subLine(ctx, low, y, x, '#22c55e', 1.1);
  subLine(ctx, cls, y, x, '#e6edf3', 1.2);
  subCrosshair(g);
  const vEl = $('sub-boll-v');
  if (vEl) {
    const i = iShow;
    if (mid[i] != null) vEl.innerHTML = `<span style="color:#ef4444">上 ${up[i].toFixed(2)}</span> <span style="color:#f59e0b">中 ${mid[i].toFixed(2)}</span> <span style="color:#22c55e">下 ${low[i].toFixed(2)}</span> <span style="color:#e6edf3">收 ${cls[i].toFixed(2)}</span>`;
    else vEl.textContent = '数据不足（需20根K线）';
  }
}
function drawSubNeedle(g) {
  const { ctx, padL, plotW, padT, plotH, n, start, x, iShow } = g;
  const sh = g.ind.wash.short.slice(start, start + n), lg = g.ind.wash.long_.slice(start, start + n);
  const y = p => padT + (100 - p) / 100 * plotH;
  ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(139,148,158,.16)'; ctx.lineWidth = 1;
  for (const lv of [20, 80]) { const yy = Math.round(y(lv)) + 0.5; ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + plotW, yy); ctx.stroke(); }
  ctx.setLineDash([]);
  subLine(ctx, sh, y, x, '#e6edf3', 1.3);
  subLine(ctx, lg, y, x, '#ef4444', 1.3);
  ctx.fillStyle = '#8b949e'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '9px -apple-system,sans-serif';
  ctx.fillText('80', padL + plotW + 4, y(80)); ctx.fillText('20', padL + plotW + 4, y(20));
  subCrosshair(g);
  const vEl = $('sub-needle-v');
  if (vEl) vEl.innerHTML = `<span style="color:#e6edf3">散户线 ${sh[iShow].toFixed(1)}</span> <span style="color:#ef4444">机构线 ${lg[iShow].toFixed(1)}</span>`;
}
function drawSubBrick(g) {
  const { ctx, padL, plotW, padT, plotH, n, start, x, cw, iShow } = g;
  const full = g.ind.brick;
  const bs = full.slice(start, start + n);
  const maxRaw = Math.max(...bs, 0);
  const hi = maxRaw > 0 ? maxRaw * 1.12 : 1;
  const y = v => padT + (1 - v / hi) * plotH;
  const base = padT + plotH;
  ctx.strokeStyle = 'rgba(139,148,158,.16)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, Math.round(base) + 0.5); ctx.lineTo(padL + plotW, Math.round(base) + 0.5); ctx.stroke();
  for (let i = 0; i < n; i++) {
    const gi = start + i, v = bs[i], prev = gi > 0 ? full[gi - 1] : v;
    const red = v > prev, yy = y(v);
    ctx.fillStyle = red ? 'rgba(239,68,68,.8)' : 'rgba(34,197,94,.8)';
    ctx.fillRect(Math.round(x(i) - cw / 2), yy, Math.max(1, Math.round(cw)), Math.max(1, base - yy));
  }
  const fB = v => v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
  ctx.fillStyle = '#8b949e'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '9px -apple-system,sans-serif';
  ctx.fillText(maxRaw > 0 ? fB(maxRaw) : '0', padL + plotW + 4, padT + 5);
  ctx.fillText('0', padL + plotW + 4, base - 5);
  subCrosshair(g);
  const vEl = $('sub-brick-v');
  if (vEl) {
    const i = iShow, gi = start + i;
    const v = bs[i], prev = gi > 0 ? full[gi - 1] : v;
    const red = v > prev;
    let txt = `<span style="color:${red ? 'var(--red)' : 'var(--green)'}">${red ? '红砖' : '绿砖'}</span> ${fB(v)}`;
    if (gi >= 2) {
      const p1 = full[gi - 1], p2 = full[gi - 2];
      const isRed = v > p1, wasRed = p1 > p2;
      const rise = Math.abs(v - p1), fall = Math.abs(p1 - p2);
      if (isRed && !wasRed) txt += fall > 0 && rise >= (2 / 3) * fall ? ` <b style="color:var(--yellow)">⚡绿转强红</b>` : ` <span style="color:var(--yellow)">绿转红(弱)</span>`;
    }
    vEl.innerHTML = txt;
  }
}

function klinePointer(e) {
  if (!kState || !kState.series) return;
  const cv = $('kline-canvas'), r = cv.getBoundingClientRect();
  const px = e.clientX - r.left;
  const n = Math.min(kState.range, kState.series.length);
  const plotW = r.width - 4 - 48;
  let i = Math.floor((px - 4) / (plotW / n));
  if (i < 0) i = 0; if (i > n - 1) i = n - 1;
  if (kState.hover !== i) { kState.hover = i; drawKline(); }
}
function klineLeave() { if (kState && kState.hover !== -1) { kState.hover = -1; drawKline(); } }
function bindKlineEvents() {
  const cvs = [$('kline-canvas'), ...document.querySelectorAll('.k-sub-cv')];
  for (const cv of cvs) {
    if (!cv || cv._kbound) continue;
    cv._kbound = true;
    cv.addEventListener('pointerdown', e => { klinePointer(e); });
    cv.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || e.buttons || e.pressure > 0) klinePointer(e); });
    cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') klineLeave(); });
    cv.addEventListener('pointercancel', klineLeave);
  }
}
window.addEventListener('resize', () => { if (kState && $('detail-sheet').classList.contains('open')) drawKline(); });

// ===== 交易计划：止损价 / 目标价 / 仓位（依据策略 md 中的止损与盈亏比规则） =====
const PLAN_RULES = [
  { key: 'B1', hold: '2~3个交易日（不涨就走）', rr: 3, stopType: '今日K线最低价（最严格）', sellText: '第2天观察，第3天尾盘不涨就卖；已盈利可上移止损，按止盈/止损管理', note: 'B1 是低吸买点：参考买点=选出日收盘价，次日高开不追，按实际成交价重算止损止盈。评分<80 基准 3:1；80~89 分 3.5:1；≥90 分 4:1。跌破止损无条件离场；若次日高开追高，止损距离变大，应重新评估。' },
  { key: 'B2', hold: '2个交易日（第2天尾盘不涨就卖）', rr: 2, stopType: 'N型结构低点（近10日最低价近似）', sellText: '第2天尾盘不涨就卖；最迟第3天清仓；跌破结构低点说明形态失败、全卖', note: 'B2 = B1 买点的次日、当天阳线涨幅 ≥3.8%。参考买点=选出日收盘价（尾盘确认），次日高开不追、按实际成交价重算。评分<80 基准 2:1；80~89 分 2.5:1；≥90 分 3:1。' },
  { key: 'B3', hold: '次日尾盘不涨就卖（T+1）', rr: 2, stopType: 'B3阳线最低价；备选为B2大阳线中间值', sellText: '买入后第1个可卖日（次日）尾盘不涨就卖；已盈利可按止损/目标持有，出现放量阴线减仓50%', note: 'B3 评分<80 基准 2:1；80~89 分 2.5:1；≥90 分 3:1（参考位）。交易纪律：次日尾盘不涨先卖；已盈利可上移止损、按目标价或放量阴线减仓管理；跌破止损坚决走。' },
  { key: '砖型图', hold: '4-6个交易日', rr: 1.5, stopType: '今日K线最低价；2日不涨就走', sellText: '2日不涨就走；脱离成本区5%以上止盈，最多持4-6天，不恋战', note: '脱离成本区5%以上止盈，最多持4-6天，不恋战。' },
  { key: '单针下20', hold: '1-3个交易日', rr: 1.5, stopType: '跌破今日最低价即偷袭失败', sellText: '1~3天超短线，不涨就走；跌破今日最低价即失败离场', note: '超短线，失败立刻离场；大盘或个股放量下跌时不要用此策略。' },
  { key: '主线突破', hold: '趋势持有（回测均持约18天，最长120天）', rr: 3, stopType: '买入价下方6%（按次日实际成交价计算；次日高开>5%放弃）', sellText: '收盘连续3日跌破MA20 → 次日开盘卖；−6%硬止损；最长持有120个交易日', note: '来自牛人“欧奈尔杯柄”+2025~2026主板回测：60日新高 + 前60日振幅≤45% + 量≥1.5×20日均量 + 收盘>MA60且MA60 20日上行 + AMV5日≥0。买入价下方6%硬止损；收盘连续3个交易日跌破MA20，次日开盘卖出；不补仓摊平，浮盈且再次突破新平台最多加1次。回测胜率约33%、盈亏比3.63，靠少数大赢家赚钱，必须严格执行止损；不套用J≥70追高过滤。' },
];
let planIdx = -1;

// 止损价 / 止盈价核心计算在 scorer.js → calcTradePlan(bars, key)（选股列表的 sl/tg 字段也由它生成）
function computePlan(i, capital) {
  const bars = kState && kState.day;
  const score = currentDetail && currentDetail.s ? currentDetail.s[i] : null;
  const base = calcTradePlan(bars, PLAN_RULES[i].key, score);
  if (!base) return null;
  const rule = PLAN_RULES[i];
  const { buy, stop, altStop, altLabel, risk, riskPct, target, rr } = base;
  // 仓位：单笔最大亏损 = 总资金×2%；单票市值 ≤ 总资金×30%；按 100 股整数倍
  const maxRisk = capital * 0.02;
  let shares = Math.floor(maxRisk / risk / 100) * 100;
  const capShares = Math.floor(capital * 0.30 / buy / 100) * 100;
  const cappedBy = shares > capShares;
  if (cappedBy) shares = capShares;
  if (shares < 100) shares = 0;
  return {
    rule, buy, stop, altStop, altLabel, risk, riskPct, target, rr, score,
    shares, cappedBy, amount: shares * buy, posPct: capital > 0 ? shares * buy / capital * 100 : 0,
    maxLoss: shares * risk, maxLossPct: capital > 0 ? shares * risk / capital * 100 : 0,
  };
}

function selectPlan(i) { planIdx = i; renderPlanCard(); }
function setCapital(v) {
  const n = Math.floor(+String(v).replace(/[^\d.]/g, ''));
  if (n > 0) localStorage.setItem('capital', String(n));
  renderPlanCard();
}

function renderPlanCard() {
  const box = $('plan-card');
  if (!box || !kState || !kState.day || !currentDetail) return;
  const r = currentDetail;
  if (planIdx < 0) planIdx = Math.max(0, r.s.indexOf(Math.max(...r.s)));
  const capital = +(localStorage.getItem('capital') || 100000);
  const p = computePlan(planIdx, capital);
  if (!p) return;
  const chips = KEYS.map((k, i) => `<button class="kbtn${i === planIdx ? ' on' : ''}" onclick="selectPlan(${i})">${k} ${r.s[i]}</button>`).join('');
  const warns = [];
  if (r.zt) warns.push('⚠ 今日涨停封板 / 一字板，次日大概率买不进，不要追高挂单');
  if (r.a != null && r.a < 1) warns.push(`⚠ 今日成交额约 ${r.a.toFixed(2)} 亿，流动性差，注意买卖冲击成本`);
  if (r.l && r.l < 240) warns.push(`⚠ 次新股（上市约 ${r.l} 个交易日），波动大、无历史参照`);
  if (r.st) warns.push('⚠ ST / *ST 股票，退市与流动性风险高');
  if (r.s[planIdx] < 50) warns.push('⚠ 该策略当前得分低于 50，以下价位仅作规则参考，不构成买入信号');
  const b123 = ['B1', 'B2', 'B3'].map(k => {
    const i = KEYS.indexOf(k);
    const bp = calcTradePlan(kState.day, k, r.s[i]);
    if (!bp || bp.target == null) return '';
    const rule = PLAN_RULES[i];
    const rrTag = bp.rr > rule.rr ? `<span class="tag r" style="font-size:10px">高盈亏比</span>` : '';
    const tPct = (bp.target / bp.buy - 1) * 100, sPct = (bp.stop / bp.buy - 1) * 100;
    return `<div class="plan-sum${i === planIdx ? ' on' : ''}" onclick="selectPlan(${i})">
      <div class="plan-sum-h"><b>${k} ${r.s[i]} 分</b> ${rrTag}<span class="plan-sum-rr">买点 ¥${bp.buy.toFixed(2)} · 止损 ¥${bp.stop.toFixed(2)}（${sPct.toFixed(1)}%）· 止盈 ¥${bp.target.toFixed(2)}（+${tPct.toFixed(1)}%）· <b>盈亏比 ${bp.rr}:1</b></span></div>
      <div class="plan-sum-sell">卖点：${esc(rule.sellText || rule.hold)}</div>
    </div>`;
  }).join('');
  box.innerHTML = `<div class="card" style="margin:0 0 12px">
    <h3 style="display:flex;align-items:center;gap:8px">交易计划 · 买点/卖点/止损/止盈
      <span style="margin-left:auto;display:flex;align-items:center;gap:4px;font-weight:400;text-transform:none;letter-spacing:0;color:var(--muted);font-size:11px">总资金 ¥<input class="plan-cap" type="number" inputmode="numeric" min="1000" step="10000" value="${capital}" onchange="setCapital(this.value)"></span>
    </h3>
    <div class="plan-chips">${chips}</div>
    ${warns.length ? `<div class="plan-warn" style="margin-bottom:6px">${warns.join('<br>')}</div>` : ''}
    <div class="detail-row"><span class="detail-key">买点（参考买入价，选出日收盘）</span><span class="detail-val">¥${p.buy.toFixed(2)}</span></div>
    <div class="detail-row"><span class="detail-key">卖点（时间纪律）</span><span class="detail-val" style="font-weight:500;font-size:12px">${esc(p.rule.sellText || p.rule.hold)}</span></div>
    <div class="detail-row"><span class="detail-key">止损价</span><span class="detail-val plan-bad">¥${p.stop.toFixed(2)}（−${p.riskPct.toFixed(1)}%）</span></div>
    <div class="detail-row"><span class="detail-key">止损依据</span><span class="detail-val" style="font-weight:400;font-size:12px">${p.rule.stopType}</span></div>
    ${p.altStop != null ? `<div class="detail-row"><span class="detail-key">备选止损 · ${p.altLabel}</span><span class="detail-val">¥${p.altStop.toFixed(2)}（−${((p.buy - p.altStop) / p.buy * 100).toFixed(1)}%）</span></div>` : ''}
    <div class="detail-row"><span class="detail-key">止盈价（目标价）</span><span class="detail-val">${p.target != null ? `<span class="plan-ok">¥${p.target.toFixed(2)}（+${((p.target / p.buy - 1) * 100).toFixed(1)}%）</span>　盈亏比 <b>${p.rr}:1</b>${p.score != null && (p.rule.key === 'B1' || p.rule.key === 'B2' || p.rule.key === 'B3') ? `　<span style="font-size:11px;color:var(--muted)">评分 ${p.score} 挂钩</span>` : ''}${(p.rule.key === 'B3' || p.rule.key === '主线突破') ? '（参考位）' : ''}` : '不设固定止盈，不破止损持有'}</span></div>
    <div class="detail-row"><span class="detail-key">目标盈亏比规则</span><span class="detail-val" style="font-weight:400;font-size:12px">${p.rule.key === 'B1' || p.rule.key === 'B2' || p.rule.key === 'B3' ? `B1 基准 3:1（80~89 分 3.5:1 / ≥90 分 4:1）；B2、B3 基准 2:1（80~89 分 2.5:1 / ≥90 分 3:1）` : `固定 ${p.rule.rr}:1`}</span></div>
    <div class="detail-row"><span class="detail-key">建议持有</span><span class="detail-val">${p.rule.hold}</span></div>
    <div class="detail-row"><span class="detail-key">建议仓位（单笔风险≤总资金2%）</span><span class="detail-val">${p.shares > 0 ? `${p.shares} 股 ≈ ¥${Math.round(p.amount).toLocaleString()}（占总资金 ${p.posPct.toFixed(1)}%）` : '资金不足，按规则 1 手也无法买入'}</span></div>
    <div class="detail-row"><span class="detail-key">触发止损最大亏损</span><span class="detail-val">${p.shares > 0 ? `约 ¥${Math.round(p.maxLoss).toLocaleString()}（总资金 ${p.maxLossPct.toFixed(2)}%）` : '—'}</span></div>
    ${b123 ? `<div style="margin-top:10px;font-size:11px;color:var(--muted);margin-bottom:4px">B1 / B2 / B3 计划一览（点任一行切换上方明细；评分越高目标盈亏比越高）</div><div class="plan-sum-list">${b123}</div>` : ''}
    <div class="plan-note">${p.cappedBy ? '仓位已按"单票不超过总资金30%"封顶，而非2%风险上限。' : ''}${p.rule.note}</div>
  </div>`;
}

// ===== 形态记忆：经典模板相似度 + 踩坑记忆（保存在本机浏览器） =====
const POS_SHOW = 0.84;       // 与经典模板相似度 ≥ 此值，列表显示"≈模板名 xx%"（含10个内置B1模板后校准：≥0.84 全市场93只）
const SHOW_AFTER_DAYS = 5;   // 模板/经验教训回看：展示截止日后再看多少个交易日
const NEG_THRESH = 0.86;     // 与踩坑案例相似度 ≥ 此值开始扣分（校准：随机两只中位 0.63，前1%约0.88）
let posTemplates = JSON.parse(localStorage.getItem('posTemplates') || '[]');   // [{id,name,type,code,sname,date,sig}]
let negMemory = JSON.parse(localStorage.getItem('negMemory') || '[]');         // [{id,code,sname,date,sig}]
const shapeCache = new Map();
function saveMem() {
  localStorage.setItem('posTemplates', JSON.stringify(posTemplates));
  localStorage.setItem('negMemory', JSON.stringify(negMemory));
}
function rowShape(r) {
  if (!r.sh) return null;
  if (!shapeCache.has(r.c)) shapeCache.set(r.c, decodeShape(r.sh));
  return shapeCache.get(r.c);
}
function allNegMemories() { return [...(window.BUILTIN_NEG_MEMORY || []), ...negMemory]; }
// 踩坑扣分：与该股形态最相似的踩坑案例（内置+本机）相似度≥阈值时返回 {pen, sim, m}
function negPenalty(r) {
  const all = allNegMemories();
  if (!all.length) return null;
  const a = rowShape(r); if (!a) return null;
  let best = null;
  for (const m of all) {
    const s = shapeSimilarity(a, decodeShape(m.sig));
    if (!best || s > best.sim) best = { sim: s, m };
  }
  if (!best || best.sim < NEG_THRESH) return null;
  const pen = Math.min(18, 4 + Math.round((best.sim - NEG_THRESH) / (1 - NEG_THRESH) * 14));
  return { pen, sim: best.sim, m: best.m };
}
function allTemplates() { return [...(window.BUILTIN_TEMPLATES || []), ...posTemplates]; }
function posMatches(r) {
  const tpls = allTemplates();
  if (!tpls.length) return [];
  const a = rowShape(r); if (!a) return [];
  return tpls.map(t => ({ t, sim: shapeSimilarity(a, decodeShape(t.sig)) })).sort((x, y) => y.sim - x.sim);
}
function effScore(r, base) {
  const p = negPenalty(r);
  return p ? Math.max(0, base - p.pen) : base;
}
// 图表当前选定日期（手指位置，否则最新一根）对应的形态签名
function currentSigInfo() {
  if (!kState || !kState.day || !kState.series) return null;
  const bars = kState.day;
  let endIdx = bars.length - 1;
  if (kState.hover >= 0) {
    const n = Math.min(kState.range, kState.series.length);
    const sb = kState.series[kState.series.length - n + Math.min(kState.hover, n - 1)];
    if (sb) { const di = bars.findIndex(b => b.date === sb.date); if (di >= 0) endIdx = di; }
  } else if (kState.focusDate) {
    // 从复盘页进入时默认保存“复盘验证日（走好/走坏当天）”的图形，而不是之后或之前的走势
    for (let i = bars.length - 1; i >= 0; i--) {
      if (bars[i].date <= kState.focusDate) { endIdx = i; break; }
    }
  }
  const sig = shapeSignature(bars.slice(0, endIdx + 1));
  return sig ? { sig, endIdx, date: bars[endIdx].date, enc: encodeShape(sig) } : null;
}
function sigDateTag(info) {
  if (!kState || !kState.day || !info) return '';
  const latest = kState.day[kState.day.length - 1].date;
  if (kState.trim && kState.focusDate && info.date === kState.focusDate) return kState.markLabel ? `（${kState.markLabel}）` : '（模板日）';
  if (info.date === latest) return '（最新）';
  if (kState.focusDate && info.date === kState.focusDate) return '（复盘日）';
  return '（历史）';
}
function refreshMemDateText() {
  const el = $('mem-date-txt'); if (!el || !kState || !kState.day) return;
  const info = currentSigInfo(); if (!info) return;
  el.textContent = info.date + sigDateTag(info);
}
function updateDetailRing() {
  const r = currentDetail; if (!r) return;
  const eff = effScore(r, Math.max(...r.s));
  const num = $('ring-num'), arc = $('ring-arc');
  if (num) { num.textContent = eff; num.className = 'ring-num ' + scoreClass(eff); }
  if (arc) { arc.setAttribute('stroke', scoreColor(eff)); arc.setAttribute('stroke-dasharray', Math.round(eff * 2.136) + ' 213.6'); }
}
function renderMemCard() {
  const box = $('mem-card');
  if (!box || !currentDetail || !kState || !kState.day) return;
  const r = currentDetail;
  const info = currentSigInfo(); if (!info) { box.innerHTML = ''; return; }
  const pen = negPenalty(r);
  const matches = posMatches(r);
  const posHtml = matches.length ? matches.slice(0, 6).map(({ t, sim }) => `<div class="detail-row"><span class="detail-key" style="font-size:13px">${esc(t.name)} <span class="tag b" style="font-size:10px">${esc(t.type || '模板')}</span> <span style="font-size:10px;color:var(--muted)">${esc(t.sname || '')} ${t.date || ''}</span></span><span class="detail-val" style="color:${sim >= 0.9 ? 'var(--green)' : sim >= POS_SHOW ? 'var(--yellow)' : 'var(--muted)'}">${(sim * 100).toFixed(1)}%</span></div>`).join('') + (matches.length > 6 ? `<div style="font-size:11px;color:var(--muted);margin:2px 0 4px">共 ${matches.length} 个模板，仅显示最相似的 6 个</div>` : '')
    : `<div style="font-size:12px;color:var(--muted);line-height:1.6;margin-bottom:4px">还没有经典模板：在K线图上点选经典形态的截止日，命名后点"存为经典模板"，之后每只股票都会与它比对相似度。</div>`;
  const raw = Math.max(...r.s);
  box.innerHTML = `<div class="card" style="margin:0 0 12px">
    <h3>形态匹配与记忆</h3>
    ${pen ? `<div class="plan-warn" style="margin-bottom:6px">⚠ 与${pen.m.builtin ? '内置' : ''}踩坑案例「${esc(pen.m.sname)} ${pen.m.date}」形态相似 ${(pen.sim * 100).toFixed(1)}%，综合评分已打低 −${pen.pen} 分（原始最高 ${raw} → 有效 ${Math.max(0, raw - pen.pen)}）</div>` : ''}
    <div style="font-size:12px;color:var(--muted);margin-bottom:2px">与经典模板的形态相似度（近20根K线）</div>
    ${posHtml}
    <div class="detail-row"><span class="detail-key">形态截止日 <span style="font-size:10px;color:var(--muted)">（在K线图上点某天可改）</span></span><span class="detail-val" id="mem-date-txt">${info.date}${sigDateTag(info)}</span></div>
    <div style="display:flex;gap:6px;margin-top:8px">
      <input id="tpl-name" class="plan-cap" style="flex:1;min-width:0;text-align:left" placeholder="模板名，如 B1-缩量十字" maxlength="20">
      <select id="tpl-type" class="plan-cap" style="width:78px;text-align:left"><option>B1</option><option>B2</option><option>B3</option><option>砖型图</option><option>单针</option><option>主线突破</option><option>其他</option></select>
    </div>
    <div style="display:flex;gap:6px;margin-top:8px">
      <button class="btn btn-ghost btn-sm" style="flex:1" onclick="savePosTemplate()">⭐ 存为经典模板</button>
      <button class="btn btn-ghost btn-sm" style="flex:1;color:var(--red);border-color:var(--red)" onclick="saveNegMemory()">📉 记为踩坑（表现差）</button>
    </div>
    <div class="plan-note">经典模板用于对比相似度；踩坑记忆（含内置踩坑图形）会把相似股票的综合评分打低（相似度≥${Math.round(NEG_THRESH * 100)}% 开始扣分，最多 −18）。自建记忆保存在本机浏览器，可在「模板」页查看/点击回看当时K线或删除（内置模板与内置踩坑不可删除）。</div>
  </div>`;
  const sel = $('tpl-type');
  if (sel) { const b = bestLabel(r); if ([...sel.options].some(o => o.value === b)) sel.value = b; }
}
function savePosTemplate() {
  if (!currentDetail || !kState || !kState.day) return;
  const info = currentSigInfo(); if (!info) return;
  const nameEl = $('tpl-name'), typeEl = $('tpl-type');
  const type = (typeEl && typeEl.value) || '其他';
  const name = (nameEl && nameEl.value.trim()) || (type + '经典图');
  posTemplates.push({ id: Date.now().toString(36), name, type, code: currentDetail.c, sname: currentDetail.n, date: info.date, sig: info.enc });
  saveMem();
  showToast('已存为经典模板：' + name);
  renderMemCard();
  if ($('page-pick').classList.contains('active')) renderPick();
  if ($('page-template') && $('page-template').classList.contains('active')) renderTemplate();
}
function saveNegMemory() {
  if (!currentDetail || !kState || !kState.day) return;
  const info = currentSigInfo(); if (!info) return;
  if (allNegMemories().some(m => m.code === currentDetail.c && m.date === info.date)) { showToast('该形态已在踩坑记忆中（含内置）'); return; }
  negMemory.push({ id: Date.now().toString(36), code: currentDetail.c, sname: currentDetail.n, date: info.date, sig: info.enc });
  saveMem();
  showToast('已记入踩坑：以后遇到相似形态会打低评分');
  updateDetailRing();
  renderMemCard();
  if ($('page-pick').classList.contains('active')) renderPick();
  if ($('page-template') && $('page-template').classList.contains('active')) renderTemplate();
}
function delPosTemplate(id) { posTemplates = posTemplates.filter(t => t.id !== id); saveMem(); if ($('page-template') && $('page-template').classList.contains('active')) renderTemplate(); if ($('detail-sheet').classList.contains('open')) renderMemCard(); if ($('page-pick').classList.contains('active')) renderPick(); }
function delNegMemory(id) { negMemory = negMemory.filter(m => m.id !== id); saveMem(); if ($('page-template') && $('page-template').classList.contains('active')) renderTemplate(); if ($('detail-sheet').classList.contains('open')) { updateDetailRing(); renderMemCard(); } if ($('page-pick').classList.contains('active')) renderPick(); }

// ===== 详情页 =====
function updateDetailNavButtons() {
  const prev = $('detail-prev'), next = $('detail-next');
  const has = !!(detailNav && detailNav.items && detailNav.items.length > 1);
  if (prev) { prev.style.display = has ? '' : 'none'; if (has) prev.disabled = detailNav.idx <= 0; }
  if (next) { next.style.display = has ? '' : 'none'; if (has) next.disabled = detailNav.idx >= detailNav.items.length - 1; }
}
function openNavItem(item, idx) {
  if (!item) return;
  if (item.templateKind) { openTemplateStock(item.templateKind, item.templateId, idx); return; }
  openDetail(item.code, Object.assign({ keepNav: true, navIdx: idx }, item.opts || {}));
}
function detailStep(dir) {
  if (!detailNav || !detailNav.items || !detailNav.items.length) return;
  const ni = detailNav.idx + dir;
  if (ni < 0 || ni >= detailNav.items.length) return;
  openNavItem(detailNav.items[ni], ni);
}
function buildDetailNav(code) {
  const mk = codes => {
    if (!codes || codes.length < 2) return null;
    const i = codes.indexOf(code);
    return i >= 0 ? { items: codes.map(c => ({ code: c })), idx: i } : null;
  };
  if ($('page-pick') && $('page-pick').classList.contains('active')) return mk(filtered().map(x => x.c));
  if ($('page-watch') && $('page-watch').classList.contains('active')) {
    const have = new Set(((DATA && DATA.stocks) || []).map(r => r.c));
    return mk(watchlist.map(w => w.code).filter(c => have.has(c)));
  }
  if ($('page-search') && $('page-search').classList.contains('active')) return mk(searchResults().map(r => r.c));
  return null;
}
function openDetail(code, opts) {
  const r = DATA && DATA.stocks.find(x => x.c === code);
  if (!r) { showToast('该股票不在本次扫描结果中'); return; }
  // 记录当前页面可切换的股票列表顺序，顶部 ◀ ▶ 在相邻股票间切换
  const navIdx = (opts && opts.navIdx != null) ? opts.navIdx : null;
  if (opts && opts.keepNav && detailNav) {
    if (navIdx != null && navIdx >= 0 && navIdx < detailNav.items.length) detailNav.idx = navIdx;
    else { const ii = detailNav.items.findIndex(it => it.code === code); if (ii >= 0) detailNav.idx = ii; }
  } else {
    detailNav = buildDetailNav(code);
  }
  currentDetail = r;
  const focusDate = opts && opts.focusDate ? opts.focusDate : null;
  const trimKline = !!(opts && opts.trimKline);
  const templateLabel = (opts && opts.templateLabel) || '';
  const templateDate = (opts && opts.templateDate) || '';
  const lessonLabel = (opts && opts.lessonLabel) || '';
  const afterDays = Math.max(0, +(opts && opts.afterDays) || 0);
  const markLabel = (opts && opts.markLabel) || (opts && opts.lessonMark) || '';
  planIdx = -1;
  const navPos = detailNav ? `<span class="sheet-pos">${detailNav.idx + 1}/${detailNav.items.length}</span>` : '';
  $('sheet-title').innerHTML = `${esc(r.n)} ${r.c}${navPos ? ' ' + navPos : ''}`;
  updateDetailNavButtons();
  const inWatch = watchlist.some(w => w.code === code);
  const wb = $('watch-btn');
  wb.style.display = '';
  wb.textContent = inWatch ? '★ 已自选' : '☆ 自选';
  wb.style.color = inWatch ? 'var(--yellow)' : '';
  const bestName = bestLabel(r);
  const best = effScore(r, Math.max(...r.s));   // 有效分（含踩坑形态扣分）
  const det = (DATA.details && DATA.details[code]) || {};
  const trisk = (typeof turnoverRisk === 'function') ? turnoverRisk(r) : { pen: 0, tags: [], notes: [] };
  const fu = (typeof fundAdjust === 'function') ? fundAdjust(r) : { adj: 0, items: [], tags: [] };
  const fuB2 = (typeof fundAdjust === 'function') ? fundAdjust(r, 'B2') : fu;
  const adjItem = (t, v) => `<div class="reason-item ${v > 0 ? 'pos' : v < 0 ? 'neg' : 'neu'}">${v > 0 ? '▲' : v < 0 ? '▼' : '—'} ${esc(t)}<span style="float:right;font-weight:700;color:${v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--muted)'}">${v > 0 ? '+' : ''}${v}</span></div>`;
  const avTxt = v => v === 5 ? '活跃市值·当日≥+4% 多头确认日' : v === 3 ? '活跃市值·站上20日均线≥+2%（多头趋势）' : '活跃市值调整';
  const avGen = r.av || 0, avB2 = r.av2 != null ? r.av2 : avGen;
  const fundAdjHtml = (() => {
    const parts = [];
    if (fu.items.length) parts.push(`<div style="font-size:11px;color:var(--muted);margin:6px 0 2px">资金筹码调整（B1/B3/砖型图/单针下20 合计 ${fu.adj > 0 ? '+' : ''}${fu.adj}；主线突破不参与）</div>` + fu.items.map(x => adjItem(x.t, x.v)).join(''));
    if (r.fa2 != null) parts.push(`<div style="font-size:11px;color:var(--muted);margin:6px 0 2px">B2 单独：资金筹码调整 合计 ${fuB2.adj > 0 ? '+' : ''}${fuB2.adj}（B2 只保留筹码项）</div>` + (fuB2.items.length ? fuB2.items.map(x => adjItem(x.t, x.v)).join('') : `<div class="plan-note">无加减分</div>`));
    if (avGen || avB2) {
      parts.push(`<div style="font-size:11px;color:var(--muted);margin:6px 0 2px">活跃市值调整（市场环境）</div>`);
      if (avGen) parts.push(adjItem(avTxt(avGen), avGen));
      if (avB2 !== avGen) parts.push(adjItem('B2：' + (avB2 ? avTxt(avB2) : '多头趋势分不适用 B2'), avB2));
    }
    if (r.ho) {
      parts.push(`<div style="font-size:11px;color:var(--muted);margin:6px 0 2px">多头资金热点优先（活跃市值多头期间记录，B1/B2/B3/砖型图/单针下20；主线突破不参与）</div>` + adjItem(`多头资金热点：${(r.hb || []).join('、')}`, r.ho));
    }
    return parts.length ? parts.join('') : `<div class="plan-note" style="margin-top:6px">资金流、筹码与活跃市值未触发加减分</div>`;
  })();
  const adjNote = (() => {
    const b2fa = r.fa2 != null ? r.fa2 : (r.fa || 0), genfa = r.fa || 0; const bits = [];
    if (genfa || b2fa) bits.push(`资金筹码调整 ${genfa >= 0 ? '+' : ''}${genfa}${b2fa !== genfa ? '（B2 ' + (b2fa >= 0 ? '+' : '') + b2fa + '）' : ''}`);
    if (avGen || avB2) bits.push(`活跃市值调整 ${avGen >= 0 ? '+' : ''}${avGen}${avB2 !== avGen ? '（B2 ' + (avB2 >= 0 ? '+' : '') + avB2 + '）' : ''}`);
    if (r.ho) bits.push(`多头资金热点 +${r.ho}`);
    return bits.length ? '；' + bits.join('；') : '';
  })();
  const DIST_NAMES = { 1: '方式一：加速后放天量阴线', 2: '方式二：次高点巨量阴线', 3: '方式三：连续阶梯放量下跌', 4: '方式四：双头双放量阴线', 5: '方式五：顶部绿长红短', 6: '方式六：高位放量阴线' };
  const dd = Array.isArray(r.dd) ? r.dd : [];
  const lsn = LESSONS.filter(l => l.code === r.c);
  const lessonCard = lsn.length ? `<div class="card" style="margin:0 0 12px;border-color:rgba(245,158,11,.45)">
      <h3>📌 经验教训 <span style="font-size:11px;font-weight:400;color:var(--muted)">（记录过的交易教训）</span></h3>
      ${lsn.map(l => `<div style="font-size:11px;color:var(--muted);margin-bottom:3px">${esc(l.stock || '')}${l.code ? ' ' + esc(l.code) : ''}${l.date ? ' · ' + esc(l.date) : ''}</div><div style="font-size:13px;font-weight:600;margin-bottom:4px">${esc(l.title || '')}</div><div style="font-size:12px;color:var(--muted);line-height:1.65;white-space:pre-wrap">${esc(l.text || '')}</div>`).join('')}
    </div>` : '';
  const distCard = dd.length ? `<div class="card" style="margin:0 0 12px;border-color:rgba(239,68,68,.45)">
      <h3>主力出货信号 <span style="font-size:11px;font-weight:400;color:var(--muted)">（六种方式）</span></h3>
      ${r.dh ? `<div class="plan-warn" style="margin-bottom:6px">⛔ 命中 HIGH 级别出货信号：全部策略一票否决，0 分</div>` : ''}
      ${dd.map(([id, lv, date, detail]) => `<div class="reason-item neg">${lv === 'H' ? '⛔' : '⚠'} ${esc(DIST_NAMES[id] || ('方式' + id))} <span class="tag ${lv === 'H' ? 'r' : 'y'}" style="font-size:10px">${lv === 'H' ? '一票否决' : '−' + DIST.MEDIUM_PEN}</span><div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(detail || date || '')}</div></div>`).join('')}
      <div class="plan-note">依据 主力出货的五种方式.md：只看量、价、位置；出货信号解除条件为之后收盘价站上出货阴线最高点。命中分数已计入各策略（HIGH 全部 0 分，MEDIUM 每条 −${DIST.MEDIUM_PEN} 分）。</div>
    </div>` : '';
  const reasonRow = ([t, v]) => `<div class="reason-item ${v > 0 ? 'pos' : v < 0 ? 'neg' : 'neu'}">
          ${v > 0 ? '▲' : v < 0 ? '▼' : '—'} ${esc(t)}
          <span style="float:right;font-weight:700;color:${v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--muted)'}">${v > 0 ? '+' : ''}${v}</span>
        </div>`;
  const reasonsHtml = KEYS.map((k, i) => {
    const rs = det[k];
    // MACD 辅助加减分已并入 B1/B2/B3 分数，明细拼在这三张卡片末尾
    const mrs = (i <= 2 && rs && det.MACD) ? det.MACD : [];
    const mHead = mrs.length ? `<div style="font-size:11px;color:var(--muted);margin:6px 0 2px">MACD 辅助加减分（合计 ${r.m > 0 ? '+' : ''}${r.m}，已计入 ${k} 分数）</div>` : '';
    return `<div class="card" style="margin:0 0 12px">
      <h3>${k} 详情 (${r.s[i]}分)</h3>
      ${rs ? rs.map(reasonRow).join('') + mHead + mrs.map(reasonRow).join('') : `<div style="font-size:12px;color:var(--muted)">该股扫描时未保存加减分明细（通常因为当时各策略最高分不足 50 分）</div>`}
    </div>`;
  }).join('');
  $('sheet-body').innerHTML = `
    ${templateLabel ? `<div class="tpl-banner">🧩 模板回看：${esc(templateLabel)}${templateDate && !templateLabel.includes(templateDate) ? ' · 模板日 ' + esc(templateDate) : ''}（${afterDays ? `K线/量价/技术指标展示到模板日后 ${afterDays} 个交易日（橙色虚线为${esc(markLabel || '模板日')}）；` : 'K线/量价/技术指标截止该日；'}评分与资金筹码为最新扫描数据）</div>` : ''}
    ${lessonLabel ? `<div class="tpl-banner lesson-banner">📖 经验教训回看：${esc(lessonLabel)}（${afterDays ? `K线/量价/技术指标展示到教训日后 ${afterDays} 个交易日（橙色虚线为${esc(markLabel || '教训日')}）；` : 'K线/量价/技术指标截止该教训日；'}评分与资金筹码为最新扫描数据）</div>` : ''}
    <div style="display:flex;align-items:center;gap:16px;padding:8px 2px 16px">
      <div>
        <div style="font-size:28px;font-weight:700">¥${r.p.toFixed(2)}</div>
        <div style="font-size:16px;color:${r.g >= 0 ? 'var(--red)' : 'var(--green)'}">${r.g >= 0 ? '+' : ''}${r.g.toFixed(2)}%</div>
      </div>
      <div style="flex:1"></div>
      <div class="score-ring">
        <div class="ring-wrap" style="width:80px;height:80px">
          <svg width="80" height="80" viewBox="0 0 80 80">
            <circle cx="40" cy="40" r="34" fill="none" stroke="var(--border)" stroke-width="7"/>
            <circle id="ring-arc" cx="40" cy="40" r="34" fill="none" stroke="${scoreColor(best)}" stroke-width="7"
              stroke-dasharray="${Math.round(best * 2.136)} 213.6" stroke-linecap="round"/>
          </svg>
          <div id="ring-num" class="ring-num ${scoreClass(best)}" style="font-size:22px">${best}</div>
        </div>
        <div class="score-label">${bestName}</div>
      </div>
    </div>
    <div id="holder-detail">${holderDetailHtml(r)}</div>
    <div id="event-detail">${eventDetailHtml(r)}</div>
    <div id="disc-detail">${discDetailHtml(r)}</div>
    <div class="card" style="margin:0 0 12px;padding:12px 10px 10px">
      <div style="display:flex;align-items:baseline;gap:8px;padding:0 4px 4px">
        <h3 style="margin:0">K线走势</h3>
        <span style="font-size:10px;color:var(--muted);margin-left:auto;white-space:nowrap"><span style="color:#e6edf3">━白线</span> <span style="color:#f59e0b">━黄线</span> <span style="color:#ef4444">■涨</span> <span style="color:#22c55e">■跌</span></span>
      </div>
      <div id="kline-info" class="k-info">K线加载中…</div>
      <canvas id="kline-canvas" style="width:100%;height:300px;display:block;touch-action:pan-y"></canvas>
      <div id="kline-err" style="display:none;text-align:center;padding:8px 0"><button class="btn btn-ghost btn-sm" onclick="initKline('${r.c}', '${esc(focusDate || '')}', ${trimKline ? 'true' : 'false'}, ${afterDays}, '${esc(markLabel)}')">重新加载K线</button></div>
      <div id="kline-sub-bar" class="k-sub-bar"></div>
      <div id="kline-subs">${KLINE_SUBS.map(s => `<div class="k-sub" id="sub-${s.id}">
        <div class="k-sub-h"><b>${s.name}</b><span class="k-sub-v" id="sub-${s.id}-v">--</span><button class="k-sub-hide" onclick="toggleKSub('${s.id}',false)" title="隐藏此副图">隐藏</button></div>
        <canvas class="k-sub-cv" id="sub-${s.id}-cv" style="width:100%;height:${s.h}px;touch-action:pan-y"></canvas>
      </div>`).join('')}</div>
      <div id="kline-ctrl" class="k-ctrl"></div>
    </div>
    <div class="card" style="margin:0 0 12px">
      <h3>基本信息</h3>
      <div class="detail-row"><span class="detail-key">所属行业</span><span class="detail-val">${esc(industryOf(r.c) || '—')}</span></div>
      ${(r.hb && r.hb.length) ? `<div class="detail-row"><span class="detail-key">多头资金热点</span><span class="detail-val" style="color:var(--yellow)">🔥 ${r.hb.map(esc).join('、')} +${r.ho || 0} 分（B1/B2/B3/单针/砖型）</span></div>` : ''}
      <div class="detail-row"><span class="detail-key">周线位置</span><span class="detail-val">${WEEK_TXT[r.w] || '数据不足'}</span></div>
      <div class="detail-row"><span class="detail-key">白线&gt;黄线</span><span class="detail-val">${r.y ? '✅ 是' : '❌ 否'}</span></div>
      <div class="detail-row"><span class="detail-key">KDJ-J值</span><span class="detail-val">${r.j.toFixed(1)}</span></div>
      <div class="detail-row"><span class="detail-key">量/MA20</span><span class="detail-val">${r.v.toFixed(2)}x</span></div>
      <div class="detail-row"><span class="detail-key">MACD 调整 <span style="font-size:10px;color:var(--muted)">（作用于 B1/B2/B3）</span></span><span class="detail-val" style="color:${r.m > 0 ? 'var(--green)' : r.m < 0 ? 'var(--red)' : 'var(--muted)'}">${r.m != null ? (r.m > 0 ? '+' : '') + r.m + ' 分' : '-'}</span></div>
      <div class="detail-row"><span class="detail-key">主力出货信号 <span style="font-size:10px;color:var(--muted)">（六种方式）</span></span><span class="detail-val" style="color:${r.dh ? 'var(--red)' : r.dm ? 'var(--yellow)' : 'var(--muted)'};font-weight:${r.dh || r.dm ? 600 : 400}">${r.dh ? '⛔ 一票否决 0 分' : r.dm ? `⚠ ${r.dm} 条（−${r.dm * DIST.MEDIUM_PEN} 分）` : '未命中'}</span></div>
      <div class="detail-row"><span class="detail-key">今日成交额</span><span class="detail-val">${r.a != null ? r.a.toFixed(2) + ' 亿' : '-'}${r.zt ? ' <span class="tag r" style="font-size:10px">涨停封板</span>' : ''}</span></div>
      <div class="detail-row"><span class="detail-key">上市交易日</span><span class="detail-val">${r.l ? (r.l >= 400 ? '400 日以上' : r.l + ' 日') + (r.l < 240 ? ' <span class="tag y" style="font-size:10px">次新</span>' : '') : '-'}</span></div>
      ${r.t != null ? `<div class="detail-row"><span class="detail-key">今日换手率</span><span class="detail-val" style="color:${trisk.pen < 0 ? 'var(--red)' : ''}">${r.t.toFixed(2)}%</span></div>
      <div class="detail-row"><span class="detail-key">近${TURN.RECENT}日最高换手</span><span class="detail-val">${r.tx.toFixed(2)}%${r.tn ? `　<span class="tag r" style="font-size:10px">≥20% ${r.tn} 天</span>` : ''}</span></div>
      <div class="detail-row"><span class="detail-key">流通市值</span><span class="detail-val">${r.fv} 亿${r.fv >= TURN.BIGCAP ? ' <span class="tag y" style="font-size:10px">千亿盘子</span>' : ''}</span></div>` : ''}
      ${trisk.pen < 0 ? `<div class="plan-warn" style="margin-top:6px">⚠ 换手率风险：${trisk.notes.map(esc).join('；')}。换手率风险扣分（${trisk.pen} 分）已计入各策略分数</div>` : ''}
    </div>
    <div class="card" style="margin:0 0 12px">
      <h3>资金面与筹码 <span style="font-size:11px;font-weight:400;color:var(--muted)">（腾讯自选股 WeStock）</span></h3>
      ${r.mf != null ? `<div class="detail-row"><span class="detail-key">今日主力净流入</span><span class="detail-val" style="color:${r.mf > 0 ? 'var(--green)' : r.mf < 0 ? 'var(--red)' : ''}">${fmtYi(r.mf)}${r.a > 0 ? `　<span style="font-size:11px;color:var(--muted)">占成交额 ${(r.mf / r.a * 100).toFixed(1)}%</span>` : ''}</span></div>
      <div class="detail-row"><span class="detail-key">超大单净流入</span><span class="detail-val" style="color:${r.jf > 0 ? 'var(--green)' : r.jf < 0 ? 'var(--red)' : ''}">${r.jf != null ? fmtYi(r.jf) : '-'}</span></div>
      <div class="detail-row"><span class="detail-key">5日 / 10日 / 20日主力净流入</span><span class="detail-val" style="font-size:12px">${r.mf5 != null ? fmtYi(r.mf5) : '-'} / ${r.mf10 != null ? fmtYi(r.mf10) : '-'} / ${r.mf20 != null ? fmtYi(r.mf20) : '-'}</span></div>` : `<div style="font-size:12px;color:var(--muted)">暂无资金流数据（运行 node scripts/flow.mjs 可补齐）</div>`}
      ${r.pr != null ? `<div class="detail-row"><span class="detail-key">获利盘比例</span><span class="detail-val">${r.pr.toFixed(2)}%${r.ac != null ? `　<span style="font-size:11px;color:var(--muted)">平均成本 ¥${r.ac.toFixed(2)}（现价${r.p >= r.ac ? '高于' : '低于'}成本 ${Math.abs((r.p - r.ac) / r.ac * 100).toFixed(1)}%）</span>` : ''}</span></div>
      <div class="detail-row"><span class="detail-key">筹码集中度 90% / 70%</span><span class="detail-val">${r.c90 != null ? r.c90.toFixed(2) : '-'} / ${r.c70 != null ? r.c70.toFixed(2) : '-'}</span></div>` : `<div style="font-size:12px;color:var(--muted)">暂无筹码数据</div>`}
      ${fundAdjHtml}
    </div>
    ${distCard}
    ${lessonCard}
    <div id="plan-card"></div>
    <div id="mem-card"></div>
    <div class="card" style="margin:0 0 12px">
      <h3>各策略评分 <span style="font-size:11px;font-weight:400;color:var(--muted)">（B1/B2/B3 含 MACD 调整；主线突破为纯量价评分，不含 MACD/资金/AMV 加减分（AMV 仅做5日门控）${trisk.pen < 0 ? '；全部含换手率风险扣分 ' + trisk.pen : ''}${(r.dh || r.dm) ? '；主力出货' + (r.dh ? '一票否决 0 分' : ' −' + r.dm * DIST.MEDIUM_PEN) : ''}${adjNote}）</span></h3>
      ${KEYS.map((k, i) => `<div class="detail-row"><span class="detail-key">${k}</span>
          <span class="detail-val" style="color:${scoreColor(r.s[i])}">${r.s[i]}分 ${r.s[i] >= 70 ? '⭐' : r.s[i] >= 50 ? '👀' : '⚠️'}</span>
        </div>`).join('')}
    </div>
    ${reasonsHtml}`;
  $('detail-sheet').classList.add('open');
  const sbody = $('sheet-body'); if (sbody) sbody.scrollTop = 0;
  initKline(code, focusDate, trimKline, afterDays, markLabel);
}
function closeSheet() {
  $('detail-sheet').classList.remove('open');
  kState = null;
  detailNav = null;
  updateDetailNavButtons();
}

// ===== 自选 =====
function toggleWatch() {
  if (!currentDetail) return;
  const idx = watchlist.findIndex(w => w.code === currentDetail.c);
  if (idx >= 0) { watchlist.splice(idx, 1); showToast('已移出自选'); }
  else { watchlist.push({ code: currentDetail.c, name: currentDetail.n }); showToast('已加入自选'); }
  localStorage.setItem('watchlist2', JSON.stringify(watchlist));
  const inWatch = watchlist.some(w => w.code === currentDetail.c);
  $('watch-btn').textContent = inWatch ? '★ 已自选' : '☆ 自选';
  $('watch-btn').style.color = inWatch ? 'var(--yellow)' : '';
}
// ===== 模板页（经典模板 / 走好图形 / 踩坑走坏图形） =====
function setTplTab(t) { tplTab = t; renderTemplate(); }
function tplRowHtml(o) {
  const tagCls = (o.kind === 'neg' || o.kind === 'bneg') ? 'r' : o.kind === 'pos' ? 'y' : 'b';
  return `<div class="tpl-row" onclick="openTemplateStock('${o.kind}','${esc(o.id)}')">
    <div class="tpl-row-main">
      <div class="tpl-row-title"><span class="tag ${tagCls}">${esc(o.type || '模板')}</span>${esc(o.name || o.sname || o.code)}<span class="tpl-code">${esc(o.code)}</span></div>
      <div class="tpl-row-meta">${esc(o.sname || '')}${o.date ? ' · 模板日 ' + esc(o.date) : ''}${o.meta ? ' · ' + esc(o.meta) : ''}</div>
    </div>
    ${o.del
      ? `<button class="btn btn-ghost btn-sm tpl-del" onclick="event.stopPropagation();del${o.kind === 'neg' ? 'NegMemory' : 'PosTemplate'}('${esc(o.id)}')">删除</button>`
      : '<span class="tpl-arrow">›</span>'}
  </div>`;
}
function renderTemplate() {
  const box = $('template-content'), seg = $('tpl-seg'); if (!box) return;
  const bi = window.BUILTIN_TEMPLATES || [];
  const bneg = window.BUILTIN_NEG_MEMORY || [];
  const counts = { all: bi.length + posTemplates.length + bneg.length + negMemory.length, builtin: bi.length, pos: posTemplates.length, neg: bneg.length + negMemory.length };
  if (seg) seg.innerHTML = [['all', '全部'], ['builtin', '内置经典'], ['pos', '我的经典'], ['neg', '踩坑/走坏']].map(([k, t]) =>
    `<button class="btn btn-sm ${tplTab === k ? 'btn-primary' : 'btn-ghost'}" onclick="setTplTab('${k}')">${t} ${counts[k]}</button>`).join('');
  const badge = $('tpl-badge'); if (badge) { badge.style.display = ''; badge.textContent = `共 ${counts.all} 个`; }
  const rowBuiltin = bi.map(t => tplRowHtml({ kind: 'builtin', id: t.id, type: t.type, name: t.name, code: t.code, sname: t.sname, date: t.date, meta: t.meta }));
  const rowPos = posTemplates.map(t => tplRowHtml({ kind: 'pos', id: t.id, type: t.type || '经典', name: t.name, code: t.code, sname: t.sname, date: t.date, meta: '我的经典/走好图形', del: true }));
  const rowNeg = bneg.map(m => tplRowHtml({ kind: 'bneg', id: m.id, type: '踩坑', name: m.name, code: m.code, sname: m.sname, date: m.date, meta: m.meta || '内置踩坑图形 · 相似形态打分打低' }))
    .concat(negMemory.map(m => tplRowHtml({ kind: 'neg', id: m.id, type: '踩坑', name: m.sname, code: m.code, sname: m.sname, date: m.date, meta: '走坏图形 · 相似形态打分打低', del: true })));
  const sec = (icon, title, arr, empty) => `<div class="tpl-head">${icon} ${title} <span>${arr.length} 个 · 点击查看当时K线与量价</span></div>` +
    (arr.length ? arr.join('') : `<div class="tpl-empty">${empty}</div>`);
  let html = '';
  if (tplTab === 'all' || tplTab === 'builtin') html += sec('📌', '内置经典模板', rowBuiltin, '暂无内置模板');
  if (tplTab === 'all' || tplTab === 'pos') html += sec('⭐', '我的经典 / 走好图形', rowPos, '在个股详情页 K 线处点「⭐ 存为经典模板」保存，会出现在这里。');
  if (tplTab === 'all' || tplTab === 'neg') html += sec('📉', '踩坑 / 走坏图形', rowNeg, '在个股详情页 K 线处点「📉 记为踩坑」保存，会出现在这里。');
  box.innerHTML = html || `<div class="tpl-empty">暂无模板</div>`;
}
function tplNavItems() {
  const bi = (window.BUILTIN_TEMPLATES || []).map(t => ({ code: t.code, templateKind: 'builtin', templateId: t.id }));
  const pos = posTemplates.map(t => ({ code: t.code, templateKind: 'pos', templateId: t.id }));
  const bneg = (window.BUILTIN_NEG_MEMORY || []).map(m => ({ code: m.code, templateKind: 'bneg', templateId: m.id }));
  const neg = bneg.concat(negMemory.map(m => ({ code: m.code, templateKind: 'neg', templateId: m.id })));
  let arr = [];
  if (tplTab === 'all' || tplTab === 'builtin') arr = arr.concat(bi);
  if (tplTab === 'all' || tplTab === 'pos') arr = arr.concat(pos);
  if (tplTab === 'all' || tplTab === 'neg') arr = arr.concat(neg);
  return arr;
}
function openTemplateStock(kind, id, navIdx) {
  let t = null, label = '';
  if (kind === 'builtin') {
    t = (window.BUILTIN_TEMPLATES || []).find(x => x.id === id);
    if (t) label = `内置经典 · ${t.type || '模板'} · ${t.name}`;
  } else if (kind === 'pos') {
    t = posTemplates.find(x => x.id === id);
    if (t) label = `我的经典/走好 · ${t.type || '模板'} · ${t.name}`;
  } else if (kind === 'bneg') {
    t = (window.BUILTIN_NEG_MEMORY || []).find(x => x.id === id);
    if (t) label = `内置踩坑 · ${t.name || '踩坑'} · ${t.sname || ''} ${t.date || ''}`;
  } else {
    t = negMemory.find(x => x.id === id);
    if (t) label = `踩坑/走坏 · ${t.sname || ''} ${t.date || ''}`;
  }
  if (!t) return;
  // 模板页也支持顶部 ◀ ▶ 在相邻模板间切换（按当前页签的显示顺序）
  if (navIdx == null) {
    const items = tplNavItems();
    const idx = items.findIndex(it => it.templateKind === kind && it.templateId === id);
    detailNav = (idx >= 0 && items.length > 1) ? { items, idx } : null;
    navIdx = idx >= 0 ? idx : null;
  } else if (detailNav && navIdx >= 0 && navIdx < detailNav.items.length) {
    detailNav.idx = navIdx;
  }
  const code = t.code, name = t.sname || t.name || code, date = t.date || '';
  const r = DATA && DATA.stocks.find(x => x.c === code);
  if (r) {
    openDetail(code, { focusDate: date || null, trimKline: !!date, templateLabel: label, templateDate: date, afterDays: date ? SHOW_AFTER_DAYS : 0, markLabel: date ? '模板日' : '', keepNav: true, navIdx: navIdx != null ? navIdx : undefined });
    return;
  }
  openHistoryStock(code, name, date, label, navIdx, date ? SHOW_AFTER_DAYS : 0, date ? '模板日' : '');
}
function openHistoryStock(code, name, date, label, navIdx, afterDays, markLabel) {
  if (detailNav && navIdx != null && navIdx >= 0 && navIdx < detailNav.items.length) detailNav.idx = navIdx;
  const afterN = Math.max(0, +afterDays || 0), ml = markLabel || '';
  const isLesson = ml === '教训日';
  currentDetail = null;
  const navPos = detailNav ? `<span class="sheet-pos">${detailNav.idx + 1}/${detailNav.items.length}</span>` : '';
  $('sheet-title').innerHTML = `${esc(name || code)} ${code}${navPos ? ' ' + navPos : ''}`;
  updateDetailNavButtons();
  const wb = $('watch-btn'); if (wb) wb.style.display = 'none';
  $('sheet-body').innerHTML = `<div class="tpl-banner${isLesson ? ' lesson-banner' : ''}">${isLesson ? '📖 经验教训回看' : '🧩 模板回看'}：${esc(label || '模板')}${date ? ` · ${isLesson ? '教训日' : '模板日'} ` + esc(date) : ''}${afterN ? ` · 展示到${esc(ml || (isLesson ? '教训日' : '模板日'))}后 ${afterN} 个交易日（橙色虚线为${esc(ml || (isLesson ? '教训日' : '模板日'))}）` : ''}（该股不在最新扫描结果中，仅显示历史K线量价/技术指标）</div>
    <div class="card" style="margin:0 0 12px;padding:12px 10px 10px">
      <div style="display:flex;align-items:baseline;gap:8px;padding:0 4px 4px">
        <h3 style="margin:0">K线走势</h3>
        <span style="font-size:10px;color:var(--muted);margin-left:auto;white-space:nowrap"><span style="color:#e6edf3">━白线</span> <span style="color:#f59e0b">━黄线</span> <span style="color:#ef4444">■涨</span> <span style="color:#22c55e">■跌</span></span>
      </div>
      <div id="kline-info" class="k-info">K线加载中…</div>
      <canvas id="kline-canvas" style="width:100%;height:300px;display:block;touch-action:pan-y"></canvas>
      <div id="kline-err" style="display:none;text-align:center;padding:8px 0"><button class="btn btn-ghost btn-sm" onclick="initKline('${esc(code)}', '${esc(date || '')}', ${date ? 'true' : 'false'}, ${afterN}, '${esc(ml)}')">重新加载K线</button></div>
      <div id="kline-sub-bar" class="k-sub-bar"></div>
      <div id="kline-subs">${KLINE_SUBS.map(s => `<div class="k-sub" id="sub-${s.id}">
        <div class="k-sub-h"><b>${s.name}</b><span class="k-sub-v" id="sub-${s.id}-v">--</span><button class="k-sub-hide" onclick="toggleKSub('${s.id}',false)" title="隐藏此副图">隐藏</button></div>
        <canvas class="k-sub-cv" id="sub-${s.id}-cv" style="width:100%;height:${s.h}px;touch-action:pan-y"></canvas>
      </div>`).join('')}</div>
      <div id="kline-ctrl" class="k-ctrl"></div>
    </div>`;
  const sb = $('sheet-body'); if (sb) sb.scrollTop = 0;
  $('detail-sheet').classList.add('open');
  initKline(code, date || null, !!date, afterN, ml);
}
function renderWatch() {
  const el = $('watch-list');
  if (!watchlist.length) { el.innerHTML = `<div class="empty">还没有自选股<br>在个股详情页点「☆ 自选」添加</div>`; return; }
  el.innerHTML = watchlist.map(w => {
    const r = DATA && DATA.stocks.find(x => x.c === w.code);
    if (!r) return `<div class="result-item"><div class="ri-info"><div class="ri-name">${esc(w.name)} <span style="color:var(--muted);font-size:13px">${w.code}</span></div>
      <div class="ri-meta">不在最新扫描结果中（可能停牌）</div></div>
      <button class="btn btn-ghost btn-sm" onclick="removeWatch('${w.code}')">删除</button></div>`;
    const sc = effScore(r, Math.max(...r.s));
    return itemHtml(r, sc, bestLabel(r)) + '';
  }).join('');
}
function removeWatch(code) { watchlist = watchlist.filter(w => w.code !== code); localStorage.setItem('watchlist2', JSON.stringify(watchlist)); renderWatch(); }

// ===== 持仓提醒（持仓只保存在本机浏览器；连接本机服务时自动从投资账本同步，不写入 GitHub 静态文件） =====
const HOLD_KEY = 'holdings_v1';
let HOLDINGS = [];
try { HOLDINGS = JSON.parse(localStorage.getItem(HOLD_KEY) || '[]'); if (!Array.isArray(HOLDINGS)) HOLDINGS = []; } catch { HOLDINGS = []; }
let holdServer = null;
let holdSyncBusy = false;
let holdSyncTried = false;
let holdApiAvailable = null;   // null 未检测 / true / false
let holdRenderSeq = 0;
const holdDetectCache = new Map();
const HOLD_STRATS = ['B1', 'B2', 'B3', '砖型图', '单针下20', '主线突破', '其他'];
// 卖出时间口径：deadlineAfter = 买入日之后第 N 个交易日（买入当天算持有第 1 天，T+1 卖出）
const HOLD_PLANS = {
  B1: { label: '2~3个交易日', deadlineAfter: 2, timeText: '第2天观察，第3天尾盘不涨就卖', stopText: '买入K线最低价（若高于成本则−5%）', rr: 3 },
  B2: { label: '2个交易日', deadlineAfter: 1, timeText: '第2天尾盘不涨就卖；最迟第3天清仓', stopText: '近10日结构低点（N型低点）', rr: 2 },
  B3: { label: '次日不涨就卖（T+1）', deadlineAfter: 1, timeText: '买入后第1个可卖日（次日）尾盘不涨就卖', stopText: '买入K线最低价（若高于成本则−5%）', rr: 2 },
  砖型图: { label: '4~6个交易日', deadlineAfter: 5, timeText: '2日不涨就走；脱离成本5%以上止盈，最多6天', stopText: '买入K线最低价', rr: 1.5 },
  单针下20: { label: '1~3个交易日', deadlineAfter: 2, timeText: '1~3天超短线，不涨就走', stopText: '买入K线最低价', rr: 1.5 },
  主线突破: { label: '趋势持有（最长120个交易日）', deadlineAfter: null, timeText: '收盘连续3日跌破MA20 → 次日开盘卖；−6%硬止损', stopText: '买入价下方6%', rr: 3 },
  其他: { label: '2~3个交易日（通用）', deadlineAfter: 2, timeText: '第3天尾盘不涨就卖；严格止损', stopText: '成本价下方5%', rr: 2 },
};
function holdPlanRR(code, strat) {
  if (!(strat === 'B1' || strat === 'B2' || strat === 'B3')) return null;
  const r = DATA && DATA.stocks && DATA.stocks.find(x => x.c === code);
  const i = KEYS.indexOf(strat);
  return (typeof planRR === 'function') ? planRR(strat, r && i >= 0 ? r.s[i] : null) : null;
}
function saveHoldings() { try { localStorage.setItem(HOLD_KEY, JSON.stringify(HOLDINGS)); } catch { /* ignore */ } }
function holdById(id) { return HOLDINGS.find(h => h.id === id); }
function isEtfHolding(code, name) { return /^(5|1[5-9])/.test(code) || /ETF|LOF|转债|逆回购/i.test(name || ''); }
function todayBj() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }
function inferBuyDate(holdDays) {
  const ds = (DATA && DATA.dates) || [];
  const last = DATA && DATA.date;
  const n = Math.max(0, (holdDays || 1) - 1);
  if (ds.length && last) { const li = ds.indexOf(last); if (li - n >= 0) return ds[li - n]; }
  let d = new Date((last || todayBj()) + 'T00:00:00Z'); let left = n;
  while (left > 0) { d = new Date(d.getTime() - 864e5); const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6) left--; }
  return d.toISOString().slice(0, 10);
}
function addTradingDays(dateStr, n) {
  const ds = (DATA && DATA.dates) || [];
  const idx = ds.indexOf(dateStr);
  if (idx >= 0 && idx + n < ds.length) return ds[idx + n];
  let d = new Date((idx >= 0 ? ds[ds.length - 1] : dateStr) + 'T00:00:00Z');
  let left = idx >= 0 ? n - (ds.length - 1 - idx) : n;
  while (left > 0) { d = new Date(d.getTime() + 864e5); const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6) left--; }
  return d.toISOString().slice(0, 10);
}
function holdTradingDays(h) {
  const ds = (DATA && DATA.dates) || [], last = DATA && DATA.date;
  if (h.buyDate && last) {
    const i = ds.indexOf(h.buyDate), j = ds.indexOf(last);
    if (i >= 0 && j >= i) return j - i + 1;
  }
  return h.syncedHoldDays || 1;
}
function findBuyIdx(bars, buyDate) {
  if (!bars || !bars.length) return -1;
  let idx = -1;
  for (let i = 0; i < bars.length; i++) { if (bars[i].date <= buyDate) idx = i; else break; }
  return idx;
}
function mergeServerHoldings(j, manual) {
  holdServer = j;
  const prevByCode = new Map(HOLDINGS.map(h => [h.code, h]));
  const keep = HOLDINGS.filter(h => h.source === 'manual');
  const synced = (j.holdings || []).map(x => {
    const prev = prevByCode.get(x.code);
    const etf = isEtfHolding(x.code, x.name);
    return {
      id: prev ? prev.id : ('s' + x.code), code: x.code, name: x.name, qty: x.qty, cost: x.cost,
      buyDate: prev && prev.buyDate ? prev.buyDate : inferBuyDate(x.holdDays),
      strategy: prev && prev.strategy ? prev.strategy : 'auto',
      market: etf ? 'etf' : 'stock', source: 'tzzb', syncedHoldDays: x.holdDays, syncedPrice: x.price,
    };
  });
  HOLDINGS = [...keep, ...synced];
  saveHoldings();
  if (manual) showToast('已同步投资账本 ' + synced.length + ' 只持仓');
  renderHoldings();
}
function maybeAutoSyncHoldings() {
  if (holdSyncTried || !DATA) return;
  holdSyncTried = true;
  if (scanState.available === false) { holdApiAvailable = false; renderHoldings(); return; }
  fetch('api/holdings', { headers: { 'X-Requested-With': 'cc-stock' }, cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error('noapi'); return r.json(); })
    .then(j => { if (j && j.ok) { holdApiAvailable = true; mergeServerHoldings(j, false); } else { holdApiAvailable = false; renderHoldings(); } })
    .catch(() => { holdApiAvailable = false; renderHoldings(); });
}
function syncHoldingsClick() {
  if (holdSyncBusy) return;
  holdSyncBusy = true; showToast('正在从投资账本同步持仓…');
  fetch('api/holdings', { headers: { 'X-Requested-With': 'cc-stock' }, cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error(r.status === 404 ? '请先在电脑运行 node scripts/serve.mjs 或 start-public.cmd，再用本机/局域网地址打开' : 'HTTP ' + r.status); return r.json(); })
    .then(j => { if (!j.ok) throw new Error(j.error || '同步失败'); holdApiAvailable = true; mergeServerHoldings(j, true); })
    .catch(e => showToast('同步失败：' + e.message))
    .finally(() => { holdSyncBusy = false; renderHoldings(); });
}
async function detectHoldStrategy(h, bars) {
  const key = h.code + '|' + h.buyDate + '|' + ((DATA && DATA.date) || '');
  if (holdDetectCache.has(key)) return holdDetectCache.get(key);
  let res = '其他';
  try {
    const idx = findBuyIdx(bars, h.buyDate);
    if (idx >= 59) {
      const dk = bars.slice(0, idx + 1);
      const s = scoreStock(dk, toWeeklyBars(dk), { fv: null });
      if (s) {
        if (s.scores['主线突破'] >= 80) res = '主线突破';
        else {
          let best = null;
          for (const k of ['B1', 'B2', 'B3', '砖型图', '单针下20']) if (best == null || s.scores[k] > s.scores[best]) best = k;
          if (best && s.scores[best] >= 60) res = best;
        }
      }
    }
  } catch { /* ignore */ }
  holdDetectCache.set(key, res);
  return res;
}
async function computeHoldingAdvice(h) {
  const meta = DATA && DATA.stocks.find(r => r.c === h.code);
  const name = h.name || (meta && meta.n) || h.code;
  const isEtf = h.market === 'etf' || isEtfHolding(h.code, name);
  const price = meta && meta.p > 0 ? meta.p : (h.syncedPrice || h.cost || 0);
  const cost = +h.cost || 0;
  const holdDays = holdTradingDays(h);
  const pnlPct = cost > 0 && price > 0 ? (price / cost - 1) * 100 : 0;
  const pnlAmount = h.qty ? (price - cost) * h.qty : null;
  let bars = null, barsErr = false;
  if (!isEtf) { try { bars = await fetchKline(h.code); } catch { barsErr = true; } }
  const detected = isEtf ? '其他' : await detectHoldStrategy(h, bars || []);
  const strat = isEtf ? 'ETF' : (h.strategy && h.strategy !== 'auto' && HOLD_PLANS[h.strategy] ? h.strategy : detected);
  const plan = HOLD_PLANS[strat] || HOLD_PLANS['其他'];
  const base = { id: h.id, code: h.code, name, industry: isEtf ? 'ETF/现金管理' : industryOf(h.code), price, cost, qty: h.qty, pnlPct, pnlAmount, holdDays, buyDate: h.buyDate, isEtf, strat, detected, plan, barsErr, top: null, alerts: [], stop: null, target: null, deadlineDate: null };
  if (isEtf) return base;

  const buyIdx = bars ? findBuyIdx(bars, h.buyDate) : -1;
  const buyBar = buyIdx >= 0 ? bars[buyIdx] : null;
  const dynRr = holdPlanRR(h.code, strat);
  let stop = null, target = null;
  if (strat === '主线突破') { stop = cost * 0.94; target = cost + 3 * (cost - stop); }
  else if (strat === 'B2') {
    const lows = buyIdx >= 0 ? bars.slice(Math.max(0, buyIdx - 9), buyIdx + 1).map(b => b.low) : [];
    let s = lows.length ? Math.min(...lows) : null; if (s == null || !(s < cost)) s = cost * 0.95;
    stop = s; target = cost + (dynRr || 2) * (cost - stop);
  } else {
    const low = buyBar && buyBar.low < cost ? buyBar.low : null;
    if (strat === 'B3') { stop = low != null ? low : cost * 0.95; target = cost + (dynRr || 2) * (cost - stop); }
    else if (strat === 'B1') { stop = low != null ? low : cost * 0.95; target = cost + (dynRr || 3) * (cost - stop); }
    else if (strat === '砖型图') { stop = low != null ? low : cost * 0.97; target = Math.max(cost * 1.05, cost + 1.5 * (cost - stop)); }
    else if (strat === '单针下20') { stop = low != null ? low : cost * 0.97; target = cost + 1.5 * (cost - stop); }
    else { stop = cost * 0.95; target = cost + 2 * (cost - stop); }
  }
  base.stop = stop; base.target = target; base.rr = dynRr || plan.rr;
  const stopPct = cost > 0 ? (stop / cost - 1) * 100 : 0, targetPct = cost > 0 ? (target / cost - 1) * 100 : 0;
  base.stopPct = stopPct; base.targetPct = targetPct;

  const alerts = [];
  const notUp = price <= cost;
  // 1) 止损 / 止盈
  if (price <= stop * 1.001) alerts.push({ level: 'red', text: `⛔ 已跌破止损价 ¥${stop.toFixed(2)}（${pnlPct.toFixed(1)}%），按纪律应止损离场` });
  else if (price <= stop * 1.02) alerts.push({ level: 'yellow', text: `⚠ 接近止损价 ¥${stop.toFixed(2)}（距止损仅 ${(price / stop * 100 - 100).toFixed(1)}%）` });
  if (price >= target * 0.999) alerts.push({ level: 'green', text: `🎯 已达目标价 ¥${target.toFixed(2)}（+${targetPct.toFixed(1)}%），可分批止盈/按移动止盈持有` });
  else if (price >= target * 0.98) alerts.push({ level: 'yellow', text: `接近目标价 ¥${target.toFixed(2)}（还差 ${(target / price * 100 - 100).toFixed(1)}%）` });
  // 2) 卖出时间（不涨就卖）
  const deadlineDate = plan.deadlineAfter != null ? addTradingDays(h.buyDate, plan.deadlineAfter) : null;
  base.deadlineDate = deadlineDate;
  const afterBuy = Math.max(0, holdDays - 1);
  if (plan.deadlineAfter != null) {
    if (afterBuy >= plan.deadlineAfter) {
      if (notUp) alerts.push({ level: 'red', text: `⏰ 已到卖出时限（${deadlineDate}，买入后第${plan.deadlineAfter}个交易日），现价未高于成本 ¥${cost.toFixed(2)} → 建议尾盘卖出` });
      else alerts.push({ level: 'green', text: `✅ 已到计划期限（${deadlineDate}）但仍有盈利 +${pnlPct.toFixed(1)}%，可按止损/目标继续管理` });
    } else if (strat === 'B1' && afterBuy >= 1 && notUp) {
      alerts.push({ level: 'yellow', text: `⏳ 已持 ${holdDays} 天仍未涨，${deadlineDate} 尾盘（第${plan.deadlineAfter + 1}个交易日）不涨就卖` });
    } else if (strat === '砖型图' && afterBuy >= 2 && notUp) {
      alerts.push({ level: 'yellow', text: `⏳ 已持 ${holdDays} 天仍未涨（规则：2日不涨就走），${deadlineDate} 前不涨建议卖出` });
    } else if (notUp) {
      alerts.push({ level: 'blue', text: `⏳ 已持 ${holdDays} 天，未涨；最迟 ${deadlineDate} 尾盘不涨就卖` });
    }
  }
  // 3) 主线突破趋势退出
  if (strat === '主线突破' && bars && bars.length >= 22) {
    const cls = bars.map(b => b.close), m20 = sma(cls, 20), li = cls.length - 1;
    if (li >= 2 && m20[li] != null && m20[li - 1] != null && m20[li - 2] != null && cls[li] < m20[li] && cls[li - 1] < m20[li - 1] && cls[li - 2] < m20[li - 2]) {
      alerts.push({ level: 'red', text: `⏰ 收盘连续3日跌破MA20（${m20[li].toFixed(2)}）→ 次日开盘卖出` });
    }
    if (afterBuy >= 120) alerts.push({ level: 'red', text: '⏰ 已超过120个交易日最长持有期，按规则离场' });
  }
  base.alerts = alerts;
  base.top = alerts.find(a => a.level === 'red') || alerts.find(a => a.level === 'yellow') || alerts.find(a => a.level === 'green') || alerts.find(a => a.level === 'blue') || null;
  return base;
}
function holdAddFormHtml() {
  const today = (DATA && DATA.date) || todayBj();
  const opts = '<option value="auto">自动识别策略</option>' + HOLD_STRATS.map(k => `<option value="${k}">${k}</option>`).join('');
  return `<details class="card h-form" style="margin:0 12px 10px">
    <summary style="font-size:13px;color:var(--blue);cursor:pointer">➕ 添加持仓 / 批量导入</summary>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
      <input id="h-code" placeholder="代码 如 600120" inputmode="numeric" maxlength="6" style="width:118px">
      <input id="h-cost" placeholder="成本价" inputmode="decimal" style="width:78px">
      <input id="h-qty" placeholder="数量(可选)" inputmode="numeric" style="width:92px">
      <input id="h-date" type="date" value="${today}" style="width:138px">
      <select id="h-strat" style="width:118px">${opts}</select>
    </div>
    <button class="btn btn-primary btn-sm" style="margin-top:8px" onclick="addHolding()">添加持仓</button>
    <div class="plan-note">持仓数据只保存在你本机浏览器（localStorage），不会上传到 GitHub Pages。策略选“自动识别”时按买入日 K 线重算当时哪个策略分最高（≥60 分认定，主线突破需≥80）；识别不出按“其他”通用 2~3 天规则。</div>
    <div style="margin-top:8px"><textarea id="h-batch" rows="3" style="width:100%" placeholder="批量导入，每行：代码,成本,数量,买入日期[,策略]
例如：600120,4.40,2200,2026-12-18"></textarea>
    <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="importHoldings()">批量导入</button></div>
  </details>`;
}
function holdCardHtml(a, h) {
  const pnlCol = a.pnlPct >= 0 ? 'var(--red)' : 'var(--green)';
  const pnlTxt = `${a.pnlPct >= 0 ? '+' : ''}${a.pnlPct.toFixed(2)}%`;
  const ind = a.industry ? `<span class="ind-tag">${esc(a.industry)}</span>` : '';
  const pnlAmtTxt = a.pnlAmount != null ? ` · 浮盈 ¥${a.pnlAmount.toFixed(0)}` : '';
  if (a.isEtf) {
    return `<div class="card" style="margin:0 12px 10px">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <b>${esc(a.name)}</b> <span style="color:var(--muted);font-size:12px">${a.code}</span>${ind}
        <span class="tag" style="margin-left:auto;color:${pnlCol};border-color:${pnlCol}">${pnlTxt}</span>
      </div>
      <div class="ri-meta">${a.price ? '现价 ¥' + a.price.toFixed(3) : ''} · 成本 ¥${a.cost.toFixed(3)} · 持有 ${a.holdDays} 天${a.qty ? ' · ' + a.qty + ' 份' : ''}${pnlAmtTxt}</div>
      <div class="plan-note">ETF/现金管理类持仓不套用个股时间止损提醒；个股式提醒只对股票生效。</div>
      <div style="display:flex;gap:6px;margin-top:8px;align-items:center"><span style="flex:1"></span><button class="btn btn-ghost btn-sm" style="color:var(--red);border-color:var(--red)" onclick="delHolding('${esc(a.id)}')">删除</button></div>
    </div>`;
  }
  const tagCls = !a.top ? 'g' : a.top.level === 'red' ? 'r' : a.top.level === 'yellow' ? 'y' : a.top.level === 'green' ? 'g' : 'b';
  const tagTxt = !a.top ? '持有观察' : a.top.level === 'red' ? '⛔ 需处理' : a.top.level === 'yellow' ? '⚠ 重点观察' : a.top.level === 'green' ? '🎯 止盈/到期' : '⏳ 持有中';
  const border = a.top ? (a.top.level === 'red' ? 'rgba(239,68,68,.55)' : a.top.level === 'yellow' ? 'rgba(245,158,11,.5)' : a.top.level === 'green' ? 'rgba(34,197,94,.5)' : 'rgba(79,156,249,.45)') : 'var(--border)';
  const alertsHtml = a.alerts.map(x => `<div class="h-alert ${x.level}">${esc(x.text)}</div>`).join('') +
    eventRisks(a.code).map(x => `<div class="h-alert ${x.cls === 'r' ? 'red' : 'yellow'}">⚠ ${esc(x.title)}</div>`).join('');
  const cur = h && h.strategy ? h.strategy : 'auto';
  const opts = `<option value="auto"${cur === 'auto' ? ' selected' : ''}>自动识别（${esc(a.detected === '其他' ? '未匹配→其他' : a.detected)}）</option>` +
    HOLD_STRATS.map(k => `<option value="${k}"${cur === k ? ' selected' : ''}>${k}</option>`).join('');
  const planWhere = a.deadlineDate ? ` · 最迟 ${a.deadlineDate} 尾盘` : '';
  return `<div class="card" style="margin:0 12px 10px;border-color:${border}">
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
      <b>${esc(a.name)}</b> <span style="color:var(--muted);font-size:12px">${a.code}</span>${ind}
      <span class="tag ${tagCls}" style="margin-left:auto">${tagTxt}</span>
    </div>
    <div class="ri-meta">${a.price ? '现价 ¥' + a.price.toFixed(2) : ''} · 成本 ¥${a.cost.toFixed(3)} · 买入 ${esc(a.buyDate)} · 已持 ${a.holdDays} 个交易日（含买入日）${a.qty ? ' · ' + a.qty + ' 股' : ''}${pnlAmtTxt}
      <span style="float:right;font-weight:700;color:${pnlCol}">${pnlTxt}</span></div>
    <div class="detail-row" style="margin-top:8px"><span class="detail-key">策略</span><span class="detail-val">${esc(a.strat)}${h && h.strategy === 'auto' ? ' <span style="font-size:10px;color:var(--muted)">自动识别</span>' : ' <span style="font-size:10px;color:var(--muted)">手动指定</span>'}</span></div>
    <div class="detail-row"><span class="detail-key">止损价（${esc(a.plan.stopText)}）</span><span class="detail-val plan-bad">¥${a.stop.toFixed(2)}（${a.stopPct.toFixed(1)}%）</span></div>
    <div class="detail-row"><span class="detail-key">目标价（${a.rr || a.plan.rr}R 参考${a.strat === 'B1' || a.strat === 'B2' || a.strat === 'B3' ? ' · 评分挂钩' : ''}）</span><span class="detail-val plan-ok">¥${a.target.toFixed(2)}（+${a.targetPct.toFixed(1)}%）</span></div>
    <div class="detail-row"><span class="detail-key">卖出时间</span><span class="detail-val" style="font-weight:500;font-size:12px">${esc(a.plan.label)}${planWhere}</span></div>
    <div class="detail-row"><span class="detail-key">退出规则</span><span class="detail-val" style="font-weight:400;font-size:12px">${esc(a.plan.timeText)}</span></div>
    ${a.barsErr ? `<div class="h-alert yellow">K线加载失败，止损按通用规则估算；策略请手动指定</div>` : ''}
    ${alertsHtml}
    <div style="display:flex;gap:6px;margin-top:8px;align-items:center;flex-wrap:wrap">
      <span style="font-size:11px;color:var(--muted)">策略</span>
      <select onchange="setHoldingStrategy('${esc(a.id)}',this.value)" style="background:var(--bg3);border:1px solid var(--border);color:var(--text);border-radius:8px;padding:4px 6px;font-size:12px">${opts}</select>
      <span style="flex:1"></span>
      <button class="btn btn-ghost btn-sm" style="color:var(--red);border-color:var(--red)" onclick="delHolding('${esc(a.id)}')">删除</button>
    </div>
  </div>`;
}
async function renderHoldings() {
  const el = $('holdings-content'); if (!el) return;
  const seq = ++holdRenderSeq;
  const badge = $('hold-sync');
  if (badge) badge.textContent = holdServer && holdServer.syncTime ? '账本同步 ' + String(holdServer.syncTime).slice(5, 16) : (holdApiAvailable === false ? '本机浏览器' : '本机');
  if (!DATA) { el.innerHTML = `<div class="loader"><div class="spinner"></div><div style="color:var(--muted);font-size:13px">正在加载数据…</div></div>`; return; }
  const toolbar = `<div class="card" style="margin:12px 12px 10px">
    <h3>💼 持仓卖出提醒 <span style="font-size:11px;font-weight:400;color:var(--muted);text-transform:none">数据日期 ${esc(DATA.date || '')}</span></h3>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <button class="btn btn-primary btn-sm" onclick="syncHoldingsClick()">🔄 从投资账本同步</button>
      <button class="btn btn-ghost btn-sm" onclick="renderHoldings()">刷新提醒</button>
    </div>
    <div class="plan-note" style="margin-top:8px">${holdApiAvailable === false
      ? '当前是静态网页：无法直连投资账本。持仓只保存在本机浏览器，可手动添加/批量导入；在电脑上运行 node scripts/serve.mjs 或 start-public.cmd 打开时，可一键从投资账本同步。'
      : '连接本机服务时会自动从投资账本读取持仓（需在 Claude 中已连接 TZZB）；持仓只显示在本机浏览器，不写入 GitHub。'}</div>
  </div>`;
  if (!HOLDINGS.length) {
    el.innerHTML = toolbar + holdAddFormHtml() + `<div class="empty">还没有持仓<br>点击「从投资账本同步」或展开上方添加/批量导入</div>`;
    return;
  }
  const advs = await Promise.all(HOLDINGS.map(h => computeHoldingAdvice(h)));
  if (seq !== holdRenderSeq) return;
  const rank = a => !a.top ? 0 : a.top.level === 'red' ? 4 : a.top.level === 'yellow' ? 3 : a.top.level === 'green' ? 2 : 1;
  advs.sort((a, b) => (a.isEtf ? 1 : 0) - (b.isEtf ? 1 : 0) || rank(b) - rank(a));
  const stocks = advs.filter(a => !a.isEtf);
  const redN = stocks.filter(a => a.alerts.some(x => x.level === 'red')).length;
  const warnN = stocks.filter(a => !a.alerts.some(x => x.level === 'red') && a.alerts.some(x => x.level === 'yellow' || x.level === 'blue')).length;
  const greenN = stocks.filter(a => !a.alerts.some(x => ['red', 'yellow', 'blue'].includes(x.level)) && a.alerts.some(x => x.level === 'green')).length;
  const stockMv = stocks.reduce((s, a) => s + (a.qty && a.price ? a.qty * a.price : 0), 0);
  const stockPnl = stocks.reduce((s, a) => s + (a.pnlAmount != null ? a.pnlAmount : 0), 0);
  const summary = `<div class="card" style="margin:0 12px 10px;padding:12px 14px">
    <div class="rv-stat" style="margin:0">
      <span style="color:${stocks.length ? (redN ? 'var(--red)' : 'var(--muted)') : 'var(--muted)'};border-color:${redN ? 'var(--red)' : 'var(--border)'}">需处理 ${redN}</span>
      <span style="color:var(--yellow)">观察/到期 ${warnN}</span>
      <span style="color:var(--green)">止盈/到期盈利 ${greenN}</span>
      <span>股票市值 ${stockMv ? '¥' + stockMv.toLocaleString(undefined, { maximumFractionDigits: 0 }) : '—'}</span>
      <span style="color:${stockPnl >= 0 ? 'var(--red)' : 'var(--green)'}">股票浮盈 ${stockPnl >= 0 ? '+' : ''}¥${stockPnl.toFixed(0)}</span>
    </div>
    ${holdServer ? `<div class="plan-note" style="margin-top:6px">${holdServer.accountName || '股票账户'} · 账本同步时间 ${esc(holdServer.syncTime || '—')} · 总资产 ¥${(+holdServer.totalAsset || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}</div>` : ''}
  </div>`;
  el.innerHTML = toolbar + summary + holdAddFormHtml() + advs.map(a => holdCardHtml(a, holdById(a.id))).join('');
}
function setHoldingStrategy(id, val) {
  const h = holdById(id); if (!h) return;
  h.strategy = val || 'auto'; saveHoldings();
  showToast(val === 'auto' ? '已改为自动识别策略' : '已改为 ' + val);
  renderHoldings();
}
function delHolding(id) {
  HOLDINGS = HOLDINGS.filter(h => h.id !== id); saveHoldings(); showToast('已删除持仓'); renderHoldings();
}
function addHolding() {
  const code = ($('h-code').value || '').trim();
  if (!/^\d{6}$/.test(code)) { showToast('请输入 6 位股票代码'); return; }
  const cost = parseFloat($('h-cost').value);
  if (!(cost > 0)) { showToast('请输入正确的成本价'); return; }
  const qty = parseFloat($('h-qty').value) || null;
  const buyDate = ($('h-date').value || '').trim() || (DATA && DATA.date) || todayBj();
  const strat = $('h-strat').value || 'auto';
  if (HOLDINGS.some(h => h.code === code)) { showToast('该股票已在持仓中，可在卡片里改策略或先删除'); return; }
  const meta = DATA && DATA.stocks.find(r => r.c === code);
  const srv = holdServer && (holdServer.holdings || []).find(x => x.code === code);
  const name = (meta && meta.n) || (srv && srv.name) || code;
  HOLDINGS.push({ id: 'm' + Date.now().toString(36) + code.slice(-2), code, name, qty, cost, buyDate, strategy: strat, market: isEtfHolding(code, name) ? 'etf' : 'stock', source: 'manual' });
  saveHoldings(); showToast('已添加持仓：' + name); renderHoldings();
}
function importHoldings() {
  const txt = ($('h-batch').value || '').trim(); if (!txt) { showToast('请粘贴要导入的行'); return; }
  let ok = 0, bad = 0;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    const p = line.split(/[,，\t]+/).map(x => x.trim());
    const code = p[0]; const cost = parseFloat(p[1]); const qty = parseFloat(p[2]) || null; const buyDate = p[3] || (DATA && DATA.date); let strat = p[4] || 'auto';
    if (!HOLD_STRATS.includes(strat)) strat = 'auto';
    if (!/^\d{6}$/.test(code) || !(cost > 0)) { bad++; continue; }
    HOLDINGS = HOLDINGS.filter(h => h.code !== code);
    const meta = DATA && DATA.stocks.find(r => r.c === code);
    const srv = holdServer && (holdServer.holdings || []).find(x => x.code === code);
    const name = (meta && meta.n) || (srv && srv.name) || code;
    HOLDINGS.push({ id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), code, name, qty, cost, buyDate, strategy: strat, market: isEtfHolding(code, name) ? 'etf' : 'stock', source: 'manual' });
    ok++;
  }
  saveHoldings();
  showToast('已导入 ' + ok + ' 条' + (bad ? '，' + bad + ' 行格式有误' : ''));
  renderHoldings();
}

// ===== 复盘验证（收盘后自动验证上一交易日各策略评分 > 80 的股票，数据来自 site/review.json） =====
let REVIEW = null;
let LESSONS = [];
let AMV = null;
let AMV_MAP = new Map();
let reviewStrat = 0;
let reviewLoading = false;
// 复盘归因维度：选出日特征 → 分桶（定义与 scripts/review.mjs 写入的 feat 字段对应）
const RV_DIMS = [
  { n: '活跃市值当日', f: (f, e, a) => !a || a.c == null ? null : (a.c >= 4 ? '≥+4% 多头确认' : a.c >= 0 ? '0~+4% 震荡' : a.c > -2.3 ? '−2.3~0% 偏弱' : '≤−2.3% 空头') },
  { n: '活跃市值区间', f: (f, e, a) => !a || a.reg == null ? null : (a.reg > 0 ? '多头区间' : a.reg < 0 ? '空头区间' : '中性/震荡') },
  { n: 'J值', f: f => f.j == null ? null : (f.j < 0 ? 'J<0（超跌）' : f.j < 10 ? 'J 0~10' : f.j < 16 ? 'J 10~16' : 'J≥16') },
  { n: '周线位置', f: f => f.w == null || f.w < 0 ? null : ['黄线之下', '黄线之上', '白线之上'][f.w] },
  { n: '日线白线>黄线', f: f => f.y == null ? null : (f.y ? '是' : '否') },
  { n: '量比 v', f: f => f.v == null ? null : (f.v < 0.8 ? '<0.8 缩量' : f.v < 1.5 ? '0.8~1.5' : '≥1.5 放量') },
  { n: 'MACD 调整', f: f => f.m == null ? null : (f.m <= -10 ? '≤−10' : f.m < 0 ? '−10~0' : f.m === 0 ? '0' : f.m >= 10 ? '≥+10' : '0~+10') },
  { n: '选出日涨幅', f: f => f.g == null ? null : (f.g <= -5 ? '≤−5%' : f.g < -2 ? '−5~−2%' : f.g <= 1.8 ? '−2~+1.8%' : f.g <= 5 ? '+1.8~5%' : '>+5%') },
  { n: '换手风险', f: f => f.tx == null ? null : (f.tx >= 100 ? '>100%（不做）' : f.tn >= 3 ? '近10日≥3天20%+' : (f.t >= 20 || f.tn >= 1) ? '单日20%+ 警惕' : '正常') },
  { n: '主力出货信号', f: f => f.dh ? 'HIGH 一票否决' : f.dm ? 'MEDIUM −30' : '未命中' },
  { n: '资金加减分', f: f => f.fa == null ? '无调整' : (f.fa > 0 ? '净流入加分' : f.fa < 0 ? '净流出减分' : '无调整') },
  { n: '活跃市值调整', f: f => { const v = f.av2 != null ? f.av2 : f.av; return v == null || !v ? '无调整' : (v > 0 ? '多头加分 +' + v : '无调整'); } },
  { n: '今日主力净流入', f: f => f.mf == null ? null : (f.mf > 0 ? '净流入' : f.mf < 0 ? '净流出' : '0') },
  { n: '获利盘比例', f: f => f.pr == null ? null : (f.pr < 20 ? '<20%（套牢重）' : f.pr <= 70 ? '20~70%' : '>70%（获利多）') },
  { n: '90%筹码集中度', f: f => f.c90 == null ? null : (f.c90 < 20 ? '<20（集中）' : '≥20（分散）') },
  { n: '流通市值', f: f => f.fv == null ? null : (f.fv < 100 ? '<100亿' : f.fv < 1000 ? '100~1000亿' : '≥1000亿') },
  { n: '成交额', f: f => f.a == null ? null : (f.a < 3 ? '<3亿' : f.a < 10 ? '3~10亿' : '≥10亿') },
];
function reviewInsights(L, thr) {
  const feat = (REVIEW && REVIEW.feat) || {};
  const all = [];
  for (const t of ['good', 'watch', 'bad']) for (const e of (L[t] || [])) {
    const f = feat[e.d + '|' + e.c];
    if (f) all.push({ e, f, amv: AMV_MAP.get(e.d) });
  }
  if (!all.length) return null;
  const n = all.length;
  const goodOf = x => x.e.pct > thr.good, badOf = x => x.e.pct <= thr.bad;
  const baseGood = all.filter(goodOf).length / n, baseBad = all.filter(badOf).length / n;
  const baseAvg = all.reduce((s, x) => s + x.e.pct, 0) / n;
  const dims = [];
  for (const dim of RV_DIMS) {
    const groups = new Map();
    for (const { e, f, amv } of all) {
      const b = dim.f(f, e, amv); if (b == null) continue;
      let g = groups.get(b); if (!g) { g = { b, n: 0, good: 0, bad: 0, sum: 0 }; groups.set(b, g); }
      g.n++; g.sum += e.pct; if (goodOf({ e })) g.good++; if (badOf({ e })) g.bad++;
    }
    if (groups.size < 2) continue;
    const rows = [...groups.values()].map(g => ({
      b: g.b, n: g.n, goodRate: g.good / g.n, badRate: g.bad / g.n, avg: g.sum / g.n,
    }));
    for (const r of rows) {
      r.diff = r.goodRate - baseGood;
      r.strong = r.n >= 3 && r.diff >= 0.15;
      r.weak = r.n >= 3 && r.diff <= -0.15;
    }
    rows.sort((a, b) => b.goodRate - a.goodRate || b.avg - a.avg);
    dims.push({ name: dim.n, rows });
  }
  const sig = [];
  for (const d of dims) for (const r of d.rows) if (r.strong || r.weak) sig.push({ dim: d.name, ...r });
  sig.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  return { n, baseGood, baseBad, baseAvg, dims, sig };
}
// ===== 策略页底部：经验教训回顾（图文卡片，可整段隐藏，状态存本机） =====
function stratLessonsHidden() { return localStorage.getItem('stratLessonsHidden') === '1'; }
function toggleStratLessons() { localStorage.setItem('stratLessonsHidden', stratLessonsHidden() ? '0' : '1'); renderStratLessons(); }
function openLessonKline(id) {
  const l = LESSONS.find(x => x.id === id); if (!l || !l.code) return;
  const kd = l.kdate || l.date || '';
  const label = `${l.stock || l.code} ${l.code}${kd ? ' · 教训日 ' + kd : ''}${l.title ? ' · ' + l.title : ''}`;
  const r = DATA && DATA.stocks.find(x => x.c === l.code);
  detailNav = null;
  if (r) { openDetail(l.code, { focusDate: kd || null, trimKline: !!kd, lessonLabel: label, afterDays: SHOW_AFTER_DAYS, markLabel: '教训日' }); return; }
  openHistoryStock(l.code, l.stock || l.code, kd, `经验教训 · ${label}`, undefined, SHOW_AFTER_DAYS, '教训日');
}
function renderStratLessons() {
  const box = $('strat-lessons'); if (!box) return;
  const ls = LESSONS.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const hidden = stratLessonsHidden();
  const head = `<div class="sl-head"><h2>📖 经验教训回顾</h2><span class="sl-count">${ls.length} 条 · 来自真实复盘与踩坑</span><button class="btn btn-ghost btn-sm sl-toggle" onclick="toggleStratLessons()">${hidden ? '展开 ▼' : '收起 ▲'}</button></div>`;
  if (hidden) { box.innerHTML = head; return; }
  const cards = ls.map(l => {
    const tcls = l.type === '经验' ? 'b' : 'y';
    return `<div class="sl-card">
    ${l.img ? (l.code
      ? `<button type="button" class="sl-img-link sl-img-btn" onclick="openLessonKline('${esc(l.id)}')" title="点击查看真实K线"><img class="sl-img" loading="lazy" src="${esc(l.img)}" alt="${esc(l.stock || '')} ${esc(l.title || '经验教训')}"><span class="sl-img-tip">📈 点击看真实K线</span></button>`
      : `<a class="sl-img-link" href="${esc(l.img)}" target="_blank" rel="noopener"><img class="sl-img" loading="lazy" src="${esc(l.img)}" alt="${esc(l.title || '经验教训')}"></a>`) : ''}
    <div class="sl-body">
      <div class="sl-meta"><span class="tag ${tcls}" style="font-size:10px">${esc(l.type || '教训')}</span>${l.stock ? `<b style="color:var(--text)">${esc(l.stock)}${l.code ? ' ' + esc(l.code) : ''}</b>` : ''}<span>${esc(l.date || '')}</span></div>
      <div class="sl-title">${esc(l.title || '')}</div>
      <div class="sl-text">${esc(l.text || '')}</div>
      ${(l.tags || []).length ? `<div class="tag-row sl-tags">${l.tags.map(t => `<span class="tag" style="font-size:10px">${esc(t)}</span>`).join('')}</div>` : ''}
    </div>
  </div>`;
  }).join('');
  box.innerHTML = head + (ls.length ? `<div class="sl-list">${cards}</div>` : `<div class="tpl-empty">暂无经验教训</div>`);
}
function loadReview() {
  if (reviewLoading) return;
  reviewLoading = true;
  const getJ = (u, fb) => fetch(u + '?t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : fb).catch(() => fb);
  Promise.all([getJ('review.json', null), getJ('lessons.json', { lessons: [] }), getJ('amv.json', null)])
    .then(([j, ls, a]) => {
      REVIEW = j || { minScore: 80, thr: { good: 0, bad: -4 }, pending: [], lists: {}, feat: {} };
      if (!REVIEW.feat) REVIEW.feat = {};
      LESSONS = (ls && Array.isArray(ls.lessons)) ? ls.lessons : [];
      AMV = a || null;
      AMV_MAP = new Map(((AMV && AMV.history) || []).map(x => [x.d, x]));
    })
    .finally(() => {
      reviewLoading = false;
      if ($('page-review') && $('page-review').classList.contains('active')) renderReview();
      if ($('page-pick') && $('page-pick').classList.contains('active')) renderPick();
      renderStratLessons();
      const dd = $('disc-detail');
      if (dd && currentDetail) dd.innerHTML = discDetailHtml(currentDetail);
    });
}
function setReviewStrat(i) { reviewStrat = i; renderReview(); }
function amvCardHtml() {
  if (!AMV || !Array.isArray(AMV.history) || !AMV.history.length) return '';
  const sigMap = { 2: { t: '多头确认（≥+4%）', c: 'var(--red)' }, 1: { t: '震荡/弱多头（0~4%）', c: 'var(--yellow)' }, 0: { t: '偏弱（−2~0%）', c: 'var(--yellow)' }, '-1': { t: '预警（−2.3~−2%）', c: 'var(--yellow)' }, '-2': { t: '空头区间（≤−2.3%）', c: 'var(--green)' } };
  const regMap = { 1: { t: '多头区间', c: 'var(--red)' }, 0: { t: '中性', c: 'var(--blue)' }, '-1': { t: '空头区间', c: 'var(--green)' } };
  const sg = sigMap[AMV.signal] || { t: '—', c: 'var(--muted)' };
  const rg = regMap[AMV.regime] || { t: '—', c: 'var(--muted)' };
  const chgCol = AMV.chg > 0 ? 'var(--red)' : AMV.chg < 0 ? 'var(--green)' : 'var(--muted)';
  const hist = AMV.history.slice(-15).map(x => `<div class="amv-cell"><div class="amv-d">${esc(String(x.d).slice(5))}</div><div class="amv-v" style="color:${x.c > 0 ? 'var(--red)' : x.c < 0 ? 'var(--green)' : 'var(--muted)'}">${x.c > 0 ? '+' : ''}${(+x.c).toFixed(2)}%</div></div>`).join('');
  return `<div class="card" style="margin:12px 12px 8px;border-color:rgba(79,156,249,.45)">
    <h3>📈 活跃市值 <span style="font-size:11px;font-weight:400;color:var(--muted);text-transform:none">（指南针 0AMV 复刻 · ${esc(AMV.date || '')}）</span></h3>
    <div class="amv-head">
      <div><span class="amv-num">${(+AMV.level).toFixed(1)}</span> <span class="amv-chg" style="color:${chgCol}">${AMV.chg > 0 ? '+' : ''}${(+AMV.chg).toFixed(2)}%</span></div>
      <div class="tag-row" style="margin:4px 0 0"><span class="tag" style="border-color:${rg.c};color:${rg.c}">区间：${esc(rg.t)}</span><span class="tag" style="border-color:${sg.c};color:${sg.c}">当日：${esc(sg.t)}</span></div>
    </div>
    <div class="amv-hist">${hist}</div>
    <div class="plan-note">纪律与评分用法：活跃市值 ≥+4% = 多头确认日（全部策略评分 +5）；0~+4% 震荡正常做；≈−2% 预警提利润；≤−2.3% = 空头区间（空仓/清仓，仅银行/低波红利防御）。评分只加两项经两段行情（2025-12~2026-06 与 2026-06~12）都验证为正的信号：当日 ≥+4% 全部策略 +5；B1/B3 站上20日均线 ≥+2% +3。空头趋势（5日 ≤−5% / 10日 ≤−8%）在熊市有效但牛市走平，只提示不减分。</div>
    <div class="plan-note">来源说明：指南针官方未提供数据接口；这里按公开复刻公式（逐股活筹池，13日衰减）用本 app 全市场行情自算，并对照官方 64 日读数校准：日涨跌方向 64/64、+4%/−2.3% 阈值判定 64/64 一致，日涨跌幅平均误差 0.05 个百分点。数值仅作复盘参考。</div>
  </div>`;
}
function reviewRowsSorted(arr) {
  return [...arr].sort((a, b) => (a.v === b.v ? b.pct - a.pct : (a.v < b.v ? 1 : -1)));
}
function openReviewStock(c, v, sec) {
  if (!(DATA && DATA.stocks.some(r => r.c === c))) { showToast('该股票不在最新扫描结果中（可能停牌/退市）'); return; }
  // 复盘页左右切换限制在当前区间（走好/观察/走坏）内，不跨好坏区间
  detailNav = null;
  if (sec && REVIEW) {
    const k = KEYS[reviewStrat];
    const arr = (((REVIEW.lists || {})[k] || {})[sec]) || [];
    const have = new Set(DATA.stocks.map(r => r.c));
    const rows = reviewRowsSorted(arr).filter(e => have.has(e.c));
    const idx = rows.findIndex(e => e.c === c && String(e.v) === String(v));
    if (idx >= 0 && rows.length > 1) detailNav = { items: rows.map(e => ({ code: e.c, opts: { focusDate: e.v } })), idx };
  }
  openDetail(c, { focusDate: v || null, keepNav: true, navIdx: detailNav ? detailNav.idx : undefined });
}
function renderReview() {
  const seg = $('review-seg'), box = $('review-content'); if (!seg || !box) return;
  seg.innerHTML = KEYS.map((k, i) => `<button class="btn btn-sm ${reviewStrat === i ? 'btn-primary' : 'btn-ghost'}" onclick="setReviewStrat(${i})">${k}</button>`).join('');
  if (!REVIEW) {
    box.innerHTML = `<div class="loader"><div class="spinner"></div><div style="color:var(--muted);font-size:13px">加载复盘记录…</div></div>`;
    loadReview();
    return;
  }
  const k = KEYS[reviewStrat];
  const L = (REVIEW.lists && REVIEW.lists[k]) || { good: [], watch: [], bad: [] };
  const thr = REVIEW.thr || { good: 0, bad: -5 };
  const minScore = REVIEW.minScore != null ? REVIEW.minScore : 80;
  const avgOf = a => a.length ? a.reduce((s, e) => s + e.pct, 0) / a.length : null;
  const fmtPct = (p, d) => (p > 0 ? '+' : '') + p.toFixed(d == null ? 2 : d) + '%';
  const fmtAvg = v => v == null ? '—' : fmtPct(v);
  const badge = $('review-badge');
  if (badge) {
    let all = 0;
    for (const kk of KEYS) { const l = (REVIEW.lists && REVIEW.lists[kk]) || {}; all += (l.good || []).length + (l.watch || []).length + (l.bad || []).length; }
    badge.style.display = all ? '' : 'none'; badge.textContent = `已验证 ${all} 条`;
  }
  const pend = (REVIEW.pending || []).slice(-1)[0];
  const pendN = pend ? KEYS.reduce((s, kk) => s + ((pend.picks && pend.picks[kk]) || []).length, 0) : 0;
  const statsHtml = `<div class="card" style="margin:12px 12px 8px">
    <h3>${k} 复盘统计 <span style="font-size:11px;font-weight:400;color:var(--muted)">评分 &gt; ${minScore} · 次日收盘验证</span></h3>
    <div class="rv-stat">
      <span style="color:var(--red);border-color:var(--red)">走好 ${L.good.length} · 均涨 ${fmtAvg(avgOf(L.good))}</span>
      <span>观察 ${L.watch.length} · 均 ${fmtAvg(avgOf(L.watch))}</span>
      <span style="color:var(--green);border-color:var(--green)">走坏 ${L.bad.length} · 均 ${fmtAvg(avgOf(L.bad))}</span>
    </div>
    <div class="plan-note" style="margin-top:6px">走好 = 次日收盘上涨（&gt;0%）；走坏 = 次日收盘跌幅 ≥ ${Math.abs(thr.bad)}%；亏损 0~${Math.abs(thr.bad)}% 放观察区。每个交易日收盘后自动验证上一交易日选出的股票，点条目看详情与 K 线。</div>
    ${pend && pendN ? `<div class="plan-note">待验证：${pend.date} 收盘选出的 ${pendN} 条记录（各策略评分 &gt; ${minScore}）将在下一交易日收盘后验证</div>` : ''}
    ${REVIEW.updated ? `<div class="plan-note">最近更新：${esc(String(REVIEW.updated).replace('T', ' ').slice(0, 16))} UTC</div>` : ''}
  </div>`;
  const listHtml = (title, color, arr, sec) => {
    const rows = reviewRowsSorted(arr);
    return `<div class="rv-sec"><h3 style="color:${color}">${title} <span style="color:var(--muted);font-weight:400">${rows.length} 只</span></h3>
      ${rows.length ? rows.map(e => {
        const col = e.pct === 0 ? 'var(--muted)' : e.pct > 0 ? 'var(--red)' : 'var(--green)';
        return `<div class="rv-row" onclick="openReviewStock('${esc(e.c)}','${esc(e.v)}','${sec}')">
          <div class="rv-info"><div class="rv-name">${esc(e.n)} <span style="color:var(--muted);font-weight:400;font-size:12px">${esc(e.c)}</span></div>
            <div class="rv-meta">选出 ${esc(e.d)} ¥${(+e.p).toFixed(2)} → 验证 ${esc(e.v)} ¥${(+e.q).toFixed(2)} · ${k} ${e.s}分</div></div>
          <div class="rv-pct" style="color:${col}">${fmtPct(e.pct)}</div>
        </div>`;
      }).join('') : `<div class="rv-empty">暂无记录</div>`}
    </div>`;
  };
  const pct0 = x => Math.round(x * 100) + '%';
  const ins = reviewInsights(L, thr);
  const insHtml = `<div class="card" style="margin:12px 12px 8px">
    <h3>🔍 走好 / 走坏原因统计 <span style="font-size:11px;font-weight:400;color:var(--muted);text-transform:none">（${k} · 随复盘自动累积）</span></h3>
    ${!ins ? `<div class="plan-note" style="border:0;padding:0;margin:0">暂无特征快照。下一个交易日收盘验证后会自动统计（此前的历史记录如无特征则不计入）。</div>` : `
      <div class="rv-ins-sum">基线：已验证 ${ins.n} 条 · 走好率 <b style="color:var(--red)">${pct0(ins.baseGood)}</b> · 走坏率 <b style="color:var(--green)">${pct0(ins.baseBad)}</b> · 平均次日 <b style="color:${ins.baseAvg > 0 ? 'var(--red)' : ins.baseAvg < 0 ? 'var(--green)' : 'var(--muted)'}">${fmtAvg(ins.baseAvg)}</b></div>
      ${ins.sig.length ? `<div class="rv-ins">${ins.sig.slice(0, 10).map(s => `<div class="rv-ins-line ${s.strong ? 'strong' : 'weak'}">${s.strong ? '✅ 偏强' : '❌ 偏弱'} · ${esc(s.dim)}「${esc(s.b)}」：走好率 ${pct0(s.goodRate)}（${s.n} 只），比整体 ${s.diff >= 0 ? '+' : ''}${Math.round(s.diff * 100)}%</div>`).join('')}</div>`
        : `<div class="plan-note" style="border:0;padding:0;margin:0">样本还少，暂无显著偏离（需某分组 ≥3 只且走好率与整体相差 ≥15%）。</div>`}
      <details style="margin-top:8px"${ins.n <= 40 ? ' open' : ''}><summary style="font-size:12px;color:var(--blue);cursor:pointer">展开各维度明细（样本越多结论越可靠）</summary>
        ${ins.dims.map(d => `<div class="rv-dim"><div class="rv-dim-h">${esc(d.name)}</div>
          <div class="rv-brow head"><span>分组</span><span>数量</span><span>走好率</span><span>均涨跌</span><span>走坏率</span></div>
          ${d.rows.map(r => `<div class="rv-brow ${r.strong ? 'strong' : r.weak ? 'weak' : ''}"><span>${esc(r.b)}</span><span>${r.n}</span><span>${pct0(r.goodRate)}</span><span style="color:${r.avg > 0 ? 'var(--red)' : r.avg < 0 ? 'var(--green)' : 'var(--muted)'}">${fmtAvg(r.avg)}</span><span>${pct0(r.badRate)}</span></div>`).join('')}
        </div>`).join('')}
      </details>
      <div class="plan-note">统计的是「选出日特征 → 次日收盘涨跌」的关系（走好 = 次日上涨）。这些规律会作为后续调整各策略打分的依据；每天收盘验证后自动更新。</div>`}
  </div>`;
  const badPct = Math.abs(thr.bad);
  box.innerHTML = amvCardHtml() + statsHtml + insHtml + listHtml('✅ 走好（次日收盘上涨）', 'var(--red)', L.good, 'good') + listHtml(`👀 观察区（跌 0~${badPct}%）`, 'var(--yellow)', L.watch, 'watch') + listHtml(`❌ 走坏（次日收盘跌 ≥ ${badPct}%）`, 'var(--green)', L.bad, 'bad');
}

// ===== 活跃市值多头区间资金热点（hotflow.json） =====
let HOT = null, hotLoading = null;
function loadHotflow() {
  if (HOT || hotLoading) return hotLoading;
  hotLoading = fetch('hotflow.json?t=' + Date.now(), { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(j => { HOT = j || null; })
    .catch(() => { HOT = null; })
    .finally(() => {
      hotLoading = null;
      renderHotBox();
      if ($('page-pick') && $('page-pick').classList.contains('active')) renderPick();
    });
  return hotLoading;
}
function hotFlowHtml() {
  if (!HOT) return `<div class="card ff-card"><h3>🔥 多头资金热点记录</h3><div class="plan-note">${hotLoading ? '加载中…' : '暂无热点记录数据（等待数据更新）'}</div></div>`;
  const st = HOT.status || {}, hot = HOT.hot || {}, hist = Array.isArray(HOT.history) ? HOT.history : [];
  const cfg = HOT.config || {}, bonus = cfg.bonus || 5;
  const badge = st.active ? `<span class="tag g">生效中</span>` : (st.lastBullDate ? `<span class="tag r">已过期</span>` : `<span class="tag y">等待多头区间</span>`);
  const meta = [];
  if (st.lastBullDate) meta.push(`最后多头日 <b>${esc(st.lastBullDate)}</b>`);
  if (st.bullDayCount) meta.push(`已记录多头日 <b>${st.bullDayCount}</b> 天`);
  if (st.active) meta.push(`有效剩余 <b>${st.remainingTradingDays}</b> 个交易日`);
  if (st.amvDate) meta.push(`AMV ${esc(st.amvDate)} ${st.amvRegime === 1 ? '多头区间' : st.amvRegime === -1 ? '空头区间' : '中性'}${st.amvChg != null ? `（${(+st.amvChg) > 0 ? '+' : ''}${(+st.amvChg).toFixed(2)}%）` : ''}`);
  if (st.recordedToday && HOT.date) meta.push(`今日 ${esc(HOT.date)} 已记录`);
  const rows = (arr, emptyTxt) => arr.length
    ? arr.map((x, i) => `<div class="hot-row"><span class="hot-rank">${i + 1}</span><span class="hot-name" title="${esc(x.n)}${x.lead ? ' · 领涨 ' + esc(x.lead) : ''}">${esc(x.n)}</span><span class="hot-days">${x.days}天</span><b class="${ffCls(x.sumMain)}">${ffFmt(x.sumMain)}</b></div>`).join('')
    : `<div class="hot-empty">${emptyTxt}</div>`;
  const cs = hot.concept || [], is = hot.industry || [];
  const cols = (cs.length || is.length) ? `<div class="hot-cols">
      <div class="hot-col"><div class="hot-col-h">概念 · 多头日主力净流入累计</div>${rows(cs, '暂无热点概念')}</div>
      <div class="hot-col"><div class="hot-col-h">行业 · 多头日主力净流入累计</div>${rows(is, '暂无热点行业')}</div>
    </div>` : '';
  const dayList = s => {
    const c = (s.concept || []).slice(0, 6).map(x => `${esc(x.n)} ${x.main > 0 ? '+' : ''}${(+x.main).toFixed(2)}亿`).join('、');
    const ind = (s.industry || []).slice(0, 6).map(x => `${esc(x.n)} ${x.main > 0 ? '+' : ''}${(+x.main).toFixed(2)}亿`).join('、');
    return `<div class="hot-day-list">概念：${c || '无'}${(s.concept || []).length > 6 ? ' 等' : ''}<br>行业：${ind || '无'}${(s.industry || []).length > 6 ? ' 等' : ''}</div>`;
  };
  const histHtml = hist.length ? `<details class="hot-hist"><summary>查看每个多头日的记录（${hist.length} 天）</summary>${hist.slice().reverse().map(s => `<details class="hot-day"><summary>${esc(s.date)} · AMV ${s.amvChg != null ? ((+s.amvChg) > 0 ? '+' : '') + (+s.amvChg).toFixed(2) + '%' : '—'} · 概念 ${(s.concept || []).length} / 行业 ${(s.industry || []).length}</summary>${dayList(s)}</details>`).join('')}</details>` : '';
  const note = `规则：活跃市值处于<b>多头区间</b>（regime=1，日涨幅≥+4% 翻多、≤−2.3% 翻空）的交易日，收盘记录当日主力净流入前 ${cfg.topConcept || 10} 的概念、前 ${cfg.topIndustry || 8} 的行业（仅记录净流入为正的板块）；汇总最近 ${cfg.lookbackBullDays || 20} 个多头日的累计净流入。后续这些概念/行业里的股票触发 <b>B1 / B2 / B3 / 单针下20 / 砖型图</b> 时优先 <b>+${bonus} 分</b>（主线突破不参与；B1 封顶 75、B3 封顶 70 等原规则仍生效），最后多头日后保留 ${cfg.validAfterDays || 20} 个交易日。`;
  return `<div class="card ff-card hot-card">
    <h3>🔥 多头资金热点记录 ${badge} <span class="ff-ts">${esc(HOT.date || '')}</span></h3>
    <div class="hot-meta">${meta.length ? meta.join(' · ') : '尚无多头日记录'}</div>
    ${st.amvRegime === 1 && !st.recordedToday && HOT.date ? `<div class="hot-meta" style="color:var(--yellow)">当前 AMV 为多头区间，但今日资金流日期为 ${esc(HOT.date)}，待资金流更新后记录。</div>` : ''}
    ${cols}
    <div class="plan-note">${note}</div>
    ${histHtml}
  </div>`;
}
function renderHotBox() {
  const box = $('flow-hot'); if (!box) return;
  box.innerHTML = hotFlowHtml();
}
function discHotHtml() {
  if (!HOT || !HOT.status || !HOT.status.active) return '';
  const bonus = (HOT.config && HOT.config.bonus) || 5;
  const cs = ((HOT.hot && HOT.hot.concept) || []).slice(0, 4).map(x => esc(x.n));
  const is = ((HOT.hot && HOT.hot.industry) || []).slice(0, 4).map(x => esc(x.n));
  if (!cs.length && !is.length) return '';
  return `<div class="disc-hot"><b>🔥 多头资金热点优先</b>${cs.length ? `<span>概念：${cs.join('、')}${((HOT.hot.concept || []).length > 4 ? ' 等' : '')}</span>` : ''}${is.length ? `<span>行业：${is.join('、')}${((HOT.hot.industry || []).length > 4 ? ' 等' : '')}</span>` : ''}<span class="hot-bonus">相关个股 B1/B2/B3/单针/砖型 +${bonus} 分 · 有效剩余 ${HOT.status.remainingTradingDays} 个交易日 · 详情见资金页</span></div>`;
}

// ===== 资金流向（概念/行业板块资金流） =====
let FF = null, ffLoading = null;
let ffMode = 'concept', ffSort = 'main', ffDir = 1, ffLimit = 30;
const FF_SORTS = [['main', '今日主力', '今日主力'], ['d5', '5日主力', '5日'], ['d10', '10日主力', '10日'], ['pct', '涨跌幅', '涨跌幅']];
function loadFundflow() {
  if (FF || ffLoading) return ffLoading;
  ffLoading = fetch('fundflow.json?t=' + Date.now(), { cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(j => { FF = j; })
    .catch(e => { FF = { error: e.message || String(e) }; })
    .finally(() => { ffLoading = null; if ($('page-flow') && $('page-flow').classList.contains('active')) renderFlow(); });
  return ffLoading;
}
function setFlowMode(m) { ffMode = m; ffLimit = 30; renderFlow(); }
function setFlowSort(s) { ffSort = s; ffLimit = 30; renderFlow(); }
function setFlowDir(d) { ffDir = d; ffLimit = 30; renderFlow(); }
function showMoreFlow() { ffLimit += 30; renderFlow(); }
function ffFmt(v) { return v == null ? '—' : (v > 0 ? '+' : '') + (+v).toFixed(2) + '亿'; }
function ffPct(v) { return v == null ? '—' : (v > 0 ? '+' : '') + (+v).toFixed(2) + '%'; }
function ffCls(v) { return v == null || v === 0 ? 'ff-flat' : v > 0 ? 'ff-up' : 'ff-down'; }
function renderFlow() {
  const seg = $('flow-seg'), ctrl = $('flow-ctrl'), box = $('flow-content'), badge = $('flow-badge');
  if (!seg || !box) return;
  seg.innerHTML = [['concept', '概念资金'], ['industry', '行业资金']].map(([k, t]) => `<button class="btn btn-sm ${ffMode === k ? 'btn-primary' : 'btn-ghost'}" onclick="setFlowMode('${k}')">${t}</button>`).join('');
  if (!HOT) loadHotflow();
  renderHotBox();
  ctrl.innerHTML = FF_SORTS.map(([k, , short]) => `<span class="kbtn ${ffSort === k ? 'on' : ''}" onclick="setFlowSort('${k}')">${short || k}</span>`).join('') +
    '<span style="width:4px"></span>' +
    `<span class="kbtn ${ffDir === 1 ? 'on' : ''}" onclick="setFlowDir(1)">${ffSort === 'pct' ? '涨幅榜' : '流入榜'}</span>` +
    `<span class="kbtn ${ffDir === -1 ? 'on' : ''}" onclick="setFlowDir(-1)">${ffSort === 'pct' ? '跌幅榜' : '流出榜'}</span>`;
  if (badge) { badge.style.display = FF && FF.date ? '' : 'none'; badge.textContent = FF && FF.date ? `${String(FF.date).slice(5)}${FF.time ? ' ' + FF.time : ''}` : ''; }
  if (!FF) {
    box.innerHTML = `<div class="loader"><div class="spinner"></div><div style="color:var(--muted);font-size:13px">加载资金流向…</div></div>`;
    loadFundflow(); return;
  }
  if (FF.error) {
    box.innerHTML = `<div class="empty">加载资金流向失败（${esc(FF.error)}）<br><span style="font-size:12px">请检查网络后重试</span><div style="margin-top:10px"><button class="btn btn-primary btn-sm" onclick="FF=null;ffLoading=null;renderFlow()">重新加载</button></div></div>`;
    return;
  }
  const all = (ffMode === 'concept' ? FF.concept : FF.industry) || [];
  const modeName = ffMode === 'concept' ? '概念' : '行业';
  if (!all.length) { box.innerHTML = `<div class="empty">暂无${modeName}资金数据</div>`; return; }
  const key = ffSort;
  const sorted = [...all].sort((a, b) => {
    const av = a[key], bv = b[key];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return (bv - av) * ffDir || ((b.main || 0) - (a.main || 0)) * ffDir;
  });
  const list = sorted.slice(0, ffLimit);
  const upN = all.filter(r => (r.pct || 0) > 0).length, dnN = all.filter(r => (r.pct || 0) < 0).length;
  const inN = all.filter(r => (r.main || 0) > 0).length, outN = all.filter(r => (r.main || 0) < 0).length;
  const byMain = all.filter(r => r.main != null).sort((a, b) => b.main - a.main);
  const topHtml = (title, arr, cls) => `<div><div class="ff-top-h ${cls}">${title}</div>${arr.map(r => `<div class="ff-top-row"><span>${esc(r.n)}</span><b class="${ffCls(r.main)}">${ffFmt(r.main)}</b></div>`).join('')}</div>`;
  const sumHtml = `<div class="card ff-card">
    <h3>${modeName}资金 · 今日概览 <span class="ff-ts">${esc(FF.date || '')}${FF.time ? ' ' + esc(FF.time) : ''}</span></h3>
    <div class="ff-sum">
      <div><b class="ff-up">${upN}</b><span>上涨板块</span></div>
      <div><b class="ff-down">${dnN}</b><span>下跌板块</span></div>
      <div><b class="ff-up">${inN}</b><span>主力净流入</span></div>
      <div><b class="ff-down">${outN}</b><span>主力净流出</span></div>
    </div>
    <div class="ff-top2">${topHtml('主力净流入前三', byMain.slice(0, 3), 'ff-up')}${topHtml('主力净流出前三', byMain.slice(-3).reverse(), 'ff-down')}</div>
  </div>`;
  const sortLabel = (FF_SORTS.find(x => x[0] === ffSort) || ['', ''])[1];
  const dirLabel = ffDir === 1 ? (ffSort === 'pct' ? '涨幅榜' : '流入榜') : (ffSort === 'pct' ? '跌幅榜' : '流出榜');
  const rowsHtml = list.map((r, idx) => {
    const bigVal = ffSort === 'pct' ? ffPct(r.pct) : ffFmt(r[key]);
    let chip = '';
    if (r.main != null && r.d5 != null && r.d10 != null) {
      if (r.main > 0 && r.d5 > 0 && r.d10 > 0) chip = '<span class="ff-chip in">持续流入</span>';
      else if (r.main < 0 && r.d5 < 0 && r.d10 < 0) chip = '<span class="ff-chip out">持续流出</span>';
    }
    const leadTxt = r.lead ? ` · <span class="ff-nowrap">主力流入最大股 ${esc(r.lead)}${r.leadC ? ' ' + esc(r.leadC) : ''}</span>` : '';
    const udTxt = (r.up == null && r.down == null) ? '' : ` · <span class="ff-seg">上涨 ${r.up == null ? '—' : r.up} / 下跌 ${r.down == null ? '—' : r.down}${r.flat ? ` / 平 ${r.flat}` : ''}</span>`;
    return `<div class="ff-row">
      <div class="ff-rank">${idx + 1}</div>
      <div class="ff-info">
        <div class="ff-name-line"><span class="ff-name">${esc(r.n)}</span><span class="ff-pct ${ffCls(r.pct)}">${ffPct(r.pct)}</span>${chip}</div>
        <div class="ff-meta"><span class="ff-seg">主力占比 ${r.mainPct == null ? '—' : ffPct(r.mainPct)}</span> · <span class="ff-seg">超大单 <b class="${ffCls(r.super)}">${ffFmt(r.super)}</b></span> · <span class="ff-seg">大单 <b class="${ffCls(r.big)}">${ffFmt(r.big)}</b></span> · <span class="ff-seg">中单 <b class="${ffCls(r.mid)}">${ffFmt(r.mid)}</b></span> · <span class="ff-seg">小单 <b class="${ffCls(r.small)}">${ffFmt(r.small)}</b></span></div>
        <div class="ff-meta"><span class="ff-seg">今日主力 <b class="${ffCls(r.main)}">${ffFmt(r.main)}</b></span> · <span class="ff-seg">5日 <b class="${ffCls(r.d5)}">${ffFmt(r.d5)}</b>${r.d5Pct == null ? '' : `(${ffPct(r.d5Pct)})`}</span> · <span class="ff-seg">10日 <b class="${ffCls(r.d10)}">${ffFmt(r.d10)}</b>${r.d10Pct == null ? '' : `(${ffPct(r.d10Pct)})`}</span></div>
        <div class="ff-meta">${udTxt ? udTxt.replace(/^ · /, '') + leadTxt : leadTxt.replace(/^ · /, '')}</div>
      </div>
      <div class="ff-big ${ffCls(r[key])}">${bigVal}</div>
    </div>`;
  }).join('');
  const moreHtml = sorted.length > ffLimit ? `<button class="btn btn-ghost more" onclick="showMoreFlow()">展开更多（还有 ${sorted.length - ffLimit} 个）</button>` : '';
  const foot = `<div class="ff-foot">按「${sortLabel}」${dirLabel}排序，共 ${sorted.length} 个${modeName}板块；金额单位亿元，红色为流入/上涨、绿色为流出/下跌。数据来源：${esc(FF.source || '东方财富')}（${esc(FF.date || '')}${FF.time ? ' ' + esc(FF.time) : ''}），随交易日自动更新，仅作参考。${ffMode === 'concept' ? `已过滤指数成分、融资融券、基金/机构重仓、财务预告、地域等非题材标签；概念 5日/10日主力按每日快照累积（当前 ${FF.historyDays || 1} 天，满 5/10 天后自动显示）。` : '行业为东方财富数据中心标准行业板块（128 个）；5日/10日由近 10 个交易日逐日主力净额累加。'}</div>`;
  box.innerHTML = sumHtml + rowsHtml + moreHtml + foot;
}

// ===== 加载数据 =====
// 右上角徽标：数据日期 + 生成时间（北京时间，精确到分钟；生成日与数据日不同时带月-日）
function genBadgeText() {
  if (!DATA || !DATA.date) return '加载中';
  if (!DATA.generated) return DATA.date;
  const t = new Date(DATA.generated);
  if (isNaN(t)) return DATA.date;
  const bj = new Date(t.getTime() + 8 * 3600e3);
  const p = n => String(n).padStart(2, '0');
  const ymd = bj.toISOString().slice(0, 10), md = p(bj.getUTCMonth() + 1) + '-' + p(bj.getUTCDate());
  const hm = p(bj.getUTCHours()) + ':' + p(bj.getUTCMinutes());
  return ymd === DATA.date ? `${DATA.date} ${hm}` : `${DATA.date} ${md} ${hm}`;
}
async function loadData() {
  renderSeg(); renderPick();
  try {
    let DATA_JSON = null, lastErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch('data.json?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        DATA_JSON = await res.json();
        break;
      } catch (e) {
        lastErr = e;
        if (attempt < 3) {
          $('pick-list').innerHTML = `<div class="empty">加载评分数据失败（${esc(e.message || e)}）<br>网络不稳定，正在自动重试（${attempt + 1}/3）…</div>`;
          await new Promise(r => setTimeout(r, 1200 * attempt));
        }
      }
    }
    if (!DATA_JSON) throw lastErr;
    DATA = DATA_JSON;
    klineCache.clear();
    deepKlineCache.clear();
    shapeCache.clear();
    // 兼容旧数据（旧 data.json 只有 5 个策略，等待下一轮扫描补齐第 6 个）
    if (Array.isArray(DATA.stocks)) DATA.stocks.forEach(r => { r.s = Array.isArray(r.s) ? r.s.slice() : []; while (r.s.length < KEYS.length) r.s.push(0); });
    $('date-badge').textContent = genBadgeText();
    loadIndustryMap();
    loadReview();
    loadEvents();
    loadHolders();
    loadMacro();
    loadMarket();
    loadHotflow();
    renderPick();
    if ($('page-search').classList.contains('active')) doSearch();
    if ($('page-watch').classList.contains('active')) renderWatch();
    if ($('page-template') && $('page-template').classList.contains('active')) renderTemplate();
    if ($('page-holdings').classList.contains('active')) renderHoldings();
  } catch (e) {
    const scorerOk = typeof turnoverRisk === 'function' && typeof scoreStock === 'function';
    $('pick-list').innerHTML = `<div class="empty">${scorerOk ? `加载评分数据失败（${esc(e.message || e)}）<br>网络不稳定或下载中断，请点下方重新加载` : '评分脚本没有加载成功（可能是网络中断）<br>请点击下方按钮重新加载'}<div style="margin-top:10px"><button class="btn btn-primary btn-sm" onclick="location.reload()">重新加载</button></div></div>`;
    $('stat').textContent = '';
  }
}
loadData();
refreshScanStatus(true);
