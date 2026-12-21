// 生成宏观避险日历 site/macro.json（重点会议/数据发布，提前提示避险窗口）
// 日程来源：美联储 FOMC 日历、BLS CPI/PPI 发布日程、国家统计局/央行常规发布节奏（手工维护，官方可能调整）。
// 用法: node scripts/macro.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site', 'macro.json');

const bjToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3);

// avoid 规则（北京时间）：
//  us_night：美股盘前/晚间 21:30 公布 → A股当日尾盘前减仓，次日观察（avoid = 公布日 ~ 次日）
//  fomc：北京时间凌晨 03:00 决议 → 前一日 ~ 当日避险
//  cn_day：A股盘中/早间公布 → 当日避险
//  none：仅提示不设避险窗口
function ev(date, time, region, level, title, desc, avoid = 'cn_day', extra = {}) {
  let avoidStart = null, avoidEnd = null;
  if (avoid === 'us_night') { avoidStart = date; avoidEnd = addDays(date, 1); }
  else if (avoid === 'fomc') { avoidStart = addDays(date, -1); avoidEnd = date; }
  else if (avoid === 'cn_day') { avoidStart = date; avoidEnd = date; }
  return { id: date + '-' + title.slice(0, 6), date, time, region, level, title, desc, avoidStart, avoidEnd, ...extra };
}

const US = '美国', CN = '中国', GL = '全球';
const ALL = [
  // ===== 2026年12月 =====
  ev('2026-12-23', '21:30', US, 'high', '美国11月PCE物价指数 / Q3 GDP终值', '美联储最看重的通胀指标；超预期收紧 → 美股与A股成长股承压', 'us_night'),
  ev('2026-12-31', '03:00', US, 'medium', '美联储12月会议纪要', '观察委员对2027年降息路径的分歧', 'fomc'),
  ev('2026-12-31', '09:30', CN, 'medium', '中国12月官方制造业PMI', '荣枯线50上下反映经济景气，影响顺周期与内需板块', 'cn_day', { estimated: true }),

  // ===== 2027年1月 =====
  ev('2027-01-08', '21:30', US, 'high', '美国12月非农就业报告', '就业与失业率；过热→降息推迟，衰退→风险偏好下降', 'us_night'),
  ev('2027-01-09', '09:30', CN, 'medium', '中国12月CPI / PPI', '关注通缩压力与PPI修复，影响消费/周期风格', 'cn_day', { estimated: true }),
  ev('2027-01-13', '21:30', US, 'high', '美国12月CPI', '核心CPI超预期是A股常见的“隔夜杀估值”来源', 'us_night'),
  ev('2027-01-14', '21:30', US, 'high', '美国12月PPI', '生产者物价指数，验证通胀传导；与CPI同周波动更大', 'us_night'),
  ev('2027-01-18', '10:00', CN, 'high', '中国四季度GDP / 12月经济数据', '全年经济成绩单+工业增加值/社零/投资；数据前后指数波动放大', 'cn_day', { estimated: true }),
  ev('2027-01-20', '09:15', CN, 'medium', '中国1月LPR报价', '观察1年/5年期是否调降，影响银行、地产与高股息', 'cn_day'),
  ev('2027-01-28', '03:00', US, 'high', '美联储1月FOMC利率决议', '2027年首次议息；决议+发布会措辞影响全球风险资产', 'fomc'),
  ev('2027-01-28', '21:30', US, 'high', '美国12月PCE / Q4 GDP初值', 'PCE通胀与四季度增长同日出炉，隔夜波动大', 'us_night'),

  // ===== 2027年2月 =====
  ev('2027-02-05', '21:30', US, 'high', '美国1月非农就业报告', '年初就业数据，影响美元与外资流向', 'us_night'),
  ev('2027-02-11', '21:30', US, 'high', '美国1月CPI', '年初通胀数据，警惕超预期引发全球利率上行', 'us_night'),
  ev('2027-02-12', '21:30', US, 'high', '美国1月PPI', '与CPI同周，通胀交易延续', 'us_night'),

  // ===== 2027年3月 =====
  ev('2027-03-04', '09:00', CN, 'high', '全国两会（政协3/4、人大3/5开幕）', '政府工作报告定调GDP目标、赤字率、产业政策；会前预期、会中兑现', 'cn_multi', { avoidStart: '2027-03-03', avoidEnd: '2027-03-05', estimated: true }),
  ev('2027-03-10', '21:30', US, 'high', '美国2月CPI', '两会后外围通胀数据，影响成长风格', 'us_night'),
  ev('2027-03-12', '21:30', US, 'high', '美国2月PPI', '与CPI同周', 'us_night'),
  ev('2027-03-17', '03:00', US, 'high', '美联储3月FOMC利率决议 + 点阵图', '季度议息含经济预测与点阵图，全年利率路径关键节点', 'fomc'),

  // ===== 2027年4月 =====
  ev('2027-04-13', '21:30', US, 'high', '美国3月CPI', '二季度首个通胀数据', 'us_night'),
  ev('2027-04-14', '21:30', US, 'high', '美国3月PPI', '与CPI同周', 'us_night'),
  ev('2027-04-28', '03:00', US, 'high', '美联储4月FOMC利率决议', '关注是否释放年内降息/加息信号', 'fomc'),

  // ===== 2027年5-6月 =====
  ev('2027-05-13', '21:30', US, 'high', '美国4月PPI', '通胀数据周，注意外围利率波动', 'us_night'),
  ev('2027-06-09', '03:00', US, 'high', '美联储6月FOMC利率决议 + 点阵图', '季度议息含点阵图', 'fomc'),
  ev('2027-06-10', '21:30', US, 'high', '美国5月CPI', '与FOMC同周，波动放大', 'us_night'),
  ev('2027-06-11', '21:30', US, 'high', '美国5月PPI', '与CPI同周', 'us_night'),
];

const today = bjToday();
const events = ALL
  .filter(e => (e.avoidEnd || e.date) >= today)
  .map(e => ({ ...e, daysLeft: dayDiff(today, e.date) }))
  .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));

const out = {
  updated: new Date().toISOString(),
  date: today,
  source: '手工整理（美联储/BLS/国家统计局/央行公开日程，官方可能调整，以官方为准）',
  events,
  notes: [
    '避险窗口：美国CPI/PPI/非农/PCE（北京时间21:30公布）→ 公布当日A股尾盘前减仓、次日观察；美联储议息（北京时间凌晨03:00）→ 决议前一日至决议当日。',
    '关税/贸易政策、地缘冲突、突发讲话等无法提前排期：出现突发消息当天不新开仓、不抄底，等情绪释放后再看。',
    '事件驱动只影响短期风险偏好，不改变个股评分与买卖点；避险日以“不新开仓、降低仓位”为主，不盲目做空。',
  ],
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(`宏观日历：基准日 ${today}，保留 ${events.length} 个事件（最近：${events[0] ? events[0].date + ' ' + events[0].title : '无'}）→ ${path.relative(ROOT, OUT)}`);
