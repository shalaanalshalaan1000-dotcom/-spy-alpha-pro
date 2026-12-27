import {validTrendContinuation,continuationImageSupport} from './ict-trend-continuation.js';
import {buildMonth3Sponsorship} from './ict-month3-sponsorship.js';
import { analyzeGoldSignal as analyzeClassicModel } from './gold-signal-model.js';
import { analyzeGoldSignal as analyzeIctModel } from './gold-ict-swing-model.js';
import { detectImportantCandles } from './important-candles.js';
import { analyzeGoldChartPatterns } from './gold-chart-patterns.js';

const n=v=>v!=null&&v!==''&&typeof v!=='boolean'&&Number.isFinite(Number(v))?Number(v):null;
const round=(v,d=3)=>Number.isFinite(Number(v))?Number(Number(v).toFixed(d)):null;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

function minuteBars(samples=[]){
  const buckets=new Map();
  for(const s of samples){
    const t=n(s?.t),p=n(s?.p??s?.price??s?.close); if(t==null||p==null||p<=0)continue;
    const key=Math.floor(t/60000)*60000,o=n(s?.open),h=n(s?.high),l=n(s?.low),c=n(s?.close),volume=n(s?.volume),old=buckets.get(key);
    if(!old){const open=o??p,high=h??p,low=l??p,close=c??p;buckets.set(key,{t:key,open,high,low,close,volume:volume!=null&&volume>=0?volume:null});}
    else{old.high=Math.max(old.high,h??p);old.low=Math.min(old.low,l??p);old.close=c??p;if(volume!=null&&volume>=0)old.volume=volume;}
  }
  return [...buckets.values()].sort((a,b)=>a.t-b.t);
}
function aggregate(bars,minutes){
  const span=minutes*60000,buckets=new Map();
  for(const b of bars){const key=Math.floor(b.t/span)*span,old=buckets.get(key),vol=n(b.volume);if(!old)buckets.set(key,{t:key,open:b.open,high:b.high,low:b.low,close:b.close,volume:vol!=null&&vol>=0?vol:null});else{old.high=Math.max(old.high,b.high);old.low=Math.min(old.low,b.low);old.close=b.close;if(vol!=null&&vol>=0)old.volume=(n(old.volume)||0)+vol;}}
  return [...buckets.values()].sort((a,b)=>a.t-b.t);
}
function closed(bars,minutes,now){const span=minutes*60000;return bars.filter(b=>b.t+span<=now);}
function cleanBars(bars=[]){return (Array.isArray(bars)?bars:[]).map(b=>({t:n(b?.t),open:n(b?.open),high:n(b?.high),low:n(b?.low),close:n(b?.close),volume:n(b?.volume)})).filter(b=>b.t!=null&&[b.open,b.high,b.low,b.close].every(Number.isFinite)&&b.close>0).sort((a,b)=>a.t-b.t);}
function aggregateTradingDays(bars=[],size=2){const x=cleanBars(bars),out=[];for(let i=Math.max(0,x.length%size);i+size-1<x.length;i+=size){const g=x.slice(i,i+size);out.push({t:g[0].t,open:g[0].open,high:Math.max(...g.map(b=>b.high)),low:Math.min(...g.map(b=>b.low)),close:g.at(-1).close,volume:g.some(b=>n(b.volume)!=null)?g.reduce((a,b)=>a+(n(b.volume)||0),0):null});}return out;}
function aggregateCalendarBars(bars=[],mode='week'){const x=cleanBars(bars),m=new Map();for(const b of x){const d=new Date(b.t);let key;if(mode==='month')key=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1);else{const day=(d.getUTCDay()+6)%7;key=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()-day);}const old=m.get(key);if(!old)m.set(key,{t:key,open:b.open,high:b.high,low:b.low,close:b.close,volume:n(b.volume)});else{old.high=Math.max(old.high,b.high);old.low=Math.min(old.low,b.low);old.close=b.close;if(n(b.volume)!=null)old.volume=(n(old.volume)||0)+n(b.volume);}}return [...m.values()].sort((a,b)=>a.t-b.t);}
function timeframeRead(rawBars=[],label='TF'){const all=cleanBars(rawBars);if(all.length<3)return{label,side:'NEUTRAL',strength:0,bars:all.length,closedStructure:'NEUTRAL',currentCandle:'NEUTRAL',momentum:0,ready:false};const closedBars=all.length>1?all.slice(0,-1):all,dir=structureDir(closedBars),mom=lastMomentum(closedBars,Math.min(3,Math.max(2,closedBars.length-1))),lastClosed=closedBars.at(-1),live=candleBias(all.slice(-2));let buy=0,sell=0;if(dir>0)buy+=3;else if(dir<0)sell+=3;if(mom>0)buy+=2;else if(mom<0)sell+=2;if(lastClosed){if(lastClosed.close>lastClosed.open)buy+=1;else if(lastClosed.close<lastClosed.open)sell+=1;}if(live.side==='BUY')buy+=1;else if(live.side==='SELL')sell+=1;const delta=buy-sell,side=delta>=2?'BUY':delta<=-2?'SELL':'NEUTRAL';return{label,side,strength:Math.abs(delta),bars:all.length,closedStructure:sideOf(dir),currentCandle:live.side,currentPattern:live.pattern,momentum:round(mom,3),ready:true,lastClosed:round(lastClosed?.close),currentOpen:round(all.at(-1)?.open),currentClose:round(all.at(-1)?.close)};}
function buildTopDownContext({m1,m5,m15,h1,h4},higherTimeframes={}){const d1=cleanBars(higherTimeframes?.D1||[]),d2Raw=cleanBars(higherTimeframes?.D2||[]),w1Raw=cleanBars(higherTimeframes?.W1||[]),mn1Raw=cleanBars(higherTimeframes?.MN1||[]),d2=d2Raw.length>=6?d2Raw:aggregateTradingDays(d1,2),w1=w1Raw.length>=6?w1Raw:aggregateCalendarBars(d1,'week'),mn1=mn1Raw.length>=4?mn1Raw:aggregateCalendarBars(d1,'month');const reads={MN1:timeframeRead(mn1,'MN1'),W1:timeframeRead(w1,'W1'),D2:timeframeRead(d2,'D2'),D1:timeframeRead(d1,'D1'),H4:timeframeRead(h4,'H4'),H1:timeframeRead(h1,'H1'),M15:timeframeRead(m15,'M15'),M5:timeframeRead(m5,'M5'),M1:timeframeRead(m1,'M1')},weights={MN1:5,W1:5,D2:4,D1:4,H4:3,H1:2,M15:1};let buy=0,sell=0;for(const [tf,w] of Object.entries(weights)){if(reads[tf]?.side==='BUY')buy+=w;else if(reads[tf]?.side==='SELL')sell+=w;}const macroKeys=['MN1','W1','D2','D1'],macroReady=reads.D1.bars>=20&&reads.D2.bars>=8&&reads.W1.bars>=6&&reads.MN1.bars>=3;const mwAligned=reads.MN1.side!=='NEUTRAL'&&reads.MN1.side===reads.W1.side?reads.MN1.side:null;const diff=buy-sell;let side=mwAligned||(diff>=4?'BUY':diff<=-4?'SELL':'NEUTRAL');const macroAligned=macroKeys.filter(tf=>reads[tf].side===side).length,macroOpposed=macroKeys.filter(tf=>reads[tf].side!=='NEUTRAL'&&reads[tf].side!==side).length,intradayKeys=['H4','H1','M15'],intradayAligned=intradayKeys.filter(tf=>reads[tf].side===side).length,m5Aligned=reads.M5.side===side;return{ready:macroReady,side,buyWeight:buy,sellWeight:sell,lead:Math.abs(diff),macroAligned,macroOpposed,intradayAligned,m5Aligned,requiredIntradayAligned:1,reads,sources:{D1:higherTimeframes?.D1?.length?'TRADINGVIEW_D1':'NONE',D2:d2Raw.length>=6?'TRADINGVIEW_2D':'DERIVED_D1',W1:w1Raw.length>=6?'TRADINGVIEW_W1':'DERIVED_D1',MN1:mn1Raw.length>=4?'TRADINGVIEW_MN1':'DERIVED_D1'}};}

function buildTimeframeAgreement(topDown={},side=null){const reads=topDown?.reads||{},frames=['W1','D1','H4','H1','M15'],weights={W1:1,D1:2,H4:1,H1:1,M15:1},validSide=['BUY','SELL'].includes(side)?side:null,available=frames.filter(tf=>reads[tf]?.ready),aligned=validSide?available.filter(tf=>reads[tf]?.side===validSide):[],opposed=validSide?available.filter(tf=>reads[tf]?.side!=='NEUTRAL'&&reads[tf]?.side!==validSide):[],neutral=available.filter(tf=>reads[tf]?.side==='NEUTRAL'),confidenceBonus=validSide?Math.min(6,aligned.reduce((sum,tf)=>sum+(weights[tf]||0),0)):0;return{version:'TIMEFRAME_AGREEMENT_SUPPORT_V1',advisoryOnly:true,executionGate:false,blocksExecution:false,side:validSide||'WAIT',consideredFrames:frames,availableFrames:available,alignedFrames:aligned,opposedFrames:opposed,neutralFrames:neutral,confidenceBonus,note:'Timeframe agreement can add confidence only; disagreement never vetoes a valid ICT external-liquidity setup.'};}
function buildMonth6Support(topDown={},ict={},side=null){
  const reads=topDown?.reads||{},sequence=['MN1','W1','D1','H4'];
  const readSides=Object.fromEntries(sequence.map(tf=>[tf,reads[tf]?.side||'NEUTRAL']));
  const aligned=side?sequence.filter(tf=>readSides[tf]===side).length:0;
  const opposed=side?sequence.filter(tf=>readSides[tf]!=='NEUTRAL'&&readSides[tf]!==side).length:0;
  const range=ict?.rangeContext||{},pdLocation=range.location||ict?.location||'UNKNOWN';
  const pdPreferred=side==='BUY'?pdLocation==='DISCOUNT':side==='SELL'?pdLocation==='PREMIUM':false;
  const poi=ict?.poi||null,draw=ict?.primaryLiquidity||ict?.mainLiquidity||ict?.secondaryLiquidity||null;
  return{
    source:'ICT_MONTH_6_SWING_TRADING',mode:'SUPPORT_ONLY',advisoryOnly:true,blocksExecution:false,
    sequence:'MN1 > W1 > D1 > H4',side:side||'WAIT',aligned,opposed,reads:readSides,
    pdLocation,pdPreferred,poiType:poi?.type||null,
    hasFairValueGap:Boolean(ict?.originFvg||poi?.fvg),hasOrderBlock:Boolean(ict?.orderBlock||poi?.orderBlock),
    drawOnLiquidity:draw?{label:draw.label||draw.role||'EXTERNAL_LIQUIDITY',price:n(draw.price??draw.level),sourceTimeframe:draw.sourceTimeframe||null}:null,
    htfConflict:false,
    note:'Month 6 HTF and PD Array context is support-only; it never vetoes a valid external-sweep M1 MSS/displacement/retest setup.'
  };
}

function rangeStats(bars=[],count=20){const x=cleanBars(bars).slice(-count);if(!x.length)return{bars:0,high:null,low:null,mid:null};const high=Math.max(...x.map(b=>b.high)),low=Math.min(...x.map(b=>b.low));return{bars:x.length,high:round(high),low:round(low),mid:round((high+low)/2)};}
function pdReference(bar,price,label){const high=n(bar?.high),low=n(bar?.low);if(high==null||low==null||!(high>low)||!Number.isFinite(price))return{label,ready:false,high:null,low:null,equilibrium:null,location:'UNKNOWN',proxy:true};const equilibrium=(high+low)/2;return{label,ready:true,high:round(high),low:round(low),equilibrium:round(equilibrium),location:price>equilibrium?'PREMIUM':price<equilibrium?'DISCOUNT':'EQUILIBRIUM',proxy:true};}
function uniqueLevels(rows=[]){const out=[];for(const row of rows.filter(x=>Number.isFinite(n(x?.price))).sort((a,b)=>a.price-b.price)){if(!out.some(x=>Math.abs(x.price-row.price)<.05))out.push({...row,price:round(row.price)});}return out;}
export function buildMonth5Context({price,side,ict,higherTimeframes={}}={}){
  const px=n(price),validSide=['BUY','SELL'].includes(side)?side:null;
  const d1=cleanBars(higherTimeframes?.D1||[]),w1=cleanBars(higherTimeframes?.W1||[]),mn1=cleanBars(higherTimeframes?.MN1||[]);
  const closedD1=d1.length>1?d1.slice(0,-1):d1,closedW1=w1.length>1?w1.slice(0,-1):w1,closedMN1=mn1.length>1?mn1.slice(0,-1):mn1;
  const d20=rangeStats(closedD1,20),d40=rangeStats(closedD1,40),d60=rangeStats(closedD1,60),d63=rangeStats(closedD1,63),d126=rangeStats(closedD1,126),d252=rangeStats(closedD1,252);
  const prevDay=closedD1.at(-1)||null,prevWeek=closedW1.at(-1)||null,prevMonth=closedMN1.at(-1)||null;
  const buyStops=uniqueLevels([
    {label:'RECENT_WEEK_HIGH',price:n(prevWeek?.high),basis:'SHORT_TERM_REFERENCE'},
    {label:'PREVIOUS_MONTH_HIGH',price:n(prevMonth?.high),basis:'INSTITUTIONAL_REFERENCE'},
    {label:'3M_HIGH',price:d63.high,basis:'OPEN_FLOAT'},
    {label:'6M_HIGH',price:d126.high,basis:'OPEN_FLOAT'},
    {label:'12M_HIGH',price:d252.high,basis:'OPEN_FLOAT'}
  ]);
  const sellStops=uniqueLevels([
    {label:'RECENT_WEEK_LOW',price:n(prevWeek?.low),basis:'SHORT_TERM_REFERENCE'},
    {label:'PREVIOUS_MONTH_LOW',price:n(prevMonth?.low),basis:'INSTITUTIONAL_REFERENCE'},
    {label:'3M_LOW',price:d63.low,basis:'OPEN_FLOAT'},
    {label:'6M_LOW',price:d126.low,basis:'OPEN_FLOAT'},
    {label:'12M_LOW',price:d252.low,basis:'OPEN_FLOAT'}
  ]);
  const drawCandidates=validSide==='BUY'?buyStops.filter(x=>px!=null&&x.price>px).sort((a,b)=>a.price-b.price):validSide==='SELL'?sellStops.filter(x=>px!=null&&x.price<px).sort((a,b)=>b.price-a.price):[];
  const sweep=ict?.legSweep||ict?.sweep||null,sweepLevel=n(sweep?.level),external=Boolean(sweep&&sweep?.liquidityClass==='EXTERNAL');
  const rejected=Boolean(external&&sweepLevel!=null&&px!=null&&(validSide==='BUY'?px>sweepLevel:validSide==='SELL'?px<sweepLevel:false));
  const structureShift=Boolean(ict?.hasShift||ict?.hasDisplacement||ict?.mss||ict?.displacement);
  const retested=Boolean(ict?.retest||ict?.trendContinuation?.retested||ict?.entryMode==='ORIGIN_FVG_RETEST'||ict?.hasIfvgRetest);
  return{
    version:'ICT_MONTH5_CONTEXT_V1',advisoryOnly:true,executionGate:false,confidenceBonus:0,source:'ICT Monthly Mentorship Month 5',
    quarterlyShift:{lookBackTradingDays:[20,40,60],ranges:{d20,d40,d60},castForwardTradingDays:[20,40,60],projectedLimitTradingDays:60,anchorResetRule:'NEW_HIGH_OR_NEW_LOW',anticipationOnly:true},
    institutionalSwing:{available:external,sweepName:sweep?.name||null,level:round(sweepLevel),rejected,structureShift,retested,confirmed:Boolean(external&&rejected&&structureShift&&retested)},
    openFloat:{ranges:{m3:d63,m6:d126,m12:d252},buyStops,sellStops,draw:drawCandidates[0]?{...drawCandidates[0],side:validSide==='BUY'?'BSL':'SSL',derived:true}:null},
    pdArrays:{monthly:pdReference(prevMonth,px,'MONTHLY'),weekly:pdReference(prevWeek,px,'WEEKLY'),daily:pdReference(prevDay,px,'DAILY'),proxyNote:'Previous closed period range is used as a lightweight premium/discount reference; it is advisory only.'},
    intermarket:{used:false,reason:'No DXY/bonds feed is added here; Month 5 intermarket relationships are not fabricated or used as an entry gate.'}
  };
}

function mean(x=[]){const v=x.filter(Number.isFinite);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;}
function atr(bars,count=14){const x=bars.slice(-Math.max(2,count+1));if(x.length<2)return null;const tr=[];for(let i=1;i<x.length;i++){const b=x[i],pc=x[i-1].close;tr.push(Math.max(b.high-b.low,Math.abs(b.high-pc),Math.abs(b.low-pc)));}return mean(tr);}
function ema(values=[],period=20){if(values.length<period)return null;const k=2/(period+1);let e=mean(values.slice(0,period));for(let i=period;i<values.length;i++)e=values[i]*k+e*(1-k);return e;}
function pivots(bars,left=2,right=2){const highs=[],lows=[];for(let i=left;i<bars.length-right;i++){const b=bars[i],before=bars.slice(i-left,i),after=bars.slice(i+1,i+1+right);if(before.every(x=>b.high>x.high)&&after.every(x=>b.high>=x.high))highs.push({t:b.t,price:b.high});if(before.every(x=>b.low<x.low)&&after.every(x=>b.low<=x.low))lows.push({t:b.t,price:b.low});}return{highs,lows};}
function structureDir(bars){const p=pivots(bars.slice(-50),2,2),hs=p.highs.slice(-2),ls=p.lows.slice(-2);if(hs.length>=2&&ls.length>=2){if(hs[1].price>hs[0].price&&ls[1].price>ls[0].price)return 1;if(hs[1].price<hs[0].price&&ls[1].price<ls[0].price)return-1;}const x=bars.slice(-8),last=x.at(-1);if(!last||x.length<4)return 0;const ph=Math.max(...x.slice(0,-1).map(b=>b.high)),pl=Math.min(...x.slice(0,-1).map(b=>b.low));if(last.close>ph)return 1;if(last.close<pl)return-1;return 0;}
function sideOf(dir){return dir>0?'BUY':dir<0?'SELL':'NEUTRAL';}
function lastMomentum(bars,count=3){const x=bars.slice(-Math.max(2,count+1));if(x.length<2)return 0;return x.at(-1).close-x[0].close;}
function recentSweep(bars,side){
  const x=bars.slice(-24);if(x.length<6)return null;
  for(let i=x.length-1;i>=Math.max(4,x.length-8);i--){const b=x[i],prior=x.slice(Math.max(0,i-5),i),lo=Math.min(...prior.map(z=>z.low)),hi=Math.max(...prior.map(z=>z.high));if(side==='BUY'&&b.low<lo&&b.close>lo)return{side,level:round(lo),extreme:round(b.low),t:b.t,type:'SELLSIDE_SWEEP'};if(side==='SELL'&&b.high>hi&&b.close<hi)return{side,level:round(hi),extreme:round(b.high),t:b.t,type:'BUYSIDE_SWEEP'};}
  return null;
}
function fibonacciLocation(bars,price){
  const x=bars.slice(-32);if(x.length<8)return{location:'UNKNOWN',buy:0,sell:0,high:null,low:null,pos:null};
  const high=Math.max(...x.map(b=>b.high)),low=Math.min(...x.map(b=>b.low)),range=high-low;if(!(range>0))return{location:'UNKNOWN',buy:0,sell:0,high:round(high),low:round(low),pos:null};
  const pos=(price-low)/range;let buy=0,sell=0,location='MID';if(pos<=.382){buy=6;location='DEEP_DISCOUNT';}else if(pos<.50){buy=4;location='DISCOUNT';}else if(pos>.618){sell=6;location='DEEP_PREMIUM';}else if(pos>.50){sell=4;location='PREMIUM';}
  return{location,buy,sell,high:round(high),low:round(low),pos:round(pos,3),fib382:round(low+range*.382),fib50:round(low+range*.5),fib618:round(low+range*.618)};
}
function candleBias(bars){
  const last=bars.at(-1),prev=bars.at(-2);if(!last)return{side:'NEUTRAL',strength:0,pattern:'NONE'};const range=Math.max(.001,last.high-last.low),body=Math.abs(last.close-last.open),upper=last.high-Math.max(last.open,last.close),lower=Math.min(last.open,last.close)-last.low;
  if(prev&&last.close>last.open&&prev.close<prev.open&&last.open<=prev.close&&last.close>=prev.open)return{side:'BUY',strength:7,pattern:'BULLISH_ENGULFING'};
  if(prev&&last.close<last.open&&prev.close>prev.open&&last.open>=prev.close&&last.close<=prev.open)return{side:'SELL',strength:7,pattern:'BEARISH_ENGULFING'};
  if(lower>=Math.max(body*2,range*.35)&&last.close>=last.low+range*.65)return{side:'BUY',strength:5,pattern:'LOWER_REJECTION'};
  if(upper>=Math.max(body*2,range*.35)&&last.close<=last.low+range*.35)return{side:'SELL',strength:5,pattern:'UPPER_REJECTION'};
  return{side:last.close>last.open?'BUY':last.close<last.open?'SELL':'NEUTRAL',strength:2,pattern:'CANDLE_DIRECTION'};
}
function breakoutBias(bars,price,atr5){const x=bars.slice(-10);if(x.length<6)return{side:'NEUTRAL',strength:0};const prior=x.slice(-6,-1),hi=Math.max(...prior.map(b=>b.high)),lo=Math.min(...prior.map(b=>b.low)),margin=Math.max(.08,(atr5||1)*.08);if(price>hi+margin)return{side:'BUY',strength:9,level:round(hi),type:'BREAKOUT'};if(price<lo-margin)return{side:'SELL',strength:9,level:round(lo),type:'BREAKOUT'};const last=x.at(-1);if(last.low<=hi+margin&&last.close>hi&&price>=hi)return{side:'BUY',strength:7,level:round(hi),type:'RETEST'};if(last.high>=lo-margin&&last.close<lo&&price<=lo)return{side:'SELL',strength:7,level:round(lo),type:'RETEST'};return{side:'NEUTRAL',strength:0};}
function liquidityHeatmap(bars,price,atr1){
  const x=bars.slice(-240);if(price==null||x.length<30)return{mode:'COLLECTING',free:true,orderBook:false,mbo:false,source:'TRADINGVIEW_OANDA_1M',volumeAvailable:false,zones:[],nearestAbove:null,nearestBelow:null};
  const step=clamp((atr1||.5)*.40,.25,1),positiveVolumes=x.map(b=>n(b.volume)).filter(v=>v!=null&&v>0),volumeAvailable=positiveVolumes.length>=Math.max(10,Math.floor(x.length*.20)),volumeMean=volumeAvailable?(mean(positiveVolumes.slice(-120))||1):1,bins=new Map();
  const put=(px,kind,rejection,volScale)=>{if(!Number.isFinite(px))return;const key=Math.round(px/step)*step,id=key.toFixed(3),z=bins.get(id)||{price:key,score:0,touches:0,highTouches:0,lowTouches:0,upperRejection:0,lowerRejection:0,volumeScore:0};const base=1.35+Math.min(3,Math.max(0,rejection)*3),w=base*volScale;z.score+=w;z.touches+=1;z.volumeScore+=volScale;if(kind==='HIGH'){z.highTouches+=1;z.upperRejection+=rejection;}else{z.lowTouches+=1;z.lowerRejection+=rejection;}bins.set(id,z);};
  for(const b of x){const range=Math.max(.001,b.high-b.low),upper=Math.max(0,b.high-Math.max(b.open,b.close))/range,lower=Math.max(0,Math.min(b.open,b.close)-b.low)/range,vol=n(b.volume),volScale=volumeAvailable&&vol!=null&&vol>0?clamp(vol/volumeMean,.5,3):1;put(b.high,'HIGH',upper,volScale);put(b.low,'LOW',lower,volScale);}
  const raw=[...bins.values()].filter(z=>Math.abs(z.price-price)<=Math.max(8,(atr1||.5)*14)).sort((a,b)=>b.score-a.score),maxScore=raw[0]?.score||1;
  const zones=raw.slice(0,12).map(z=>({...z,price:round(z.price),score:round(z.score,2),intensity:Math.round(clamp(z.score/maxScore*100,0,100)),distance:round(Math.abs(z.price-price),2),upperRejection:round(z.upperRejection,2),lowerRejection:round(z.lowerRejection,2),volumeScore:round(z.volumeScore,2)}));
  const nearestAbove=zones.filter(z=>z.price>price).sort((a,b)=>a.price-b.price)[0]||null,nearestBelow=zones.filter(z=>z.price<price).sort((a,b)=>b.price-a.price)[0]||null;
  return{mode:volumeAvailable?'CANDLE_VOLUME_PROXY':'PRICE_ACTION_PROXY',free:true,orderBook:false,mbo:false,source:'TRADINGVIEW_OANDA_1M',volumeAvailable,lookbackMinutes:x.length,binSize:round(step,2),nearestAbove,nearestBelow,zones:zones.slice(0,8),note:'Free liquidity proxy from repeated highs/lows, wick rejection and TradingView candle volume when available; not Level 2/MBO.'};
}
function add(score,side,value,why){if(!['BUY','SELL'].includes(side)||!(value>0))return;score[side]+=value;score.reasons[side].push(why);}
function componentBucket(){return{BUY:0,SELL:0,reasons:{BUY:[],SELL:[]}};}
function nearestTargets(side,entry,bars,minMove,risk){
  const p5=pivots(bars.m5.slice(-80),1,1),p15=pivots(bars.m15.slice(-80),1,1),p1h=pivots(bars.h1.slice(-80),1,1);
  const levels=[...p5.highs,...p5.lows,...p15.highs,...p15.lows,...p1h.highs,...p1h.lows].map(x=>x.price).filter(Number.isFinite).filter(v=>side==='BUY'?v>entry+minMove:v<entry-minMove);
  levels.sort((a,b)=>Math.abs(a-entry)-Math.abs(b-entry));const uniq=[];for(const v of levels){if(!uniq.some(x=>Math.abs(x-v)<.45))uniq.push(v);if(uniq.length>=4)break;}
  const d=[Math.max(minMove,risk*.8),Math.max(minMove*1.4,risk*1.25),Math.max(minMove*2,risk*1.8),Math.max(minMove*2.8,risk*2.5)],dir=side==='BUY'?1:-1,out=[];
  for(let i=0;i<4;i++){let v=uniq[i]??entry+dir*d[i];if(i&&side==='BUY'&&v<=out[i-1]+.45)v=out[i-1]+Math.max(.75,minMove*.5);if(i&&side==='SELL'&&v>=out[i-1]-.45)v=out[i-1]-Math.max(.75,minMove*.5);out.push(round(v));}
  return out;
}
function fallbackStop(side,entry,bars,atr1){const m5=bars.m5.slice(-5),m1=bars.m1.slice(-10),buffer=clamp((atr1||.5)*.35,.18,.55);const candidates=[];if(m5.length)candidates.push(side==='BUY'?Math.min(...m5.map(b=>b.low))-buffer:Math.max(...m5.map(b=>b.high))+buffer);if(m1.length)candidates.push(side==='BUY'?Math.min(...m1.map(b=>b.low))-buffer:Math.max(...m1.map(b=>b.high))+buffer);const valid=candidates.filter(v=>side==='BUY'?v<entry:v>entry).sort((a,b)=>Math.abs(a-entry)-Math.abs(b-entry));let stop=valid.find(v=>Math.abs(v-entry)>=.55&&Math.abs(v-entry)<=4.5)??valid[0];if(!Number.isFinite(stop)||Math.abs(stop-entry)<.55)stop=entry+(side==='BUY'?-1:1)*Math.max(.75,(atr1||.5)*1.5);return round(stop);}
function validPlan(m,side){return Boolean(m&&m.status==='CANDIDATE'&&m.candidateAction===side&&n(m.entryLow)!=null&&n(m.entryHigh)!=null&&n(m.stopLoss)!=null&&n(m.target1)!=null);}
function activeConfirmedLiquidityReversal(key){
  if(!key||!['BUY','SELL'].includes(key.side)||key.status!=='CONFIRMED'||Number(key.score)<88||Number(key.ageBars)>4)return false;
  const patterns=Array.isArray(key.patterns)?key.patterns:[key.pattern].filter(Boolean);
  return patterns.some(x=>['LIQUIDITY_SWEEP','FAILED_BREAKDOWN','FAILED_BREAKOUT'].includes(x));
}
function liquidityReversalInvalidated(key,lastM5){
  if(!key||!lastM5)return false;
  const close=n(lastM5.close),low=n(key.low),high=n(key.high);
  if(close==null)return false;
  if(key.side==='BUY')return low!=null&&close<low;
  if(key.side==='SELL')return high!=null&&close>high;
  return false;
}

export function analyzeGoldSignal(samples,rawPrice,now=Date.now(),higherTimeframes={}){
  const price=n(rawPrice),classic=analyzeClassicModel(samples,rawPrice,now),ict=analyzeIctModel(samples,rawPrice,now,higherTimeframes);
  const m1all=minuteBars(samples),m1=closed(m1all,1,now),m5=closed(aggregate(m1all,5),5,now),m15=closed(aggregate(m1all,15),15,now),h1=closed(aggregate(m1all,60),60,now),h4=closed(aggregate(m1all,240),240,now);
  const base={status:'COLLECTING',action:'WAIT',candidateAction:'WAIT',side:null,strategy:'MULTI_MODEL_CONFLUENCE',tradeStyle:'MULTI_MODEL_CONFLUENCE',confidence:0,price:round(price),entry:null,entryLow:null,entryHigh:null,stopLoss:null,target1:null,target2:null,target3:null,target4:null,targetLabels:[],riskReward:null,oneMinuteConfirmed:false,contextBias:'NEUTRAL',sampleCount:samples.length,modelTimeframes:{macro:'MN1/W1/D2/D1',context:'H4/H1/M15',setup:'External sweep -> closed M1 MSS/displacement -> M1 retest/hold',timing:'M1'},confluence:null,importantCandles:null,technicalRead:ict?.technicalRead||null,priceAction:ict?.priceAction||null,liquidityContext:ict?.ict||null,ict:ict?.ict||null,month5Context:null,updatedAt:new Date(now).toISOString(),reason:'Building multi-model context'};
  // M15 classical formations are strictly advisory. They do not affect the ICT entry gate,
  // side, confidence, stop, or external-liquidity targets.
  base.chartPatterns=analyzeGoldChartPatterns({m15,m5});
  if(price==null||m1.length<45||m5.length<24||m15.length<16||h1.length<6)return base;

  const bars={m1,m5,m15,h1,h4};const topDown=buildTopDownContext(bars,higherTimeframes);base.multiTimeframe=topDown;base.topDownReady=topDown.ready;
  const externalSweep=ict?.ict?.legSweep||ict?.ict?.sweep||null;
  const externalNames=new Set(['m15rangehigh','m15rangelow','m30rangehigh','m30rangelow']);
  const externalSweepName=String(externalSweep?.name||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const externalSweepValid=Boolean(externalSweep&&[15,30].includes(externalSweep.tf)&&externalNames.has(externalSweepName)&&externalSweep.liquidityClass==='EXTERNAL');
  const ictSide=['BUY','SELL'].includes(ict?.candidateAction)?ict.candidateAction:null;
  // Gold entry contract: named external sweep -> closed M1 MSS/CHoCH -> displacement -> later M1 retest -> following hold candle.
  const ictM1EntryReady = Boolean(
    ict?.status === 'CANDIDATE' &&
    externalSweepValid &&
    ['BUY','SELL'].includes(ictSide) &&
    ict?.ict?.coreIctEntryReady === true &&
    ict?.ict?.m1MssRetest?.confirmed === true &&
    Boolean(ict?.ict?.firstDisplacementEvent || ict?.ict?.sequence1?.firstDisplacement || ict?.ict?.hasDisplacement)
  );
  if (!ictM1EntryReady) {
    const waitReason = !externalSweepValid
      ? 'ICT WAIT — waiting for a confirmed named external liquidity sweep; classic/M5 setups cannot create entries.'
      : !ict?.ict?.sequence1?.firstMss
        ? 'ICT WAIT — external sweep detected; waiting for closed M1 MSS/CHoCH.'
        : !(ict?.ict?.firstDisplacementEvent || ict?.ict?.sequence1?.firstDisplacement || ict?.ict?.hasDisplacement)
          ? 'ICT WAIT — M1 MSS/CHoCH detected; waiting for M1 displacement.'
          : ict?.ict?.m1MssRetest?.confirmed !== true
            ? 'ICT WAIT — M1 displacement confirmed; waiting for a later retest and a following hold candle.'
            : 'ICT WAIT — complete M1 sequence is present but upstream model did not publish a CANDIDATE; inspect status/sequence flags.';
    return {
      ...base,
      status: 'WAIT',
      action: 'WAIT',
      candidateAction: 'WAIT',
      side: null,
      confidence: 0,
      signalConfidence: 0,
      strategy: 'ICT_EXTERNAL_SWEEP_M1_MSS_RETEST',
      tradeStyle: 'ICT_EXTERNAL_ONLY_M1_EXECUTION',
      confluence: {
        version: 'ICT_EXTERNAL_M1_UNIFIED_V1',
        executionGate: 'EXTERNAL_SWEEP -> CLOSED_M1_MSS_DISPLACEMENT -> M1_RETEST_HOLD',
        externalSweepValid,
        m5ExecutionGate: false,
        fvgRequired: false,
        obRequired: false,
        bosRequired: false,
        higherTimeframesAdvisoryOnly: true, m5DirectionRequired:true
      },
      multiTimeframe: topDown,
      ict: {
        ...(ict?.ict || {}),
        externalOnly: true,
        executionTimeframe: 'M1',
        m5Role: 'CLOSED_STRUCTURAL_DIRECTION_REQUIRED',
        entryReady: false
      },
      reason: waitReason
    };
  }
  // When ready, publish the ICT model's own entry, stop and external-liquidity targets.
  const ictConfidence = Number(ict.confidence);
  const confidence = Number.isFinite(ictConfidence) ? ictConfidence : 0;
  return {
    ...base,
    ...ict,
    status: 'CANDIDATE',
    action: 'WAIT',
    candidateAction: ictSide,
    side: ictSide,
    strategy: 'ICT_EXTERNAL_SWEEP_M1_MSS_RETEST',
    tradeStyle: 'ICT_EXTERNAL_ONLY_M1_EXECUTION',
    confidence,
    signalConfidence: confidence,
    confidenceIsProbability: false,
    confluence: {
      version: 'ICT_EXTERNAL_M1_UNIFIED_V1',
      executionGate: 'EXTERNAL_SWEEP -> CLOSED_M1_MSS_DISPLACEMENT -> M1_RETEST_HOLD',
      externalSweepValid: true,
      m5ExecutionGate: false,
      fvgRequired: false,
      obRequired: false,
      bosRequired: false,
      higherTimeframesAdvisoryOnly: true, m5DirectionRequired:true
    },
    multiTimeframe: topDown,
    ict: {
      ...ict.ict,
      externalOnly: true,
      executionTimeframe: 'M1',
      m5Role: 'CLOSED_STRUCTURAL_DIRECTION_REQUIRED',
      sequence: 'EXTERNAL_SWEEP -> CLOSED_M1_MSS_CHOCH -> M1_DISPLACEMENT -> M1_RETEST_HOLD',
      entryReady: true
    },
    reason: `UNIFIED ICT ${ictSide} — confirmed external ${String(externalSweep.name).toUpperCase()} sweep, closed M1 MSS/CHoCH, displacement and M1 retest/hold. M5 direction aligned; FVG/OB/BOS/H1 alignment are context only.`
  };
}
