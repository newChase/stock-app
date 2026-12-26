// 共享评分引擎：浏览器 <script> 与 Node 均可使用
// ===== Technical indicators =====
function ema(arr, n){
  // 通达信标准 EMA：平滑系数 α=2/(n+1)。已用 10 个经典 B1 案例 xlsx 的"白线"逐只核对到分
  const a=2/(n+1), res=[];
  arr.forEach((v,i)=>{ res.push(i===0?v:(v*a+res[i-1]*(1-a))); });
  return res;
}
function sma(arr,n){ // rolling avg
  return arr.map((_,i)=>{ if(i<n-1)return null; const s=arr.slice(i-n+1,i+1); return s.reduce((a,b)=>a+b,0)/n; });
}
function calcZXBX(closes){ return ema(ema(closes,10),10); }
function calcZXHX(closes){
  const m14=sma(closes,14),m28=sma(closes,28),m57=sma(closes,57),m114=sma(closes,114);
  return closes.map((_,i)=>{
    const v=[m14[i],m28[i],m57[i],m114[i]];
    if(v.some(x=>x===null))return null;
    return v.reduce((a,b)=>a+b,0)/4;
  });
}
function calcKDJ(highs,lows,closes,n=9){
  const K=[],D=[],J=[];
  closes.forEach((_,i)=>{
    if(i<n-1){K.push(50);D.push(50);J.push(50);return;}
    const hh=Math.max(...highs.slice(i-n+1,i+1));
    const ll=Math.min(...lows.slice(i-n+1,i+1));
    const rsv=hh===ll?50:(closes[i]-ll)/(hh-ll)*100;
    const kv=i===0?rsv:K[i-1]*2/3+rsv/3;
    const dv=i===0?kv:D[i-1]*2/3+kv/3;
    K.push(kv);D.push(dv);J.push(3*kv-2*dv);
  });
  return {K,D,J};
}
function calcBrick(closes,highs,lows){
  const hh4=closes.map((_,i)=>Math.max(...(highs.slice(Math.max(0,i-3),i+1))));
  const ll4=closes.map((_,i)=>Math.min(...(lows.slice(Math.max(0,i-3),i+1))));
  function smaN(arr,n){ const r=[]; arr.forEach((v,i)=>r.push(i===0?v:r[i-1]*(1-1/n)+v*(1/n))); return r; }
  const var1a=closes.map((c,i)=>hh4[i]===ll4[i]?0:(hh4[i]-c)/(hh4[i]-ll4[i])*100-90);
  const var2a=smaN(var1a,4).map(v=>v+100);
  const var3a=closes.map((c,i)=>hh4[i]===ll4[i]?50:(c-ll4[i])/(hh4[i]-ll4[i])*100);
  const var4a=smaN(var3a,6);
  const var5a=smaN(var4a,6).map(v=>v+100);
  const brick=var5a.map((v,i)=>{ const d=v-var2a[i]; return d>4?d-4:0; });
  return brick;
}
function calcWashout(closes,lows,n1=3,n2=21){
  const short=[],long_=[];
  closes.forEach((_,i)=>{
    const ll1=Math.min(...lows.slice(Math.max(0,i-n1+1),i+1));
    const hh1=Math.max(...closes.slice(Math.max(0,i-n1+1),i+1));
    short.push(hh1===ll1?50:(closes[i]-ll1)/(hh1-ll1)*100);
    const ll2=Math.min(...lows.slice(Math.max(0,i-n2+1),i+1));
    const hh2=Math.max(...closes.slice(Math.max(0,i-n2+1),i+1));
    long_.push(hh2===ll2?50:(closes[i]-ll2)/(hh2-ll2)*100);
  });
  return {short,long_};
}

// ===== MACD（DIF=EMA12−EMA26，DEA=EMA9(DIF)，柱=2×(DIF−DEA)）=====
// 用法见 auxiliary/MACD三种用法.md：DIF 称"白线/MACD白线"，DEA 称"黄线"
function calcMACD(closes){
  const e12=ema(closes,12), e26=ema(closes,26);
  const dif=closes.map((_,i)=>e12[i]-e26[i]);
  const dea=ema(dif,9);
  const hist=dif.map((v,i)=>2*(v-dea[i]));
  return {dif,dea,hist};
}
const MACD_NEAR_PCT=0.2;   // 假金叉/假死叉"即将交叉"的阈值：|DIF−DEA| 占股价 ≤0.2%
// B1/B2 经验门槛：高分 B1 必须 J<10；J 10~20 属 B1 观察区（封顶 75 分，进不了高分）；J≥20 封顶 35 分
// （原公式 B1 J<20 / B2 昨J<20，v51 将观察区上限由 16 放宽到 20 吸收）
// B2 = B1 买点次日、当天阳线涨幅 ≥3.8%；不满足封顶 CAP 分
const B12 = { B1_MAX_J: 10, B1_SOFT_J: 20, J_CAP: 75, B2_MIN_GAIN: 3.8, PREV_B1_MIN: 50, CAP: 35 };
const B1_VOL_DOWN_CAP = 75;   // B1 当日相比昨天放量下跌（非黄白线之间靠近黄线）→ 封顶 75 分，进不了高分（≥80）
const B1_VETO_BODY = -3;   // 放量大阴线：阴线实体跌幅 ≥3%（close/open−1 ≤ −3%）且量 > 20日均量×1.5
// 按「MACD三种用法.md → 评分应用」表逐项判定，返回 {adj, sig:[{code,label,v}], dif, dea, hist}
function macdSignals(dk){
  const n=dk.length; if(n<60) return null;
  const closes=dk.map(d=>d.close), highs=dk.map(d=>d.high), lows=dk.map(d=>d.low);
  const {dif,dea,hist}=calcMACD(closes);
  const L=n-1, f3=x=>x.toFixed(3), mm=i=>String(dk[i].date||'').slice(5);
  const sig=[], add=(code,label,v)=>sig.push({code,label,v});
  // 1) 零轴上下：多头区间 +10 / 空头区间 −15
  if(dif[L]>0) add('zeroUp','MACD·DIF在零轴上方（多头区间）'+f3(dif[L]),10);
  else add('zeroDown','MACD·DIF在零轴下方（空头区间）'+f3(dif[L]),-15);
  // 2) 刚上穿零轴（今日或昨日 DIF 由 ≤0 上穿 >0）：+10
  for(let t=L;t>=L-1&&t>0;t--){ if(dif[t]>0&&dif[t-1]<=0){ add('crossZero','MACD·DIF刚上穿零轴（'+mm(t)+'）',10); break; } }
  // 3) 金叉/死叉事件
  const gcs=[];   // 金叉：DIF 上穿 DEA
  for(let i=1;i<n;i++) if(dif[i-1]<=dea[i-1]&&dif[i]>dea[i]) gcs.push(i);
  const lastG=gcs[gcs.length-1];
  if(lastG!==undefined&&lastG>=L-4&&dif[lastG]>0&&dea[lastG]>0&&gcs.some(g=>g>=lastG-60&&g<lastG&&dif[g]>0&&dea[g]>0))
    add('secondGC','MACD·零轴上方二次金叉（'+mm(lastG)+'）',20);
  if(hist[L]<0&&hist[L-1]>=0) add('red2green','MACD·红柱变绿柱（动能转向）',-10);
  // 近5日内逼近 DEA 但没叉成、随后拐头走原趋势：金叉空 −15 / 死叉多 +10
  let fg=-1,fd=-1;
  for(let t=L-1;t>=L-5&&t>=2;t--){
    const v=dif[t]-dea[t], vp=dif[t-1]-dea[t-1], vn=dif[t+1]-dea[t+1];
    if(fg<0&&v<0&&v>=vp&&vn<v&&dif[t]<0&&-v/closes[t]*100<=MACD_NEAR_PCT&&dif[L]<dif[t]) fg=t;
    if(fd<0&&v>0&&v<=vp&&vn>v&&dif[t]>0&&v/closes[t]*100<=MACD_NEAR_PCT&&dif[L]>dif[t]) fd=t;
  }
  if(fg>=0) add('fakeGC','MACD·金叉空（假金叉：'+mm(fg)+' 逼近未叉成，DIF 拐头向下）',-15);
  if(fd>=0) add('fakeDC','MACD·死叉多（假死叉·空中加油：'+mm(fd)+' 逼近未死叉，DIF 回升）',10);
  // 4) 背离：近5日内的新高/新低（p2）对比此前 60 日内的最高/最低点（p1）
  let p2=-1,p1=-1,q2=-1,q1=-1;
  for(let i=n-5;i<=L;i++){ if(p2<0||highs[i]>highs[p2])p2=i; if(q2<0||lows[i]<lows[q2])q2=i; }
  for(let i=Math.max(0,p2-60);i<=p2-5;i++){ if(p1<0||highs[i]>highs[p1])p1=i; if(q1<0||lows[i]<lows[q1])q1=i; }
  if(p1>=0&&highs[p2]>highs[p1]&&dif[p2]<dif[p1])
    add('topDiv','MACD·顶背离（'+mm(p1)+' 高'+highs[p1]+' DIF '+f3(dif[p1])+' → '+mm(p2)+' 高'+highs[p2]+' DIF '+f3(dif[p2])+'）',-20);
  if(q1>=0&&lows[q2]<lows[q1]&&dif[q2]>dif[q1])
    add('botDiv','MACD·底背离（'+mm(q1)+' 低'+lows[q1]+' DIF '+f3(dif[q1])+' → '+mm(q2)+' 低'+lows[q2]+' DIF '+f3(dif[q2])+'）',15);
  // 5) 顺周期：今日价格与 DIF 同向变动 +5
  const dp=closes[L]-closes[L-1], dd=dif[L]-dif[L-1];
  if(dp*dd>0) add('sync','MACD·顺周期（'+(dp>0?'价涨 DIF 升':'价跌 DIF 降')+'）',5);
  return {adj:sig.reduce((a,x)=>a+x.v,0), sig, dif:dif[L], dea:dea[L], hist:hist[L]};
}

// ===== 换手率警戒线（个人心得.md §十六、§二十六、复盘10大铁律第3条）=====
// 数据：t=今日换手率%，tx=近10日最高换手率%，tn=近10日换手≥20%天数，fv=流通市值(亿)
// 阈值均为可调常量："单根20%+要警惕；前面每根都20%+=出货风险；超100%坚决不做；千亿盘子+换手过高=出货"
const TURN = {
  DANGER: 100,       // 换手率 >100%：极度危险，坚决不做
  WARN: 20,          // 单根换手率 20%+ 要警惕
  RECENT: 10,        // 观察最近 10 个交易日
  MANY: 3,           // 近10日 ≥20% 达 3 天及以上 → 视为"前面每根都 20%+"的出货风险
  BIGCAP: 1000,      // 流通市值 ≥1000 亿 = 千亿盘子
  BIGCAP_TURN: 5,    // 千亿盘子近10日最高换手 ≥5% 视为"过高"（今日千亿股最高仅 5.6%）
  PEN_DANGER: -40, PEN_HIGH: -20, PEN_WARN: -8, PEN_BIGCAP: -10,
};
function turnoverRisk(r){
  if(!r||r.t==null||r.tx==null||r.tn==null||!isFinite(r.t)||!isFinite(r.tx)) return {pen:0,level:'none',block:false,tags:[],notes:[]};
  const tags=[], notes=[]; let pen=0, level='none';
  const bigcapHigh=r.fv>=TURN.BIGCAP&&r.tx>=TURN.BIGCAP_TURN;
  if(r.tx>=TURN.DANGER){
    level='danger'; pen+=TURN.PEN_DANGER; tags.push({t:'换手>100% 不做',cls:'r'});
    notes.push(`近${TURN.RECENT}日最高换手 ${r.tx}% 超过 100%（心得：换手率超过100%极度危险，坚决不做）`);
  }else if(r.tn>=TURN.MANY){
    level='high'; pen+=TURN.PEN_HIGH; tags.push({t:'高换手 出货风险',cls:'r'});
    notes.push(`近${TURN.RECENT}日有 ${r.tn} 天换手≥20%（心得：前面每根K线换手率都有20%，注意出货风险）`);
  }else if(r.t>=TURN.WARN||r.tn>=1){
    level='warn'; pen+=TURN.PEN_WARN; tags.push({t:'换手20%+ 警惕',cls:'y'});
    notes.push((r.t>=TURN.WARN?`今日换手 ${r.t}% ≥20%`:`近${TURN.RECENT}日有 ${r.tn} 天换手≥20%`)+'（心得：单根换手率20%+ 要警惕）');
  }
  if(bigcapHigh){
    pen+=TURN.PEN_BIGCAP; tags.push({t:'千亿盘子换手过高',cls:'r'});
    notes.push(`流通市值 ${r.fv} 亿（千亿盘子）且近${TURN.RECENT}日最高换手 ${r.tx}% ≥${TURN.BIGCAP_TURN}%（心得：千亿盘子+换手率过高=出货）`);
    if(level==='none') level='bigcap';
  }
  // block=true 的才是"排除换手风险"要过滤掉的：换手>100% / 近10日≥3天20%+ / 千亿高换手；单根20%+只扣分(−8)不禁选
  const block = level==='danger' || level==='high' || bigcapHigh;
  return {pen, level, block, tags, notes};
}

// ===== 资金流与筹码（腾讯自选股 WeStock：asfund 主力资金 + chip 筹码；由 scripts/flow.mjs 写入字段）=====
// 字段：mf/mf5/mf10/mf20=今日/5/10/20日主力净流入(亿)，jf=超大单净流入(亿)；
//       pr=获利盘比例%，ac=平均成本(元)，c90/c70=90%/70%筹码集中度
// 规则经 2025-12~2026-12 两段行情（样本外 2025-12~2026-06 + 样本内 2026-06~12）逐条检验后只保留方向一致的项：
//   主力大幅净流入 +8 / 净流入 +4 / 大幅净流出 −8（普通净流出不再扣分）；
//   5/10/20日持续净流入 +5、5/10日净流入 +3、5/10/20日持续净流出 −5（5/10日净流出不再扣分）；
//   获利盘 <20% 套牢盘重 −3；获利盘 30~70% 加分与 >80% 扣分两段行情方向不一致已取消；
//   90%集中度 <13 +5、>30 −5；
//   B2（突破次日买点）对资金流不敏感（两段样本方向相反），只保留筹码项，不做资金流加减分。
const FUND = {
  BIG: 1, RATIO: 10,                 // 今日主力净流入 ≥1亿 或 ≥今日成交额10% 视为"大幅"
  P_FLOW_BIG: 8, P_FLOW: 4, P_PERSIST: 5, P_PERSIST_HALF: 3,
  PR_MANY: 80, PR_FEW: 20,
  P_PR_MANY: 0, P_PR_FEW: -3,
  // 集中度：SKILL 原阈值 <20 / >35 是按它自己的 0-100 筹码分标定的；实测全市场 c90 中位数 18.4，<20 会命中 59% 的股票，
  // 这里按实际分布校准为 <13（约前 19%）/ >30（约前 10%）
  CONC_LO: 13, CONC_HI: 30, P_CONC: 5,
};
function fmtYi(x){ return (x > 0 ? '+' : '') + Number(x).toFixed(2) + '亿'; }
function fundAdjust(r, strategy){
  if(!r) return {adj:0, items:[], tags:[]};
  const items=[], tags=[]; const fin=x=>x!=null&&isFinite(x);
  const isB2 = strategy === 'B2';
  if(fin(r.mf)){
    tags.push({t:`主力 ${fmtYi(r.mf)}`, cls: r.mf >= 0 ? 'g' : 'r'});
    if(!isB2){
      const ratio = r.a > 0 ? r.mf / r.a * 100 : 0;
      if(r.mf >= FUND.BIG || ratio >= FUND.RATIO) items.push({t:`资金·主力大幅净流入（今日 ${fmtYi(r.mf)}，占成交额 ${ratio.toFixed(1)}%）`, v:FUND.P_FLOW_BIG});
      else if(r.mf > 0) items.push({t:`资金·主力净流入（今日 ${fmtYi(r.mf)}）`, v:FUND.P_FLOW});
      else if(r.mf <= -FUND.BIG || ratio <= -FUND.RATIO) items.push({t:`资金·主力大幅净流出（今日 ${fmtYi(r.mf)}，占成交额 ${ratio.toFixed(1)}%）`, v:-FUND.P_FLOW_BIG});
      if(fin(r.mf5) && fin(r.mf10)){
        const s20 = fin(r.mf20) ? `，20日 ${fmtYi(r.mf20)}` : '';
        if(r.mf5 > 0 && r.mf10 > 0 && (!fin(r.mf20) || r.mf20 > 0)) items.push({t:`资金·5/10/20日持续净流入（5日 ${fmtYi(r.mf5)}，10日 ${fmtYi(r.mf10)}${s20}）`, v:FUND.P_PERSIST});
        else if(r.mf5 > 0 && r.mf10 > 0) items.push({t:`资金·5/10日净流入（5日 ${fmtYi(r.mf5)}，10日 ${fmtYi(r.mf10)}，20日 ${fmtYi(r.mf20)}）`, v:FUND.P_PERSIST_HALF});
        else if(r.mf5 < 0 && r.mf10 < 0 && fin(r.mf20) && r.mf20 < 0) items.push({t:`资金·5/10/20日持续净流出（5日 ${fmtYi(r.mf5)}，10日 ${fmtYi(r.mf10)}，20日 ${fmtYi(r.mf20)}）`, v:-FUND.P_PERSIST});
      }
    }
  }
  if(fin(r.pr)){
    if(r.pr < FUND.PR_FEW) items.push({t:`筹码·获利盘 ${r.pr}%（<${FUND.PR_FEW}% 套牢盘重）`, v:FUND.P_PR_FEW});
  }
  if(fin(r.c90)){
    if(r.c90 < FUND.CONC_LO) items.push({t:`筹码·90%集中度 ${r.c90}（<${FUND.CONC_LO} 筹码集中，主力控盘可能）`, v:FUND.P_CONC});
    else if(r.c90 > FUND.CONC_HI) items.push({t:`筹码·90%集中度 ${r.c90}（>${FUND.CONC_HI} 筹码分散）`, v:-FUND.P_CONC});
  }
  // 列表筹码标签：只标显眼的状态（获利盘极端优先，其次集中度）
  let chipTag = null;
  if(fin(r.pr)){
    if(r.pr > FUND.PR_MANY) chipTag = {t:`获利盘 ${Math.round(r.pr)}%`, cls:'y'};
    else if(r.pr < FUND.PR_FEW) chipTag = {t:`套牢盘 ${Math.round(r.pr)}%`, cls:'y'};
  }
  if(!chipTag && fin(r.c90)){
    if(r.c90 < FUND.CONC_LO) chipTag = {t:`筹码集中 ${r.c90}`, cls:'g'};
    else if(r.c90 > FUND.CONC_HI) chipTag = {t:`筹码分散 ${r.c90}`, cls:'y'};
  }
  if(chipTag) tags.push(chipTag);
  return {adj: items.reduce((a, x) => a + x.v, 0), items, tags};
}

// ===== 活跃市值（指南针 0AMV 复刻；scripts/amv.mjs 计算 amv.json 后调用本函数）=====
// 两段行情（2025-12~2026-06 与 2026-06~2026-12）检验后只保留两段方向一致的加分项：
//   AMV 当日 ≥+4%（多头确认日）→ 全部策略 +5（B2/B3 两段超额均为正，B1 胜率与 5/10 日表现更好）；
//   AMV 站上 20 日均线 ≥+2%（多头趋势）→ B1/B3 +3（B1 两段均为正超额，B3 改善 5/10 日）；
//   空头趋势（5日 ≤−5% / 10日 ≤−8%）只在样本内熊市有效、样本外走平甚至反向，不做扣分，仅用于复盘展示与仓位纪律。
const AMV_ADJ = { CONFIRM: 4, P_CONFIRM: 5, TREND: 2, P_TREND: 3 };
function amvAdjust(chg, maDev, strategy){
  if(chg == null || !isFinite(chg)) return {adj:0, items:[]};
  if(chg >= AMV_ADJ.CONFIRM) return {adj:AMV_ADJ.P_CONFIRM, items:[{t:`活跃市值·当日 ${chg > 0 ? '+' : ''}${(+chg).toFixed(2)}% ≥+4% 多头确认日`, v:AMV_ADJ.P_CONFIRM}]};
  if(strategy !== 'B2' && maDev != null && isFinite(maDev) && maDev >= AMV_ADJ.TREND) return {adj:AMV_ADJ.P_TREND, items:[{t:`活跃市值·站上20日均线 ${maDev > 0 ? '+' : ''}${(+maDev).toFixed(1)}%（多头趋势）`, v:AMV_ADJ.P_TREND}]};
  return {adj:0, items:[]};
}

// ===== 主线突破（高盈亏比）：源自投资账本牛人“欧奈尔杯柄”+ 2025~2026 主板回测 =====
// 入场：60日新高 + 前60日振幅≤45% + 量≥1.5×20日均量 + 收盘>MA60且MA60 20日上行 + AMV5日≥0（amv.mjs 门控）
// 止损 −6%；收盘连续3日跌破MA20 次日开盘卖；不加仓摊平
const BREAKOUT = { HIGH_N: 60, TIGHT_N: 60, MAX_RANGE: 45, VOL_MIN: 1.5, MA_N: 60, MA_SLOPE: 20, STOP_PCT: 6, CAP_NEAR: 78, CAP_NOVOl: 55, CAP_AMV: 35 };
function evalBreakout(dk){
  const reasons=[];
  const n=dk?dk.length:0;
  const need=BREAKOUT.MA_N+BREAKOUT.MA_SLOPE;
  if(n<need){ reasons.push({t:'K线不足'+need+'日（无法确认MA60及20日上行）',v:0}); return {score:0,reasons,sig:false}; }
  const closes=dk.map(d=>d.close), highs=dk.map(d=>d.high), lows=dk.map(d=>d.low), vols=dk.map(d=>d.vol);
  const i=n-1, lc=closes[i];
  let s=0;
  // 1) 突破前60日最高价（不含今日）+40
  const priorHigh=Math.max(...highs.slice(i-BREAKOUT.HIGH_N,i));
  const brk=lc>priorHigh;
  if(brk){ s+=40; reasons.push({t:'突破60日新高（今收 '+lc.toFixed(2)+' > 前高 '+priorHigh.toFixed(2)+'）',v:+40}); }
  else reasons.push({t:'未突破前60日高点（前高 '+priorHigh.toFixed(2)+'，今收 '+lc.toFixed(2)+'）',v:0});
  // 2) 前60日平台紧凑度 +20/+15/+8
  const tb=dk.slice(i-BREAKOUT.TIGHT_N,i);
  const hi=Math.max(...tb.map(d=>d.high)), lo=Math.min(...tb.map(d=>d.low));
  const rangePct=lo>0?(hi-lo)/lo*100:999;
  if(rangePct<=30){ s+=20; reasons.push({t:'60日平台紧凑（振幅 '+rangePct.toFixed(1)+'% ≤30%）',v:+20}); }
  else if(rangePct<=BREAKOUT.MAX_RANGE){ s+=15; reasons.push({t:'60日平台较紧凑（振幅 '+rangePct.toFixed(1)+'% ≤45%）',v:+15}); }
  else if(rangePct<=60){ s+=8; reasons.push({t:'60日振幅偏大（'+rangePct.toFixed(1)+'%，回测要求≤45%）',v:+8}); }
  else reasons.push({t:'60日平台过松（振幅 '+rangePct.toFixed(1)+'% >60%）',v:0});
  // 3) 放量 +20/+16/+8
  const avg20=vols.slice(i-20,i).reduce((a,b)=>a+b,0)/20;
  const vr=avg20>0?vols[i]/avg20:0;
  if(vr>=2){ s+=20; reasons.push({t:'倍量突破（今日量 '+vr.toFixed(2)+'x 20日均量）',v:+20}); }
  else if(vr>=BREAKOUT.VOL_MIN){ s+=16; reasons.push({t:'放量突破（今日量 '+vr.toFixed(2)+'x 20日均量）',v:+16}); }
  else if(vr>=1.2){ s+=8; reasons.push({t:'量能不足（'+vr.toFixed(2)+'x，回测要求≥1.5x）',v:+8}); }
  else reasons.push({t:'未放量（'+vr.toFixed(2)+'x，回测要求≥1.5x）',v:0});
  // 4) 中期趋势：收盘>MA60 且 MA60 20日上行 +20；仅站上MA60 +8
  const ma60=closes.slice(i-BREAKOUT.MA_N+1,i+1).reduce((a,b)=>a+b,0)/BREAKOUT.MA_N;
  const ma60p=closes.slice(i-BREAKOUT.MA_N-BREAKOUT.MA_SLOPE+1,i-BREAKOUT.MA_SLOPE+1).reduce((a,b)=>a+b,0)/BREAKOUT.MA_N;
  const above=lc>ma60, rising=ma60>ma60p;
  if(above&&rising){ s+=20; reasons.push({t:'中期趋势向上（收盘>MA60 且 MA60 20日上行）',v:+20}); }
  else if(above){ s+=8; reasons.push({t:'站上MA60但MA60未上行（回测要求20日上行）',v:+8}); }
  else reasons.push({t:'收盘在MA60下方（趋势不符）',v:0});
  const sig=brk&&rangePct<=BREAKOUT.MAX_RANGE&&vr>=BREAKOUT.VOL_MIN&&above&&rising;
  if(!brk&&s>BREAKOUT.CAP_NOVOl){ reasons.push({t:'未突破前60日高点（主线突破要求当日创60日新高，封顶'+BREAKOUT.CAP_NOVOl+'分）',v:BREAKOUT.CAP_NOVOl-s}); s=BREAKOUT.CAP_NOVOl; }
  else if(!sig&&s>BREAKOUT.CAP_NEAR){ reasons.push({t:'未完全满足突破条件（需：60日新高、振幅≤45%、量≥1.5x、收盘>MA60且MA60上行，封顶'+BREAKOUT.CAP_NEAR+'分）',v:BREAKOUT.CAP_NEAR-s}); s=BREAKOUT.CAP_NEAR; }
  return {score:Math.max(0,Math.min(100,s)),reasons,sig,metrics:{priorHigh,rangePct,volRatio:vr,ma60,ma60p}};
}

// ===== 交易计划：止损价 / 止盈价（依据 strategies/*.md 的止损与盈亏比规则；详情页与选股列表共用）=====
// 策略 → 盈亏比(R 倍数)：B1 ≥3:1；B2 2:1；砖型图 max(+5%, 1.5R)；单针下20 1.5R；
// B3 规则本身"不设固定止盈，不破止损一直拿"（涨了后出现放量阴线减仓50%），这里用 2R 给一个参考止盈价；
// 主线突破：−6% 硬止损，不设固定止盈（用 3R 参考，回测平均赢家 +19%）
const PLAN_KEYS = ['B1', 'B2', 'B3', '砖型图', '单针下20', '主线突破'];
const PLAN_RR = { B1: 3, B2: 2, B3: 2, 砖型图: 1.5, 单针下20: 1.5, 主线突破: 3 };
// 评分挂钩：B1/B2/B3 评分 80~89 目标盈亏比 +0.5R，≥90 +1R（评分越高，目标盈亏比越高）
function planRR(key, score) {
  const base = PLAN_RR[key];
  if (base == null) return null;
  if ((key === 'B1' || key === 'B2' || key === 'B3') && score != null) {
    if (score >= 90) return base + 1;
    if (score >= 80) return base + 0.5;
  }
  return base;
}
function findB2Bar(bars) {
  for (let i = bars.length - 2; i >= Math.max(1, bars.length - 9); i--) {
    const chg = (bars[i].close - bars[i - 1].close) / bars[i - 1].close * 100;
    if (chg >= 4 && bars[i].close >= bars[i].open) return bars[i];
  }
  return null;
}
function calcTradePlan(bars, key, score) {
  if (!bars || bars.length < 2) return null;
  const n = bars.length, t = bars[n - 1], buy = t.close;
  if (!(buy > 0)) return null;
  let stop = t.low, altStop = null, altLabel = '';
  const low10 = Math.min(...bars.slice(-10).map(b => b.low));
  if (key === 'B1') { altStop = low10; altLabel = 'N型结构低点（近10日最低）'; }
  else if (key === 'B2') { stop = low10; altStop = t.low; altLabel = 'B2阳线最低价（按规则不推荐）'; }
  else if (key === 'B3') {
    const b2 = findB2Bar(bars);
    if (b2) { altStop = +((b2.open + b2.close) / 2).toFixed(2); altLabel = 'B2大阳线中间值（' + b2.date + '）'; }
  }
  else if (key === '主线突破') { stop = +(buy * (1 - BREAKOUT.STOP_PCT / 100)).toFixed(2); }
  if (!(stop < buy)) stop = +(buy * 0.97).toFixed(2);
  stop = +stop.toFixed(2);
  if (altStop != null) { altStop = +altStop.toFixed(2); if (altStop >= buy) altStop = null; }
  const risk = buy - stop;
  const rr = planRR(key, score);
  let target = null;
  if (key === '砖型图') target = +Math.max(buy * 1.05, buy + 1.5 * risk).toFixed(2);
  else if (rr) target = +(buy + rr * risk).toFixed(2);
  return { buy, stop, altStop, altLabel, risk, riskPct: risk / buy * 100, target, rr };
}

// ===== 辅助形态（两段行情回测后接入）：B1 多方炮 / 锤子线 / 四分之三阴量线 =====
function detectAuxPatterns(dk){
  const out={dfp:false,hammer:false,yz34:false,b3Half:false};
  const n=dk?dk.length:0; if(n<22) return out;
  const o=dk.map(d=>d.open),c=dk.map(d=>d.close),h=dk.map(d=>d.high),l=dk.map(d=>d.low),v=dk.map(d=>d.vol);
  const i=n-1,p=n-2,p2=n-3;
  const ma20=c.slice(n-20).reduce((a,b)=>a+b,0)/20;
  const rng=h[i]-l[i],body=Math.abs(c[i]-o[i]);
  const upper=h[i]-Math.max(o[i],c[i]),lower=Math.min(o[i],c[i])-l[i];
  // 锤子线（下降趋势）：小实体、下影≥2倍实体、上影很小，且收盘在20日均线下方
  if(rng>0&&body>0&&body<=0.35*rng&&lower>=2*body&&upper<=Math.max(0.15*rng,0.2*body)&&c[i]<ma20) out.hammer=true;
  // 多方炮（允许中间为阴线或十字星、缩量，第三根阳线收盘高于第一根阳线收盘）
  const midBearOrDoji=c[p]<o[p]||Math.abs(c[p]-o[p])<=0.15*(h[p]-l[p]);
  out.dfp=!!(c[p2]>o[p2]&&midBearOrDoji&&c[i]>o[i]&&v[p]<v[p2]&&c[i]>c[p2]);
  // 四分之三阴量线：前一天放量阳线突破前10日平台高，今日收阴且量能为昨日的50%~100%
  const pv20=v.slice(p-20,p).reduce((a,b)=>a+b,0)/20;
  const prevHigh10=Math.max(...h.slice(p-10,p));
  out.yz34=!!(c[p]>o[p]&&pv20>0&&v[p]>=1.5*pv20&&c[p]>prevHigh10&&c[i]<o[i]&&v[i]>0.5*v[p]&&v[i]<1.0*v[p]);
  // B3 小阳缩半量：今日为 0~3% 小阳线，且今日成交量 ≤ 昨日成交量的 50%（相对 B2 大阳线缩半量）
  const chgPct=(c[i]/c[p]-1)*100;
  out.b3Half=!!(c[i]>=o[i]&&chgPct>=0&&chgPct<3&&v[i]<=0.5*v[p]);
  return out;
}

// ===== 主力出货六种方式（templates/stock-pattern-buy/strategies/auxiliary/主力出货的五种方式.md + SKILL.md 一票否决项）=====
// 只用量、价、位置三要素；HIGH → 该股所有策略一票否决 0 分，MEDIUM → 每条 −30 分（全部策略）
// 出货信号解除：之后（不含出货当天）收盘价已站上出货阴线最高点
const DIST = { HIGH_VETO: true, MEDIUM_PEN: 30 };
function detectDistribution(dk){
  const n = dk.length;
  const items = [];
  if (!dk || n < 30) return { items, high: [], medium: [] };
  const ma20v = dk.slice(n-20).reduce((a,d)=>a+d.vol,0)/20;
  if (!(ma20v > 0)) return { items, high: [], medium: [] };
  const isYin = d => d.close < d.open;
  const released = (idx) => idx < n-1 && dk[n-1].close > dk[idx].high;
  const names = {
    1: '方式一：加速后放天量阴线',
    2: '方式二：次高点巨量阴线',
    3: '方式三：连续阶梯放量下跌',
    4: '方式四：双头双放量阴线',
    5: '方式五：顶部绿长红短',
    6: '方式六：高位放量阴线',
  };
  const add = (id, date, detail) => {
    const level = id <= 4 ? 'HIGH' : 'MEDIUM';
    items.push({ id, level, name: names[id], date, detail });
    return level;
  };
  const hi30 = Math.max(...dk.slice(-30).map(d=>d.high));
  const lo30 = Math.min(...dk.slice(-30).map(d=>d.low));
  const hi10 = Math.max(...dk.slice(-10).map(d=>d.high));
  const pos30 = hi30 > lo30 ? (dk[n-1].close - lo30) / (hi30 - lo30) : 0.5;

  // 方式一：加速后放天量阴线 —— 加速（近10日不含今日≥7天上涨，或近10日创30日新高）+ 天量（≥2×MA20 且为近10日最大量）+ 收阴（近10日内）
  let upDays = 0;
  for (let i = n-10; i <= n-2; i++) if (dk[i].close > dk[i-1].close) upDays++;
  const accel = upDays >= 7 || Math.max(...dk.slice(-10).map(d=>d.high)) >= hi30;
  if (accel) {
    for (let i = n-10; i <= n-1; i++) {
      const d = dk[i];
      if (!isYin(d) || d.vol < ma20v*2 || released(i)) continue;
      const maxV10 = Math.max(...dk.slice(Math.max(0,i-9), i+1).map(x=>x.vol));
      if (d.vol >= maxV10) {
        add(1, d.date, d.date + ' 放天量阴线，量 ' + (d.vol/ma20v).toFixed(1) + 'x MA20');
        break;
      }
    }
  }

  // 方式二：次高点巨量阴线 —— 前一天刚创20日新高，次日未新高 + 巨量（≥1.5×MA20 且大于前日）+ 收阴（近10日内）
  for (let j = Math.max(20, n-10); j <= n-1; j++) {
    const prev = dk[j-1], d = dk[j];
    const prevHi20 = Math.max(...dk.slice(j-20, j).map(x=>x.high));
    if (prev.high >= prevHi20 && d.high < prev.high && isYin(d) && d.vol >= ma20v*1.5 && d.vol > prev.vol && !released(j)) {
      add(2, d.date, d.date + ' 创新高次日巨量阴线，量 ' + (d.vol/ma20v).toFixed(1) + 'x MA20');
      break;
    }
  }

  // 方式三：连续阶梯放量下跌 —— 新高后，连续≥3天收盘价逐日下降且成交量逐日放大（连续段结束于近8日内）
  for (let e = n-1; e >= Math.max(1, n-8); e--) {
    let run = 0;
    while (e-run >= 1 && dk[e-run].close < dk[e-run-1].close && dk[e-run].vol > dk[e-run-1].vol) run++;
    if (run < 3) continue;
    const start = e-run+1;
    // 新高之后：30日最高价出现在阶梯开始之前，且距今不超过15日
    const topIdx = n-30 + dk.slice(-30).findIndex(d=>d.high===hi30);
    if (!(topIdx < start && topIdx >= n-15)) continue;
    const runHigh = Math.max(...dk.slice(start, e+1).map(d=>d.high));
    if (released(e) || dk[n-1].close > runHigh) continue;
    add(3, dk[e].date, '连续' + run + '天量增价跌（' + dk[start].date + ' ~ ' + dk[e].date + '）');
    break;
  }

  // 方式四：双头双放量阴线 —— 30日内前20日与后10日两个高点高度相近（第二顶不超过第一顶、差<5%），第二顶收阴且放量明显大于第一顶
  {
    const w1 = dk.slice(n-30, n-10), w2 = dk.slice(n-10);
    const h1 = Math.max(...w1.map(d=>d.high)), h2 = Math.max(...w2.map(d=>d.high));
    const idx1 = n-30 + w1.findIndex(d=>d.high===h1), idx2 = n-10 + w2.findIndex(d=>d.high===h2);
    const d2 = dk[idx2];
    if (h1 > 0 && h2 <= h1*1.02 && h2 >= h1*0.95 && isYin(d2) && d2.vol >= dk[idx1].vol*1.2 && d2.vol >= ma20v*1.3 && !released(idx2)) {
      add(4, d2.date, d2.date + ' 双头放量阴线（顶 ' + h1.toFixed(2) + ' / ' + h2.toFixed(2) + '，量 ' + (d2.vol/ma20v).toFixed(1) + 'x MA20）');
    }
  }

  // 方式五：顶部绿长红短 —— 顶部区域（近10日最高≥近30日最高×0.9）+ 近10日阴线数>阳线数 + 阴线总量>阳线总量 + 阴线实体总跌幅>阳线实体总涨幅
  {
    const recent = dk.slice(-10);
    let yn=0, qn=0, yv=0, qv=0, yc=0, qc=0;
    for (const d of recent) {
      if (!(d.open > 0)) continue;
      const body = Math.abs(d.close - d.open) / d.open * 100;
      if (isYin(d)) { yn++; yv+=d.vol; yc+=body; } else { qn++; qv+=d.vol; qc+=body; }
    }
    if (pos30 > 0.6 && hi10 >= hi30*0.9 && yn > qn && yv > qv && yc > qc) {
      add(5, dk[n-1].date, '近10日阴线' + yn + '天/阳线' + qn + '天，阴线总量放大且跌幅更长');
    }
  }

  // 方式六：高位放量阴线 —— 近30日高位（今日最高≥30日最高×0.95）+ 今日收阴 + 量≥1.3×MA20；与方式一/二/四重复时不计
  {
    const today = dk[n-1];
    const dup = items.some(x => (x.id === 1 || x.id === 2 || x.id === 4) && x.date === today.date);
    if (!dup && today.high >= hi30*0.95 && isYin(today) && today.vol >= ma20v*1.3) {
      add(6, today.date, today.date + ' 高位放量阴线，量 ' + (today.vol/ma20v).toFixed(1) + 'x MA20');
    }
  }

  return { items, high: items.filter(x=>x.level==='HIGH'), medium: items.filter(x=>x.level==='MEDIUM') };
}

// ===== Scoring engine =====
function scoreStock(dk, wk, meta){
  const closes=dk.map(d=>d.close), highs=dk.map(d=>d.high),
        lows=dk.map(d=>d.low), vols=dk.map(d=>d.vol);
  const n=closes.length;
  if(n<60) return null;
  const zxbx=calcZXBX(closes), zxhx=calcZXHX(closes);
  const {J}=calcKDJ(highs,lows,closes);
  const macdAll=calcMACD(closes), difArr=macdAll.dif;
  const lc=closes[n-1], lv=vols[n-1];
  const prevC=closes[n-2], prevV=vols[n-2];
  const chgPct=(lc-prevC)/prevC*100;
  const amplitude=(highs[n-1]-lows[n-1])/lows[n-1]*100;
  const latestJ=J[n-1];
  const whiteAboveYellow=(zxbx[n-1]!=null&&zxhx[n-1]!=null&&zxbx[n-1]>zxhx[n-1]);
  const avg20Vol=vols.slice(n-21,n-1).reduce((a,b)=>a+b,0)/20;
  const volRatio=avg20Vol>0?lv/avg20Vol:1;
  const fvCapVal=meta&&meta.fv!=null&&isFinite(meta.fv)?+meta.fv:null;
  const codeStr=(meta&&meta.code)||'';
  const isST=!!(meta&&meta.st);
  // 原公式「连续2天跌破大哥线不要了」：最近两日收盘都在黄线（知行多空线）下方
  const underYellow2=(idx)=>idx>=1&&zxhx[idx]!=null&&zxhx[idx-1]!=null&&closes[idx]<zxhx[idx]&&closes[idx-1]<zxhx[idx-1];

  // Weekly position
  let weekPos='数据不足';
  if(wk&&wk.length>=20){
    const wc=wk.map(d=>d.close); const wn=wc.length;
    const wzxbx=calcZXBX(wc), wzxhx=calcZXHX(wc);
    const wlc=wc[wn-1];
    if(wlc>wzxbx[wn-1]) weekPos='白线之上';
    else if(wzxhx[wn-1]!=null&&wlc>wzxhx[wn-1]) weekPos='黄线之上';
    else weekPos='黄线之下';
  }

  const reasons=[];
  let score=0;

  // B1 打分函数：可按任意交易日 idx 计算（今日 B1 / 用于 B2 判断的"前一日是否 B1 买点"）
  const opens=dk.map(d=>d.open);
  const evalB1=(idx, wp)=>{
    const reasons=[]; let s=0;
    const j=J[idx];
    const cp=idx>0?(closes[idx]-closes[idx-1])/closes[idx-1]*100:0;
    // 相比昨天放量下跌：今日量 > 昨日量 且 今日收跌；例外 = 股价在黄白线之间且离黄线更近
    const prevVol=idx>0?vols[idx-1]:null;
    const volUpVsPrev=prevVol!=null&&vols[idx]>prevVol;
    const zxW=zxbx[idx], zxY=zxhx[idx], px=closes[idx];
    const betweenWY=zxW!=null&&zxY!=null&&px>Math.min(zxW,zxY)&&px<Math.max(zxW,zxY);
    const nearYellow=betweenWY&&Math.abs(px-zxY)<Math.abs(px-zxW);
    const volDownVsPrev=idx>0&&volUpVsPrev&&cp<0;
    const volDownCap=volDownVsPrev&&!nearYellow;
    const volDownExc=volDownVsPrev&&nearYellow;
    // 教训（2026-12-17 常山北明）+ 近半年回测：J 深度超跌（<−10）不是好买点（反弹不确定），只给 +5
    if(j<-10){s+=5;reasons.push({t:'J值<-10深度超跌('+j.toFixed(1)+(cp<=-5?', 当日'+cp.toFixed(1)+'%':'')+')·超跌≠止跌',v:+5});}
    else if(j<0){
      if(cp<=-5){s+=5;reasons.push({t:'J值为负但当日仍大跌('+j.toFixed(1)+', '+cp.toFixed(1)+'%)·超跌未止跌',v:+5});}
      else{s+=13;reasons.push({t:'J值为负('+j.toFixed(1)+')',v:+13});}
    }
    else if(j<10){s+=13;reasons.push({t:'J值<10('+j.toFixed(1)+')',v:+13});}
    else if(j<=13){s+=8;reasons.push({t:'J值10-13('+j.toFixed(1)+')',v:+8});}
    else if(j<=15){s-=5;reasons.push({t:'J值13-15('+j.toFixed(1)+')',v:-5});}
    else{s-=15;reasons.push({t:'J值>15('+j.toFixed(1)+')',v:-15});}
    const maxV=Math.max(...vols.slice(Math.max(0,idx-20), idx));
    const sr=maxV>0?vols[idx]/maxV:1;
    // 2026-06~12 回测：极致缩量(<1/3) 常是无人承接，次日反而偏弱；温和缩量(50%~70%)最好
    if(sr<0.33){s+=8;reasons.push({t:'极致缩量('+Math.round(sr*100)+'%)·过缩防无承接',v:+8});}
    else if(sr<0.5){s+=12;reasons.push({t:'明显缩量('+Math.round(sr*100)+'%)',v:+12});}
    else if(sr<0.7){s+=15;reasons.push({t:'温和缩量('+Math.round(sr*100)+'%)',v:+15});}
    else{s-=10;reasons.push({t:'未缩量('+Math.round(sr*100)+'%)',v:-10});}
    const amp=(highs[idx]-lows[idx])/lows[idx]*100;
    if(amp<=7){s+=12;reasons.push({t:'振幅≤7%('+amp.toFixed(1)+'%)',v:+12});}
    else{s-=10;reasons.push({t:'振幅>7%('+amp.toFixed(1)+'%)',v:-10});}
    if(cp>=-1.2&&cp<=1.8){s+=12;reasons.push({t:'涨幅在区间内('+cp.toFixed(1)+'%)',v:+12});}
    else if(cp>=-2&&cp<-1.2){s+=4;reasons.push({t:'涨幅-2~-1.2%偏弱('+cp.toFixed(1)+'%，原公式要求>-1.2%)',v:+4});}
    else{s-=10;reasons.push({t:'涨幅超出区间('+cp.toFixed(1)+'%)',v:-10});}
    const way=zxbx[idx]!=null&&zxhx[idx]!=null&&zxbx[idx]>zxhx[idx];
    if(way){s+=8;reasons.push({t:'白线>黄线',v:+8});}
    else{s-=10;reasons.push({t:'白线<黄线',v:-10});}
    if(j<-10&&zxbx[idx]!=null&&closes[idx]<zxbx[idx]) reasons.push({t:'J超跌且在日线白线下方（白线不是支撑，忌接飞刀）',v:0});
    if(wp==='白线之上'){s+=15;reasons.push({t:'周线白线之上',v:+15});}
    else if(wp==='黄线之上'){s+=8;reasons.push({t:'周线黄线之上',v:+8});}
    else if(wp==='黄线之下'){s-=10;reasons.push({t:'周线黄线之下',v:-10});}
    // 前 5 个交易日出现放量大阴线（实体跌幅≥3% 且量>20日均量×1.5）→ 一票否决
    const av20=vols.slice(idx-20, idx).reduce((a,b)=>a+b,0)/20;
    let vetoed=false;
    for(let k=Math.max(1,idx-5); k<=idx-1; k++){
      const bodyPct=(closes[k]/opens[k]-1)*100;
      if(bodyPct<=B1_VETO_BODY&&vols[k]>av20*1.5){ vetoed=true; break; }
    }
    if(vetoed){ s=-999; reasons.push({t:'近期出现放量大阴线(实体跌≥3%)(一票否决)',v:-999}); }
    if(!vetoed && underYellow2(idx)){ vetoed=true; s=-999; reasons.push({t:'连续2日收盘跌破黄线（大哥线，原公式排除）(一票否决)',v:-999}); }
    // B1 硬门槛（v55 用户要求）：MACD DIF 必须在 0 轴上方（DIF>0）；其余 MACD 金叉空/顶背离仍只扣分
    if(!vetoed && !(difArr[idx] > 0)){ vetoed=true; s=-999; reasons.push({t:'MACD DIF≤0（在0轴下方，'+(difArr[idx]!=null?difArr[idx].toFixed(3):'-')+'；B1要求DIF>0，硬门槛）(一票否决)',v:-999}); }
    return { score:vetoed?0:Math.max(0,Math.min(100,s)), vetoed, reasons, j, volDownCap, volDownExc };
  };

  // --- B1 score (100pt scale) ---
  const b1cur=evalB1(n-1, weekPos);
  const b1reasons=b1cur.reasons;
  const b1Vetoed=b1cur.vetoed;
  let b1Final=b1cur.score;

  // B2 打分函数：可按任意交易日 idx 计算（当前 B2 评分 / B3 判断“昨日是否为有效 B2 票”）
  const evalB2=(idx, wp)=>{
    const rs=[]; let s=0;
    const isY=closes[idx]>=opens[idx];
    const cp=idx>0?(closes[idx]-closes[idx-1])/closes[idx-1]*100:0;
    const lvI=vols[idx], prevVI=idx>0?vols[idx-1]:0;
    const avg20I=idx>=20?vols.slice(idx-20,idx).reduce((a,b)=>a+b,0)/20:(idx>0?vols.slice(0,idx).reduce((a,b)=>a+b,0)/Math.max(1,idx):1);
    const vrI=avg20I>0?lvI/avg20I:1;
    const jI=J[idx], prevJI=idx>=1?J[idx-1]:null;
    const wAbove=zxbx[idx]!=null&&zxhx[idx]!=null&&zxbx[idx]>zxhx[idx];
    const prevB1=idx>=2?evalB1(idx-1, wp):{score:0,vetoed:true,j:null};
    const prevB1Valid=idx>=2 && !prevB1.vetoed && prevB1.j<B12.B1_SOFT_J && prevB1.score>=B12.PREV_B1_MIN;
    const core=idx>=1 && isY && cp>=B12.B2_MIN_GAIN && prevB1Valid;
    if(core){s+=30;rs.push({t:'B1次日阳线涨幅≥'+B12.B2_MIN_GAIN+'%('+cp.toFixed(1)+'%)',v:+30});}
    else if(isY&&cp>=B12.B2_MIN_GAIN){s+=12;rs.push({t:'阳线涨幅≥'+B12.B2_MIN_GAIN+'%但前一日非B1买点('+cp.toFixed(1)+'%)',v:+12});}
    else if(isY&&cp>=2){s+=10;rs.push({t:'阳线涨幅2-'+B12.B2_MIN_GAIN+'%('+cp.toFixed(1)+'%)',v:+10});}
    else{s-=20;rs.push({t:'未出现有效B2阳线',v:-20});}
    if(vrI>=2){s+=18;rs.push({t:'倍量柱('+vrI.toFixed(1)+'x)',v:+18});}
    else if(vrI>=1.5){s+=12;rs.push({t:'放量('+vrI.toFixed(1)+'x)',v:+12});}
    else if(vrI>1){rs.push({t:'量能略放量/持平('+vrI.toFixed(1)+'x，不加不减)',v:0});}
    else{s-=15;rs.push({t:'未放量('+vrI.toFixed(1)+'x)',v:-15});}
    // 原公式 C1：今日成交量 ≥ 昨日 × 1.1
    if(prevVI>0&&lvI>=prevVI*1.1){s+=6;rs.push({t:'今日量≥昨日1.1倍（原公式）('+(lvI/prevVI).toFixed(2)+'x)',v:+6});}
    else{s-=6;rs.push({t:'今日量不足昨日1.1倍（原公式要求）('+(prevVI>0?(lvI/prevVI).toFixed(2):'-')+'x)',v:-6});}
    if(jI<55){s+=12;rs.push({t:'J值<55('+jI.toFixed(1)+')',v:+12});}
    else{s-=10;rs.push({t:'J值≥55('+jI.toFixed(1)+')',v:-10});}
    // 原公式 C2：今日 J 值 > 昨日 J 值
    if(prevJI!=null&&jI>prevJI){s+=8;rs.push({t:'J值向上（今'+jI.toFixed(1)+' > 昨'+prevJI.toFixed(1)+'，原公式）',v:+8});}
    else if(prevJI!=null){s-=8;rs.push({t:'J值未向上（今'+jI.toFixed(1)+' ≤ 昨'+prevJI.toFixed(1)+'，原公式要求上升）',v:-8});}
    // 原公式 C6：上影线 < 总波幅 30%
    const rngI=highs[idx]-lows[idx];
    const upperI=(highs[idx]-Math.max(closes[idx],opens[idx]))/(rngI+0.01);
    if(upperI<0.3){s+=13;rs.push({t:'上影线<总波幅30%（原公式）',v:+13});}
    else if(upperI>0.5){s-=10;rs.push({t:'上影线过长（≥总波幅50%）',v:-10});}
    if(wAbove){s+=10;rs.push({t:'白线>黄线',v:+10});}
    else{s-=10;rs.push({t:'白线<黄线',v:-10});}
    if(wp==='白线之上'){s+=10;rs.push({t:'周线白线之上',v:+10});}
    else if(wp==='黄线之上'){s+=5;rs.push({t:'周线黄线之上',v:+5});}
    if(prevB1Valid){s+=10;rs.push({t:'前一日为B1买点('+prevB1.score+'分, J='+prevB1.j.toFixed(1)+')',v:+10});}
    else{
      const why=idx<2?'数据不足':(prevB1.vetoed?'放量大阴线/连续2日破黄线否决':(prevB1.j>=B12.B1_SOFT_J?'J='+prevB1.j.toFixed(1)+'≥'+B12.B1_SOFT_J:'得分'+prevB1.score));
      s-=10;rs.push({t:'前一日非B1买点('+why+')',v:-10});
    }
    return { raw:Math.max(0,Math.min(100,s)), core, reasons:rs, isYang:isY };
  };

  // --- B2 score ---
  const b2ev=evalB2(n-1, weekPos);
  const isYang=b2ev.isYang;
  const b2Core=b2ev.core;
  const b2reasons=b2ev.reasons;
  let b2Final=b2ev.raw;

  // --- B3 score ---（严格按原公式：昨日必须是放量阳线 B2OK，且今日满足 B3_P1 或 B3_P2，否则不是 B3）
  let b3=0, b3reasons=[], b3Vetoed=false, b3P2=false;
  // 原公式 B2OK（昨日）：Y1 昨收>昨开（阳线）；Y2 昨日阳线实体/全天振幅>45%；Y3 昨日量>前日量×1.4（放量）
  const yO=opens[n-2], yC=closes[n-2], yH=highs[n-2], yL=lows[n-2];
  const yBodyRatio=(yC-yO)/(yH-yL+0.01);
  const yVolRatio=(n>=3&&vols[n-3]>0)?vols[n-2]/vols[n-3]:0;
  const yB2OK=n>=3 && yC>yO && yBodyRatio>0.45 && vols[n-2]>vols[n-3]*1.4;
  // 原公式 B3_P1 / B3_P2（今日）
  const todayRange=highs[n-1]-lows[n-1];
  const todayBodyRatio=(lc-dk[n-1].open)/(todayRange+0.01);
  const prevRatio=prevV>0?lv/prevV:0;
  const fAmp=todayRange/prevC*100;
  const ampLine=(/^(30|68|8|4)/.test(codeStr))?6:4;
  const p1=lc>dk[n-1].open && lc>prevC*1.001 && todayBodyRatio<0.35 && prevRatio>0.25 && prevRatio<1.2 && Math.abs(chgPct)<5 && lows[n-1]>yO+(yC-yO)*0.2 && fAmp<7;
  const p2=lc/prevC>=0.98 && lc/prevC<=1.018 && prevRatio>=0.45 && prevRatio<=0.55 && fAmp<ampLine;
  const b3OK=p1||p2;
  b3P2=!!p2;
  // B3 硬门槛（v57 用户要求）：昨日必须本身是有效 B2 票（B1次日阳线涨幅≥3.8% 的核心成立，且昨日 B2 基础评分≥60）
  const yB2=evalB2(n-2, weekPos);
  let yB2Score=yB2.core?yB2.raw:Math.min(yB2.raw,B12.CAP);
  if(yB2.core){
    const ySlice=dk.slice(0,n-1);
    const yMs=macdSignals(ySlice);
    if(yMs) yB2Score=Math.max(0,Math.min(100,yB2Score+yMs.adj));
    const yAux=detectAuxPatterns(ySlice);
    if(yAux.yz34) yB2Score=Math.max(0,yB2Score-5);
    if(fvCapVal!=null && fvCapVal<50 && yB2Score>75) yB2Score=75;
    const yDist=detectDistribution(ySlice);
    if(yDist.high.length) yB2Score=0;
    else if(yDist.medium.length) yB2Score=Math.max(0,yB2Score-yDist.medium.length*DIST.MEDIUM_PEN);
  }
  const yB2Pass=!!(yB2.core && yB2Score>=60);
  if(underYellow2(n-1)){ b3Vetoed=true; b3reasons.push({t:'连续2日收盘跌破黄线（大哥线，原公式排除）(一票否决)',v:-999}); }
  if(isST){ b3Vetoed=true; b3reasons.push({t:'ST/*ST（原公式排除）(一票否决)',v:-999}); }
  if(!yB2OK){
    b3Vetoed=true;
    b3reasons.push({t:'昨日非放量阳线B2（原公式B2OK要求昨收>昨开、实体>45%波幅、量>前日1.4倍；实际'+(yC>yO?'阳线':'非阳线')+'，实体'+(yBodyRatio*100).toFixed(0)+'%，量'+yVolRatio.toFixed(2)+'x）(B3硬门槛)',v:-999});
  }
  if(!yB2Pass){
    b3Vetoed=true;
    b3reasons.push({t:'昨日不是有效B2票（需前一日B1有效+昨日阳线涨幅≥3.8%，且昨日B2评分≥60；实际昨日B2='+Math.round(yB2Score)+'分'+(yB2.core?'，核心成立但评分不足':'，核心不成立')+'）(B3硬门槛)',v:-999});
  }
  if(!b3OK){
    b3Vetoed=true;
    b3reasons.push({t:'今日未满足B3原公式形态P1/P2（P1小阳/小十字+量0.25~1.2×昨日+低点不破昨阳20%+振幅<7%；P2涨幅-2~+1.8%+量0.45~0.55×昨日+振幅<'+ampLine+'%）(B3硬门槛)',v:-999});
  }
  if(!b3Vetoed){
    if(isYang&&chgPct>=0&&chgPct<3){b3+=25;b3reasons.push({t:'B3小阳线('+chgPct.toFixed(1)+'%)',v:+25});}
    if(volRatio<0.8){b3+=20;b3reasons.push({t:'B3缩量('+volRatio.toFixed(1)+'x)',v:+20});}
    else{b3-=10;b3reasons.push({t:'B3未缩量('+volRatio.toFixed(1)+'x)',v:-10});}
    if(whiteAboveYellow){b3+=20;b3reasons.push({t:'白线>黄线',v:+20});}
    b3+=20;b3reasons.push({t:'昨日B2有效（放量阳线：实体'+Math.round(yBodyRatio*100)+'%>45%、量'+yVolRatio.toFixed(2)+'x>前日1.4x；昨日B2评分'+Math.round(yB2Score)+'）',v:+20});
    if(latestJ<55&&latestJ>13){b3+=15;b3reasons.push({t:'J值回归('+latestJ.toFixed(1)+')',v:+15});}
    if(weekPos==='白线之上'){b3+=10;b3reasons.push({t:'周线白线之上',v:+10});}
    else if(weekPos==='黄线之上'){b3+=5;}
    // 原公式 B1OK：2日前收盘为近10日最低，且昨日J拐头向上
    if(n>=12){
      const refIdx=n-3; let min10=Infinity;
      for(let k=refIdx-9;k<=refIdx;k++) min10=Math.min(min10,closes[k]);
      if(closes[refIdx]<=min10+1e-9 && J[n-2]>J[n-3]){b3+=5;b3reasons.push({t:'前日回踩10日低点且昨日J拐头向上（原公式B1OK）',v:+5});}
    }
    // 原公式 B3OK（硬门槛已满足，这里给出原因与 +8）
    b3+=8;b3reasons.push({t:'B3原公式形态'+(p1?'P1':'P2')+'（'+(p1?'小阳/小十字+量0.25~1.2×昨日+低点不破昨阳20%+振幅<7%':'涨幅-2~+1.8%+量0.45~0.55×昨日+振幅<'+ampLine+'%')+'）',v:+8});
  }
  let b3Final=b3Vetoed?0:Math.max(0,Math.min(100,b3));

  // --- Brick chart score ---
  const brick=calcBrick(closes,highs,lows);
  let brickS=0, brickR=[], brickXG=false;
  const bn=brick.length;
  if(bn>=3){
    const bNow=brick[bn-1], bPrev=brick[bn-2], bPrev2=brick[bn-3];
    const isRedNow=bNow>bPrev, wasPrevRed=bPrev>bPrev2;
    const greenToRed=isRedNow&&!wasPrevRed;
    const rise=Math.abs(bNow-bPrev), prevFall=Math.abs(bPrev-bPrev2);
    const strongRed=prevFall>0&&rise>=(2/3)*prevFall;
    if(greenToRed&&strongRed){brickS+=30;brickR.push({t:'绿转强红XG信号触发',v:+30});brickXG=true;}
    else if(greenToRed){brickS+=15;brickR.push({t:'绿转红(强度不足)',v:+15});}
    else if(isRedNow){brickS+=10;brickR.push({t:'红砖延续',v:+10});}
    else{brickS-=20;brickR.push({t:'绿砖中/未转红',v:-20});}
  }
  if(zxhx[n-1]!=null&&lc>zxhx[n-1]){brickS+=25;brickR.push({t:'股价在黄线上方',v:+25});}
  else{brickS=-100;brickR.push({t:'股价在黄线下方(一票否决)',v:-100});}
  if(volRatio>=1.5){brickS+=15;brickR.push({t:'转红放量('+volRatio.toFixed(1)+'x)',v:+15});}
  // MA排列
  const ma5=sma(closes,5)[n-1], ma10=sma(closes,10)[n-1], ma20=sma(closes,20)[n-1];
  if(ma5&&ma10&&ma20&&ma5>ma10&&ma10>ma20){brickS+=15;brickR.push({t:'均线多头排列',v:+15});}
  else if(ma5&&ma10&&ma5<ma10){brickS-=10;brickR.push({t:'均线非多头排列',v:-10});}
  if(weekPos==='白线之上'){brickS+=15;brickR.push({t:'周线白线之上',v:+15});}
  let brickFinal=Math.max(0,Math.min(100,brickS));
  if(!brickXG && brickFinal>70){brickR.push({t:'未出现绿转强红XG（原公式要求）封顶70分',v:70-brickFinal});brickFinal=70;}
  if(latestJ>=55 && brickFinal>60){brickR.push({t:'J值≥55（原公式要求J<55，J='+latestJ.toFixed(1)+'）封顶60分',v:60-brickFinal});brickFinal=60;}
  if(fvCapVal!=null && fvCapVal<80 && brickFinal>75){brickR.push({t:'流通市值<80亿（原公式总市值≥80亿，按流通市值近似）封顶75分',v:75-brickFinal});brickFinal=75;}

  // --- Single Needle (单针下20/30) ---
  const wash=calcWashout(closes,lows);
  const shortV=wash.short[n-1], longV=wash.long_[n-1];
  let needleS=0, needleR=[], needleVetoed=false;
  // 原公式：连续2天跌破大哥线（黄线）不要了
  if(underYellow2(n-1)){needleVetoed=true; needleS=-100; needleR.push({t:'连续2日收盘跌破黄线（大哥线，原公式排除）(一票否决)',v:-100});}
  // Trend (25pt)
  if(ma5&&ma10&&ma20&&ma5>ma10&&ma10>ma20){needleS+=25;needleR.push({t:'上升趋势(均线多头)',v:+25});}
  else if(ma5&&ma10&&ma5<ma10){needleVetoed=true; needleS=-100; needleR.push({t:'下跌趋势(一票否决)',v:-100});}
  // 散户线 (25pt)
  if(shortV<=20){needleS+=25;needleR.push({t:'散户线≤20('+shortV.toFixed(1)+')',v:+25});}
  else if(shortV<=30){needleS+=15;needleR.push({t:'散户线20-30('+shortV.toFixed(1)+')',v:+15});}
  else{needleS-=20;needleR.push({t:'散户线>30('+shortV.toFixed(1)+')',v:-20});}
  // 机构线 (25pt)
  if(longV>=80){needleS+=25;needleR.push({t:'机构线≥80('+longV.toFixed(1)+')',v:+25});}
  else if(longV>=70){needleS+=10;needleR.push({t:'机构线70-80('+longV.toFixed(1)+')',v:+10});}
  else if(longV<60){needleVetoed=true; needleS=-100; needleR.push({t:'机构线<60(一票否决)',v:-100});}
  else{needleS-=15;needleR.push({t:'机构线60-70('+longV.toFixed(1)+')',v:-15});}
  // 原公式「严格单V」：长期≥70 且 短期≤30（本应用阈值 3/21 日）
  if(longV>=70&&shortV<=30){needleS+=5;needleR.push({t:'严格单V成立（长期≥70且短期≤30，原公式）',v:+5});}
  // Vol shrink (15pt)
  if(volRatio<0.5){needleS+=15;needleR.push({t:'明显缩量下跌',v:+15});}
  else if(volRatio<0.8){needleS+=8;needleR.push({t:'温和缩量',v:+8});}
  else if(volRatio>1.5&&chgPct<0){needleS-=15;needleR.push({t:'放量下跌',v:-15});}
  // 深V
  const lowerShadow=lows[n-1]-Math.min(lc,dk[n-1].open);
  if(lowerShadow>Math.abs(lc-dk[n-1].open)){needleS+=10;needleR.push({t:'深V下影线',v:+10});}
  if(weekPos==='白线之上'){needleS+=10;needleR.push({t:'周线白线之上',v:+10});}
  let needleFinal=needleVetoed?0:Math.max(0,Math.min(100,needleS));

  // --- 主线突破（高盈亏比）：纯量价评分，不叠加 MACD / 资金筹码 / AMV 加减分；AMV5日门控由 amv.mjs 执行 ---
  const bo=evalBreakout(dk);
  let breakFinal=bo.score;
  const breakR=bo.reasons;

  // --- MACD 辅助打分：只作用于 B1/B2/B3（砖型图/单针下20 有自己的否决项，不叠加）---
  // 一票否决的策略保持 0 分；加分后封顶 100。MACD 明细单独放在 macdReasons，由页面拼到 B1/B2/B3 卡片里
  const ms=macdSignals(dk);
  const macdAdj=ms?ms.adj:0;
  const macdReasons=ms?ms.sig.map(x=>({t:x.label,v:x.v})):[];
  if(ms&&ms.sig.length){
    const ap=(fin,vetoed)=>vetoed?0:Math.max(0,Math.min(100,fin+macdAdj));
    b1Final=ap(b1Final,b1Vetoed); b2Final=ap(b2Final,false); b3Final=ap(b3Final,b3Vetoed);
  }

  // --- 回测复核（两段行情 IS 2026-06-18~12-18 + OOS 2025-12-01~2026-06-17）：只保留 B3 流通市值<100亿 −5；
  //     成交额≥10亿扣分与流通市值≥1000亿加分在牛市样本外失效/反向，已取消；B3 非小阳线封顶 70 ---
  const fv=meta&&meta.fv!=null&&isFinite(meta.fv)?+meta.fv:null;
  const adjBk=(reasons,fin,vetoed,strategy)=>{
    if(vetoed) return fin;
    let dlt=0;
    if(strategy==='B3'&&fv!=null&&fv<100){dlt-=5;reasons.push({t:'流通市值<100亿（B3 两段回测均偏弱）',v:-5});}
    return Math.max(0,Math.min(100,fin+dlt));
  };
  b1Final=adjBk(b1reasons,b1Final,b1Vetoed,'B1');
  b3Final=adjBk(b3reasons,b3Final,b3Vetoed,'B3');
  if(!b3Vetoed && !b3P2 && !(isYang&&chgPct>=0&&chgPct<3)&&b3Final>70){
    b3reasons.push({t:'非小阳线（B3要求0~3%小阳线，回测大涨/阴线偏弱，封顶70分）',v:70-b3Final});
    b3Final=70;
  }

  // --- 辅助形态（auxiliary 文档；两段行情回测后仅保留两项）：只影响对应策略，封顶/出货扣分在之后继续生效 ---
  const aux=detectAuxPatterns(dk);
  const addAux=(reasons,fin,delta,label)=>{ if(!delta) return fin; reasons.push({t:label,v:delta}); return Math.max(0,Math.min(100,fin+delta)); };
  if(!b1Vetoed){
    // B1 多方炮：B1 分数≥65 时 +5（回测两段次日超额均正）
    if(aux.dfp&&latestJ<B12.B1_SOFT_J&&b1Final>=65) b1Final=addAux(b1reasons,b1Final,5,'B1多方炮（两阳夹一阴/十字星缩量·回测次日偏强）');
    // 锤子线：文档原意是看涨确认，但两段回测均偏弱；B1 仅在 J<10 时作风险扣分
    if(aux.hammer&&latestJ<10) b1Final=addAux(b1reasons,b1Final,-5,'锤子线（下降趋势长下影·回测次日偏弱）');
    // 四分之三阴量线：突破平台次日阴线+50%~100%量，突破失败风险
    if(aux.yz34) b1Final=addAux(b1reasons,b1Final,-5,'四分之三阴量线（前日放量突破平台，今日阴线+50%~100%量）风险');
  }
  if(aux.yz34){
    b2Final=addAux(b2reasons,b2Final,-5,'四分之三阴量线（前日放量突破平台，今日阴线+50%~100%量）风险');
    if(!b3Vetoed) b3Final=addAux(b3reasons,b3Final,-5,'四分之三阴量线（前日放量突破平台，今日阴线+50%~100%量）风险');
  }
  if(!b3Vetoed && aux.hammer) b3Final=addAux(b3reasons,b3Final,-5,'锤子线（下降趋势长下影·回测次日偏弱）');
  // B3 小阳缩半量（今日量≤昨日50%）：两段行情次日/5日超额均优于普通小阳，+5
  if(!b3Vetoed && aux.b3Half) b3Final=addAux(b3reasons,b3Final,5,'B3小阳缩半量（今日量≤昨日50%·两段回测偏强）');

  // --- 原公式市值门槛（FINANCE(41) 总市值；本应用仅有流通市值 fv，按不足阈值封顶 75 分近似） ---
  if(!b1Vetoed && fvCapVal!=null && fvCapVal<50 && b1Final>75){ b1reasons.push({t:'流通市值<50亿（原公式总市值≥50亿，按流通市值近似）封顶75分',v:75-b1Final}); b1Final=75; }
  if(fvCapVal!=null && fvCapVal<50 && b2Final>75){ b2reasons.push({t:'流通市值<50亿（原公式总市值≥50亿，按流通市值近似）封顶75分',v:75-b2Final}); b2Final=75; }

  // --- 经验门槛：高分 B1 必须 J<10；J 10~20 观察区封顶 75；J≥20 封顶 35；非 B1 次日+≥3.8% 的 B2 封顶 35 ---
  // CAP=35 低于默认筛选线 60（后续资金筹码最多 +23 也到不了 60）；J_CAP=75 低于高分线 80
  if(!b1Vetoed && latestJ>=B12.B1_MAX_J){
    const cap = latestJ < B12.B1_SOFT_J ? B12.J_CAP : B12.CAP;
    if(b1Final>cap){
      const lbl = latestJ < B12.B1_SOFT_J
        ? 'J值10~20（高分B1要求J<10，封顶'+B12.J_CAP+'分）'
        : 'J值≥20（超出B1范围，封顶'+B12.CAP+'分）';
      b1reasons.push({t:lbl,v:cap-b1Final});
      b1Final=cap;
    }
  }
  // B1 相比昨天放量下跌（非黄白线间靠近黄线）→ 封顶 75 分，进不了高分；黄白线间靠近黄线例外不封顶
  {
    const volPrevRatio = n>1 && vols[n-2]>0 ? vols[n-1]/vols[n-2] : null;
    const volTxt = volPrevRatio!=null ? '量 '+volPrevRatio.toFixed(2)+'x' : '放量';
    if(!b1Vetoed && b1Final>0 && b1cur.volDownCap){
      if(b1Final>B1_VOL_DOWN_CAP){
        b1reasons.push({t:'相比昨日放量下跌（'+volTxt+'，'+chgPct.toFixed(1)+'%）且不在黄白线之间靠近黄线 → B1封顶'+B1_VOL_DOWN_CAP+'分',v:B1_VOL_DOWN_CAP-b1Final});
        b1Final=B1_VOL_DOWN_CAP;
      } else {
        b1reasons.push({t:'相比昨日放量下跌（'+volTxt+'，'+chgPct.toFixed(1)+'%）且不在黄白线之间靠近黄线 → B1封顶'+B1_VOL_DOWN_CAP+'分（当前未超）',v:0});
      }
    } else if(!b1Vetoed && b1Final>0 && b1cur.volDownExc){
      b1reasons.push({t:'相比昨日放量下跌（'+volTxt+'，'+chgPct.toFixed(1)+'%），但股价在黄白线之间且更靠近黄线 → 例外不封顶',v:0});
    }
  }
  if(!b2Core && b2Final>B12.CAP){
    b2reasons.push({t:'非B1次日+涨幅≥'+B12.B2_MIN_GAIN+'%（封顶'+B12.CAP+'分）',v:B12.CAP-b2Final});
    b2Final=B12.CAP;
  }

  // --- 主力出货六种方式：HIGH 一票否决（全部策略 0 分）；MEDIUM 每条 −30（全部策略，叠加封底 0）---
  // 主线突破为纯量价评分，也适用主力出货扣分（日线形态风险）
  const dist=detectDistribution(dk);
  const distVeto=dist.high.length>0;
  const distMed=dist.medium.length;
  const distItems=dist.items;
  const distReasons=distItems.map(x=>({t:x.name+'（'+(x.level==='HIGH'?'一票否决':'−'+DIST.MEDIUM_PEN)+'）',v:x.level==='HIGH'?-999:-DIST.MEDIUM_PEN}));
  if (distItems.length){
    const dp=(fin)=>distVeto?0:Math.max(0,Math.min(100,fin-distMed*DIST.MEDIUM_PEN));
    b1Final=distVeto?0:(b1Vetoed?0:dp(b1Final));
    b2Final=dp(b2Final); b3Final=dp(b3Final); brickFinal=dp(brickFinal); needleFinal=dp(needleFinal); breakFinal=dp(breakFinal);
    for (const rs of [b1reasons,b2reasons,b3reasons,brickR,needleR,breakR]) for (const r of distReasons) rs.push(r);
  }

  // Best strategy
  const scores={B1:b1Final,B2:b2Final,B3:b3Final,砖型图:brickFinal,单针下20:needleFinal,主线突破:breakFinal};
  const best=Object.entries(scores).sort((a,b)=>b[1]-a[1])[0];

  return {
    code:'', name:'', price:lc, chg:chgPct,
    scores, bestStrategy:best[0], bestScore:best[1],
    weekPos, whiteAboveYellow, latestJ,volRatio, macdAdj, macdReasons,
    b1VolDownCap: b1cur.volDownCap, b1VolDownExc: b1cur.volDownExc,
    distVeto, distMed, distItems,
    details:{
      B1:{score:b1Final,reasons:b1reasons},
      B2:{score:b2Final,reasons:b2reasons},
      B3:{score:b3Final,reasons:b3reasons},
      砖型图:{score:brickFinal,reasons:brickR},
      单针下20:{score:needleFinal,reasons:needleR},
      主线突破:{score:breakFinal,reasons:breakR}
    }
  };
}

// ===== 形态向量：用于"经典图相似度"与"踩坑记忆" =====
// 取最后 len 根K线：p=收盘价在窗口高低区间内的位置(0-100)，v=成交量/窗口均量×10(截断0-99)
function shapeSignature(bars, len = 20) {
  const n = bars.length;
  if (n < len) return null;
  const w = bars.slice(n - len);
  let lo = Infinity, hi = -Infinity;
  for (const b of w) { if (b.low < lo) lo = b.low; if (b.high > hi) hi = b.high; }
  const rng = hi - lo || 1;
  const p = w.map(b => Math.max(0, Math.min(100, Math.round((b.close - lo) / rng * 100))));
  const avgV = w.reduce((a, b) => a + b.vol, 0) / len || 1;
  const v = w.map(b => Math.max(0, Math.min(99, Math.round(b.vol / avgV * 10))));
  return { p, v };
}
const hx2 = x => x.toString(16).padStart(2, '0');
function encodeShape(sig) {
  if (!sig) return '';
  return sig.p.map(hx2).join('') + ':' + sig.v.map(hx2).join('');
}
function decodeShape(str) {
  if (!str) return null;
  const parts = String(str).split(':');
  if (parts.length !== 2 || !parts[0]) return null;
  const p = [], v = [];
  for (let i = 0; i + 1 < parts[0].length; i += 2) p.push(parseInt(parts[0].substr(i, 2), 16));
  for (let i = 0; i + 1 < parts[1].length; i += 2) v.push(parseInt(parts[1].substr(i, 2), 16));
  return { p, v };
}
// 相似度 0~1：价格路径相关(45%) + 路径误差(25%) + 量能节奏相关(30%)
function shapeSimilarity(a, b) {
  if (!a || !b || !a.p || !b.p || a.p.length !== b.p.length || !a.p.length) return 0;
  const corr = (x, y) => {
    const n = x.length; let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
    mx /= n; my /= n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    return (sxx && syy) ? sxy / Math.sqrt(sxx * syy) : 0;
  };
  const cp = corr(a.p, b.p), cv = corr(a.v, b.v);
  let se = 0;
  for (let i = 0; i < a.p.length; i++) se += (a.p[i] - b.p[i]) ** 2;
  const rmse = Math.sqrt(se / a.p.length);
  const sim = 0.45 * (cp + 1) / 2 + 0.25 * Math.max(0, 1 - rmse / 45) + 0.30 * (cv + 1) / 2;
  return Math.round(1000 * Math.max(0, Math.min(1, sim))) / 1000;
}

if (typeof module !== 'undefined') module.exports = { scoreStock, evalBreakout, BREAKOUT, macdSignals, calcMACD, turnoverRisk, TURN, fundAdjust, FUND, amvAdjust, AMV_ADJ, detectDistribution, DIST, detectAuxPatterns, calcTradePlan, planRR, PLAN_KEYS, PLAN_RR, findB2Bar, shapeSignature, encodeShape, decodeShape, shapeSimilarity };
