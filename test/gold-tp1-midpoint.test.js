import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tp1HalfwayPrice, halfwayTp1Reached } from '../gold-tp1-midpoint.js';
process.env.NODE_ENV='test';
const { halfwayTp1NoticeEligible, halfwayTp1AlertMessage } = await import('../telegram-xau-bot-v2.js');
test('halfway to TP1 works in both directions without triggering from adverse movement',()=>{
  assert.equal(tp1HalfwayPrice(4100,4120),4110);
  assert.equal(tp1HalfwayPrice(4100,4080),4090);
  assert.equal(halfwayTp1Reached('BUY',4100,4120,4109.99),false);
  assert.equal(halfwayTp1Reached('BUY',4100,4120,4110),true);
  assert.equal(halfwayTp1Reached('SELL',4100,4080,4090),true);
  assert.equal(halfwayTp1Reached('SELL',4100,4080,4090.01),false);
  assert.equal(halfwayTp1Reached('BUY',4100,4080,4090),false);
  assert.equal(halfwayTp1Reached('SELL',4100,4120,4110),false);
});

test('halfway alerts require fresh same-trade confirmed lifecycle and are not retroactive',()=>{
  const now=Date.now(),issued=now-5000;
  const s={signalId:'xau-test',side:'SELL',status:'ACTIVE',entered:true,triggered:true,
    entry:4100,triggerPrice:4100,target1:4080,price:4090,bid:4089.9,ask:4090,
    updatedAt:new Date(now).toISOString(),quoteAgeMs:50,liveFeedFresh:true,
    targetHits:[false,false,false,false],halfwayTp1Hit:true,halfwayTp1AtMs:now-1000};
  assert.equal(halfwayTp1NoticeEligible(s,issued,now),true);
  assert.match(halfwayTp1AlertMessage(s),/50% TO TP1 REACHED/);
  assert.match(halfwayTp1AlertMessage(s),/لا يتم تعديل SL/);
  assert.equal(halfwayTp1NoticeEligible({...s,halfwayTp1AtMs:issued-1},issued,now),false);
  assert.equal(halfwayTp1NoticeEligible({...s,halfwayTp1AtMs:now-30_000},now-31_000,now),false);
  assert.equal(halfwayTp1NoticeEligible({...s,halfwayTp1Hit:undefined},issued,now),false);
  assert.equal(halfwayTp1NoticeEligible({...s,targetHits:[true,false,false,false]},issued,now),false);
  assert.equal(halfwayTp1NoticeEligible({...s,degraded:true},issued,now),false);
  assert.equal(halfwayTp1NoticeEligible({...s,quoteAgeMs:30000},issued,now),false);
  assert.equal(halfwayTp1NoticeEligible({...s,status:'WAIT'},issued,now),false);
  assert.equal(halfwayTp1NoticeEligible({...s,halfwayTp1Hit:false},issued,now),false);
});


test('actual generated manager emits once at executable midpoint and preserves the plan',()=>{
 const url=new URL('../gold-site-signal-engine-v9.js',import.meta.url);
 let generated='';
 const generator=fs.readFileSync(url,'utf8').replace("import fs from 'node:fs';",'').replaceAll('import.meta.url',JSON.stringify(url.href)).replace(/if\(process\.env\.GOLD_BUILD_ONLY!=='1'\) await import\(`\$\{runtimeUrl.href\}\?v=\$\{Date.now\(\)\}`\);/,'');
 vm.runInNewContext(generator,{URL,process:{env:{GOLD_BUILD_ONLY:'1'}},fs:{readFileSync:fs.readFileSync,writeFileSync:(_url,value)=>{generated=value;}}});
 const manager=generated.slice(generated.indexOf('function manage(q,now){'),generated.indexOf('function maybeCreate('));
 for(const side of ['BUY','SELL']){
  const sign=side==='BUY'?1:-1;
  const signal={side,entry:4101,triggerPrice:4100,target1:4100+sign*20,target2:null,target3:null,target4:null,stopLoss:4100-sign*10,bestPrice:4100,targetHits:[false,false,false,false],targetHitAt:[null,null,null,null]};
  const state={signal}; let managementCalls=0;
  const ctx={state,freshQuote:q=>!q.stale,exitPx:(side,q)=>side==='BUY'?q.bid:q.ask,stopped:(side,p,stop)=>side==='BUY'?p<=stop:p>=stop,n:v=>v==null?null:Number(v),halfwayTp1Reached,tp1HalfwayPrice,reached:(side,p,t)=>t!=null&&(side==='BUY'?p>=t:p<=t),applyManagement:()=>{managementCalls++},close:()=>assert.fail('midpoint must not close')};
  vm.runInNewContext(manager+';this.manage=manage;',ctx);
  const quote=p=>({bid:side==='BUY'?p:p-.2,ask:side==='SELL'?p:p+.2});
  ctx.manage(quote(4100+sign*9.99),1000);assert.equal(signal.halfwayTp1Hit,undefined);
  ctx.manage({...quote(4100+sign*10),stale:true},1500);assert.equal(signal.halfwayTp1Hit,undefined);
  ctx.manage(quote(4100+sign*10),2000);assert.equal(signal.halfwayTp1Hit,true);assert.equal(signal.halfwayTp1AtMs,2000);
  ctx.manage(quote(4100+sign*11),3000);assert.equal(signal.halfwayTp1AtMs,2000);
  assert.equal(signal.stopLoss,4100-sign*10);assert.equal(signal.target1,4100+sign*20);assert.equal(managementCalls,0);
 }
});

test('production bot deduplicates entry and midpoint across overlapping workers and restart',async t=>{
 const directory=fs.mkdtempSync(join(tmpdir(),'xau-delivery-test-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 Object.assign(process.env,{
  TELEGRAM_BOT_TOKEN:'mock',TELEGRAM_CHAT_ID:'mock',TELEGRAM_XAU_DELIVERY_DIR:directory,
  TELEGRAM_XAU_DELIVERY_REDIS_URL:'',TELEGRAM_SEND_CONTROL_PATH:join(directory,'control'),
  TELEGRAM_SESSION_LEVEL_ALERTS_ENABLED:'false',TELEGRAM_TRADE_SIGNALS_ENABLED:'true'
 });
 await import('../telegram-xau-bot-v3.js');
 const runtime=new URL('../.runtime-telegram-xau-bot-v3.mjs',import.meta.url);
 const first=await import(runtime.href+'?first'), second=await import(runtime.href+'?second');
 const asia=Date.parse('2026-11-19T03:00:00Z');
 let now=asia;
 let signal;
 let midpointFailure=false;
 const messages=[];
 t.mock.method(Date,'now',()=>now);
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  if(!url.startsWith('https://api.telegram.org/'))return {ok:true,json:async()=>signal};
  if(!url.endsWith('/sendMessage'))return {ok:true,json:async()=>({ok:true})};
  const {text}=JSON.parse(opts.body);
  messages.push(text);
  if(midpointFailure&&text.includes('50% TO TP1'))throw new Error('ambiguous Telegram timeout');
  return {ok:true,json:async()=>({ok:true,result:{message_id:messages.length}})};
 });
 const makeSignal=(id,overrides={})=>({
  signalId:id,side:'BUY',status:'ACTIVE',entered:true,triggered:true,confidence:90,
  liveFeedFresh:true,quoteAgeMs:10,entry:4099,triggerPrice:4100,stopLoss:4088,target1:4125,
  price:4100,bid:4099.9,ask:4100,issuedAtMs:asia-500,updatedAt:new Date(now).toISOString(),
  halfwayTp1Hit:false,tradeState:{active:true,signalId:id,side:'BUY'},...overrides
 });
 const count=phrase=>messages.filter(message=>message.includes(phrase)).length;
 signal=makeSignal('trade-a');
 await Promise.all([first.tick(),second.tick()]);
 assert.equal(count('ICT EXTERNAL SETUP CONFIRMED'),1);
 now+=1500;
 const midpoint={halfwayTp1Hit:true,halfwayTp1AtMs:now,halfwayTp1Price:4112.5,price:4112.5,bid:4112.5,ask:4112.6};
 signal=makeSignal('other-trade',midpoint);
 await first.tick();
 assert.equal(count('50% TO TP1'),0);
 signal=makeSignal('trade-a',midpoint);
 await Promise.all([first.tick(),second.tick()]);
 const restarted=await import(runtime.href+'?restarted');
 await restarted.tick();
 assert.equal(count('ICT EXTERNAL SETUP CONFIRMED'),1);
 assert.equal(count('50% TO TP1'),1);
 assert.match(messages.find(message=>message.includes('50% TO TP1')),/Entry: 4100\.000[\s\S]+4112\.500/);

 const failureWorker=await import(runtime.href+'?failure');
 signal=makeSignal('trade-b');
 await failureWorker.tick();
 now+=1500;
 midpointFailure=true;
 signal=makeSignal('trade-b',{...midpoint,halfwayTp1AtMs:now});
 await failureWorker.tick();
 assert.equal(count('50% TO TP1'),2);
 await failureWorker.tick();
 assert.equal(count('50% TO TP1'),2);
 signal={...signal,tradeManagement:{action:'STOP',confirmed:true}};
 await failureWorker.tick();
 assert.equal(count('50% TO TP1'),2);
 assert.equal(count('STOP / EXIT TRADE'),1);
});
