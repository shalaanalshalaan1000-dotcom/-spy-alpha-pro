import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const url=new URL('../gold-site-signal-engine-v9.js',import.meta.url);let generated='';
const generator=fs.readFileSync(url,'utf8').replace("import fs from 'node:fs';",'').replaceAll('import.meta.url',JSON.stringify(url.href)).replace(/await import\(\x60\$\{runtimeUrl.href\}\?v=\$\{Date.now\(\)\}\x60\);/,'');
vm.runInNewContext(generator,{URL,fs:{readFileSync:fs.readFileSync,writeFileSync:(_u,value)=>{generated=value;}}});
const a=generated.indexOf('function coreIctMssExecutionAccepted('),b=generated.indexOf('function maybeCreate(',a);
const ctx=vm.createContext({n:v=>v==null?null:Number(v),round:v=>v,Date});
vm.runInContext(generated.slice(a,b),ctx);
const now=1_800_000_000_000,mssT=now-60_000,sweepClose=mssT-60_000;
function candidate(side='BUY'){return {candidateAction:side,entry:100,target1:side==='BUY'?110:90,ict:{executionReference:{type:'CLOSED_M1_MSS_CLOSE',price:100,closeT:mssT},hasSweep:true,coreIctEntryReady:true,hasDisplacement:true,dir5:side==='BUY'?-1:1,legSweep:{tf:15,liquidityClass:'EXTERNAL',t:sweepClose-900000,closeT:sweepClose,extreme:side==='BUY'?95:105},sequence1:{firstMss:{mss:true,displacement:true,level:100,closeT:mssT}},m1MssRetest:{confirmed:false}}};}
test('closed M15 sweep followed by displaced closed M1 MSS qualifies with no retest or M5 alignment',()=>{for(const side of ['BUY','SELL'])assert.ok(ctx.coreIctMssExecutionAccepted(candidate(side),100,now));});
test('M30 or internal sweep, stale or intrabar MSS and missing displacement fail closed',()=>{
 for(const mutate of [m=>m.ict.legSweep.tf=30,m=>m.ict.legSweep.liquidityClass='INTERNAL',m=>m.ict.sequence1.firstMss.closeT=now-121000,m=>m.ict.sequence1.firstMss.closeT=now+1000,m=>m.ict.sequence1.firstMss.displacement=false,m=>m.ict.sequence1.firstMss.closeT=sweepClose]){
 const m=candidate();mutate(m);assert.equal(ctx.coreIctMssExecutionAccepted(m,100,now),false);
 }
 assert.equal(ctx.coreIctMssExecutionAccepted(candidate(),94,now),false);
});
test('authoritative generated engine retains quote, journal and duplicate controls',()=>{assert.match(generated,/!freshQuote\(q,now\)/);assert.match(generated,/performanceJournal\.hasSetup/);assert.match(generated,/JOURNAL_EPOCH/);assert.match(generated,/coreMssAccepted\?'M1_MSS_DISPLACEMENT'/);});

import {analyzeGoldSignal as analyzeModel,rankDirectMssSetups} from '../gold-ict-swing-model.js';
import {analyzeGoldSignal as analyzeUnified} from '../gold-confluence-model.js';
const t=Date.parse('2026-12-28T07:00:00Z'),fixtureNow=t+120000;
function fixture(side,gap){
 const rows=Array.from({length:1440},(_,i)=>{
    const c=100+Math.sin(i/7)*.5+Math.sin(i/61)*.3;
    return {t:t-(1440-i)*60000,open:c,close:c,low:c-.1,high:c+.1};
 });
 const start=rows.length-8*15;
 rows[start+7]={...rows[start+7],low:95};
 const sweep=rows.length-15;
 rows[sweep+3]={...rows[sweep+3],low:94};
 // confirmed opposing swing before sweep close, then cross decisively.
 rows[sweep+8]={...rows[sweep+8],high:102};
 rows.push({t,open:100,low:99.9,high:103.2,close:103});
 rows.push({t:t+60000,open:103,high:103.5,low:gap?102.5:99.0,close:103.3});
 if(side==='SELL')return rows.map(b=>({...b,open:200-b.open,high:200-b.low,low:200-b.high,close:200-b.close}));
 return rows;
}

const fixtureHt={D1:[{t:t-172800000,open:100,high:110,low:90,close:100},{t:t-86400000,open:100,high:115,low:85,close:100}],W1:[{t:t-1209600000,open:100,high:125,low:75,close:100},{t:t-604800000,open:100,high:120,low:80,close:100}]};
test('BUY and SELL: model and unified entry use closed displaced MSS close, with or without FVG',()=>{
 for(const side of ['BUY','SELL'])for(const analyze of [analyzeModel,analyzeUnified]){
  const px=side==='BUY'?103.3:96.7;
  const a=analyze(fixture(side,false),px,fixtureNow,fixtureHt);
  const b=analyze(fixture(side,true),px,fixtureNow,fixtureHt);
  for(const x of [a,b]){
   assert.equal(x.status,'CANDIDATE');assert.equal(x.candidateAction,side);
   assert.equal(x.entry,side==='BUY'?103:97);assert.equal(x.ict.executionReference.price,x.entry);assert.equal(x.ict.executionReference.closeT,t+60000);
   assert.ok(ctx.coreIctMssExecutionAccepted(x,px,fixtureNow));
  }
  assert.equal(a.ict.originFvg,null);assert.ok(b.ict.originFvg);
  assert.notEqual(b.ict.advisoryPoi.mid,b.entry);
  assert.deepEqual(a.ict.executionReference,b.ict.executionReference);
  assert.equal(a.target1,b.target1);assert.equal(a.setupId,b.setupId);
 }
});
test('M1 reference remains fixed across new quotes and both model and generated runtime reject a consumed path',()=>{
 for(const side of ['BUY','SELL']){
  const rows=fixture(side,true),near=side==='BUY'?103.3:96.7,late=side==='BUY'?109.9:90.1;
  const x=analyzeUnified(rows,near,fixtureNow,fixtureHt);
  const y=analyzeUnified(rows,late,fixtureNow,fixtureHt);
  assert.equal(y.status,'WAIT');assert.match(y.reason,/NO CHASE/);
  assert.deepEqual(y.ict.executionReference,x.ict.executionReference);
  assert.ok(y.ict.originFvg);assert.ok(Object.hasOwn(y.ict,'inverseFvg'));
  assert.equal(ctx.coreIctMssExecutionAccepted(x,late,fixtureNow),false);
  assert.equal(ctx.coreIctMssExecutionAccepted({...x,entry:x.ict.advisoryPoi.mid},near,fixtureNow),false);
 }
});

test('expired MSS cannot remain an entry candidate and does not replay the original trade',()=>{
 for(const side of ['BUY','SELL']){
  const rows=fixture(side,true),px=side==='BUY'?103.3:96.7;
  const fresh=analyzeUnified(rows,px,fixtureNow,fixtureHt);
  const expired=analyzeUnified(rows,px,t+181000,fixtureHt);
  assert.equal(fresh.status,'CANDIDATE');
  assert.equal(expired.status,'WAIT');
  assert.equal(expired.ict.entryReady,false);
  assert.equal(expired.ict.coreIctEntryReady,false);
  assert.equal(expired.ict.entryWindow.state,'EXPIRED');
  assert.match(expired.reason,/EXPIRED/);
  assert.equal(expired.ict.entryWindow.mssAtMs,t+60000);
  assert.equal(expired.ict.entryWindow.referencePrice,fresh.entry);
 }
});
test('fresh displaced MSS outranks pending sweep and pending sweep outranks expired MSS',()=>{
 const row=(state,t,mssT=t+60000)=>({entryWindowState:state,sweep:{t},firstMss:state==='WAITING'?null:{closeT:mssT}});
 const old=row('EXPIRED',10),pending=row('WAITING',20),next=row('FRESH',30),newer=row('FRESH',40);
 assert.equal(rankDirectMssSetups([old,pending]),pending);
 assert.equal(rankDirectMssSetups([old,pending,next]),next);
 assert.equal(rankDirectMssSetups([newer,old,pending,next]),newer);
});
test('generated engine records confirmed non-issued setups outside the trade path',()=>{
 assert.match(generated,/recordRejectedIctSetup\(model,q,now\)/);
 assert.match(generated,/performanceJournal\.recordRejection\(event\)/);
 assert.match(generated,/M1_ENTRY_WINDOW_EXPIRED/);
 assert.match(generated,/INVALID_ENTRY_LEVELS/);
});
test('first displaced M1 close is immediately eligible without a subsequent closed candle',()=>{
 for(const side of ['BUY','SELL'])for(const analyze of [analyzeModel,analyzeUnified]){
  const rows=fixture(side,true).slice(0,-1),price=side==='BUY'?103:97,at=t+60000;
  const setup=analyze(rows,price,at,fixtureHt);
  assert.equal(setup.status,'CANDIDATE');assert.equal(setup.candidateAction,side);
  assert.equal(setup.ict.entryWindow.ageMs,0);assert.equal(setup.ict.entryWindow.state,'FRESH');
  assert.ok(ctx.coreIctMssExecutionAccepted(setup,price,at));
  assert.equal(setup.ict.m1MssRetest?.confirmed??false,false);
 }
});
