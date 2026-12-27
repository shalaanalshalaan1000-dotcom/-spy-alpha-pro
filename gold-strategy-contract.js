// Pure structural direction and external dealing-range liquidity. No RSI/MA/pattern score.
const finite=x=>typeof x==='number'&&Number.isFinite(x);
function valid(b){return b&&[b.t,b.open,b.high,b.low,b.close].every(finite)&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close);}
export function externalRangeEdge(bars,side,window=12){
  const rows=bars.filter(valid).slice(-window);
  if(rows.length<window)return null;
  // The absolute outer boundary is not an internal pivot. It must be a confirmed
  // two-left/two-right swing observable BEFORE the sweep candle.
  const i=rows.reduce((best,b,j)=>side==='BUY'?b.low<rows[best].low?j:best:b.high>rows[best].high?j:best,0);
  if(i<2||i+2>=rows.length)return null;
  const b=rows[i],neighbors=[rows[i-2],rows[i-1],rows[i+1],rows[i+2]];
  if(!neighbors.every(x=>side==='BUY'?x.low>=b.low:x.high<=b.high))return null;
  return {level:side==='BUY'?b.low:b.high,t:b.t};
}
export function externalRangeSweeps(bars,side,tf,now,lookback=48){
  if(!['BUY','SELL'].includes(side)||![15,30].includes(tf))return [];
  const span=tf*60000,rows=bars.filter(b=>valid(b)&&b.t+span<=now).sort((a,b)=>a.t-b.t);
  const found=[];
  for(let i=rows.length-1;i>=Math.max(12,rows.length-lookback);i--){
    const b=rows[i],edge=externalRangeEdge(rows.slice(0,i),side);
    if(!edge)continue;
    if(side==='BUY'?b.low<edge.level&&b.close>edge.level:b.high>edge.level&&b.close<edge.level)
      found.push({name:'m'+tf+'Range'+(side==='BUY'?'Low':'High'),level:edge.level,extreme:side==='BUY'?b.low:b.high,t:b.t,closeT:b.t+span,tf,liquidityClass:'EXTERNAL',referenceT:edge.t});
  }
  return found;
}
export function m5StructureDirection(bars){
  const rows=bars.filter(valid).slice(-36);if(rows.length<8)return 0;
  const swings={high:[],low:[]};
  for(let i=2;i<rows.length-2;i++){
    const b=rows[i],near=[rows[i-2],rows[i-1],rows[i+1],rows[i+2]];
    if(near.every(x=>x.high<b.high))swings.high.push(b.high);
    if(near.every(x=>x.low>b.low))swings.low.push(b.low);
  }
  const last=rows.at(-1),h=swings.high.at(-1),l=swings.low.at(-1);
  if(h!=null&&last.close>h)return 1;
  if(l!=null&&last.close<l)return -1;
  if(swings.high.length<2||swings.low.length<2)return 0;
  if(h>swings.high.at(-2)&&l>swings.low.at(-2))return 1;
  if(h<swings.high.at(-2)&&l<swings.low.at(-2))return -1;
  return 0;
}
