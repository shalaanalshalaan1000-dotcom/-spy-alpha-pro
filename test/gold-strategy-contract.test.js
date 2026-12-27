import test from 'node:test';
import assert from 'node:assert/strict';
import {externalRangeSweeps,m5StructureDirection} from '../gold-strategy-contract.js';
import {liquidityHuntRetest} from '../gold-liquidity-hunt.js';
const rows=tf=>Array.from({length:13},(_,i)=>({t:i*tf*60000,open:100,close:100,high:i===5?111:105,low:i===7?89:95}));
test('only closed M15/M30 sweeps of a preexisting external range edge qualify',()=>{
 for(const tf of [15,30]){
  const r=rows(tf);r[12]={...r[12],high:112,close:104};
  assert.equal(externalRangeSweeps(r,'SELL',tf,13*tf*60000)[0].level,111);
  assert.equal(externalRangeSweeps(r,'SELL',tf,12*tf*60000).length,0,'open candle cannot count');
  assert.equal(externalRangeSweeps(r,'SELL',5,13*tf*60000).length,0,'M5 cannot source sweep');
  r[12].high=107;assert.equal(externalRangeSweeps(r,'SELL',tf,13*tf*60000).length,0,'internal wick not enough');
  r[12]={...r[12],low:88,close:96};assert.equal(externalRangeSweeps(r,'BUY',tf,13*tf*60000)[0].level,89);
 }
});
test('M5 direction uses confirmed swing structure, not indicators',()=>{
 const r=rows(5).slice(0,-1);r.push({t:60*60000,open:109,high:114,low:108,close:113});
 assert.equal(m5StructureDirection(r),1);
 assert.equal(m5StructureDirection(r.map(b=>({...b,open:200-b.open,close:200-b.close,low:200-b.high,high:200-b.low}))),-1);
 assert.equal(m5StructureDirection([]),0);
});
test('later invalidation cancels a once-complete hold; missing adjacent candle cannot confirm',()=>{
 const mss={mss:true,level:100,t:0,closeT:60000};
 const retest={t:60000,open:101,high:102,low:99.9,close:101};
 const hold={t:120000,open:101,high:102,low:100,close:101.5};
 assert.equal(liquidityHuntRetest([retest,hold],'BUY',mss,1,95).confirmed,true);
 assert.equal(liquidityHuntRetest([retest,{...hold,t:180000}],'BUY',mss,1,95).confirmed,false);
 assert.equal(liquidityHuntRetest([retest,hold,{t:180000,open:101,high:101,low:94,close:94}],'BUY',mss,1,95).confirmed,false);
});
