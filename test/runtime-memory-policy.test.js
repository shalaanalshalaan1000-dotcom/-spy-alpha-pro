import test from 'node:test';
import assert from 'node:assert/strict';
import { clockParts } from '../runtime-memory-policy.js';
import fs from 'node:fs';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';

test('cached clocks preserve timezone and DST output', () => {
  for (const timeZone of ['Asia/Riyadh','Asia/Tokyo','Europe/London','America/New_York']) {
    const expected=new Intl.DateTimeFormat('en-GB',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false});
    for(const date of ['2026-03-08T07:00:00Z','2026-10-03T18:00:00Z','2026-11-01T06:00:00Z']) {
      assert.deepEqual(clockParts(Date.parse(date),timeZone),expected.formatToParts(new Date(date)));
    }
  }
});

test('production engine generator applies cached clock and emits valid module without starting services', () => {
  const url=new URL('../gold-site-signal-engine-v9.js',import.meta.url);
  let generated='';
  const generator=fs.readFileSync(url,'utf8')
    .replace("import fs from 'node:fs';",'')
    .replaceAll('import.meta.url',JSON.stringify(url.href))
    .replace(/await import\(`\$\{runtimeUrl.href\}\?v=\$\{Date.now\(\)\}`\);/,'');
  vm.runInNewContext(generator,{URL,fs:{readFileSync:fs.readFileSync,writeFileSync:(_url,value)=>{generated=value;}}});
  assert.match(generated,/const parts=clockParts\(ms,timeZone\)/);
  const check=spawnSync(process.execPath,['--input-type=module','--check'],{input:generated,encoding:'utf8'});
  assert.equal(check.status,0,check.stderr);
  assert.match(generated,/const key=Math\.floor\(t\/60000\)\*60000/);
  assert.match(generated,/state\.samples=\[\.\.\.buckets\.values\(\)\]\.sort/);
  assert.doesNotMatch(generated,/if\(last&&last\.t===x\.t\)Object\.assign\(last,x\)/);
});

// Execute the exact module-level formatter declaration; no workers or HTTP servers start.
test('hot path formatters preserve original locale, timezone, midnight and DST output',()=>{
 const modules=[['gold-agent-orchestrator.js','RIYADH_WEEKDAY_FORMATTER'],['gold-ict-swing-model.js','NY_CONTEXT_FORMATTER'],['gold-luxalgo-native.js','NY_SESSION_FORMATTER'],['server.js','EASTERN_CLOCK_FORMATTER']];
 for(const [file,name] of modules){
  const source=fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
  const declaration=source.split('\n').find(line=>line.startsWith('const '+name+'='));
  assert.ok(declaration);
  const expression=declaration.slice(declaration.indexOf('=')+1,-1);
  const cached=vm.runInNewContext(expression,{Intl});
  for(const stamp of ['2026-03-08T06:59:00Z','2026-03-08T07:01:00Z','2026-11-01T05:59:00Z','2026-11-01T06:01:00Z','2026-10-04T04:00:00Z']){
   const fresh=vm.runInNewContext(expression,{Intl});
   assert.deepEqual(cached.formatToParts(new Date(stamp)),fresh.formatToParts(new Date(stamp)),file);
  }
  assert.equal(source.split(expression).length-1,1,file+' creates exactly one formatter');
 }
});


test('generated engine preserves timestamp of unchanged undated packets but rejects changed undated prices',()=>{
 const url=new URL('../gold-site-signal-engine-v9.js',import.meta.url);let generated='';
 const generator=fs.readFileSync(url,'utf8').replace("import fs from 'node:fs';",'').replaceAll('import.meta.url',JSON.stringify(url.href)).replace(/await import\(`\$\{runtimeUrl.href\}\?v=\$\{Date.now\(\)\}`\);/,'');
 vm.runInNewContext(generator,{URL,fs:{readFileSync:fs.readFileSync,writeFileSync:(_url,value)=>{generated=value;}}});
 const line=generated.split('\n').find(x=>x.startsWith('function ingestQuote('));
 const state={};let now=1000000000000;const records=[];
 const ctx={state,TV_SYMBOL:'OANDA:XAUUSD',Date:{now:()=>now},n:x=>x==null||!Number.isFinite(Number(x))?null:Number(x),freshQuote:(q,t)=>Number.isFinite(q.t)&&t-q.t<=20000,recordLive:(...a)=>records.push(a),console:{log(){}}};
 vm.runInNewContext(line,ctx);
 const send=v=>ctx.ingestQuote({p:[null,{v}]});
 send({lp:3600,lp_time:now/1000});const original=state.quote.t;
 now+=1000;send({lp:3600});assert.equal(state.quote.t,original);assert.equal(records.length,1);
 send({lp:3601});assert.equal(Number.isFinite(state.quote.t),false);assert.equal(records.length,1);
 now+=1000;send({lp:3601,lp_time:now/1000});assert.equal(state.quote.t,now);assert.equal(records.length,2);
 assert.match(generated,/now-Math.max\(state.lastReconnectAttempt\|\|0,state.lastTrustedQuoteReceivedAt\|\|0,state.wsConnectedAt\|\|0\)>MAX_QUOTE_AGE_MS/);
 assert.match(generated,/degraded:true,liveFeedFresh:false,timeframeCandles:\{M1:/);
});
