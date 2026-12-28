import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const url=new URL('../gold-site-signal-engine-v9.js',import.meta.url);let generated='';
const generator=fs.readFileSync(url,'utf8').replace("import fs from 'node:fs';",'').replaceAll('import.meta.url',JSON.stringify(url.href)).replace(/await import\(\x60\$\{runtimeUrl.href\}\?v=\$\{Date.now\(\)\}\x60\);/,'');
vm.runInNewContext(generator,{URL,fs:{readFileSync:fs.readFileSync,writeFileSync:(_u,value)=>{generated=value;}}});
const a=generated.indexOf('function coreIctMssExecutionAccepted('),b=generated.indexOf('function maybeCreate(',a);
const ctx=vm.createContext({n:v=>v==null?null:Number(v),round:v=>v,Date});
vm.runInContext(generated.slice(a,b),ctx);
const now=1_800_000_000_000,mssT=now-60_000,sweepClose=mssT-60_000;
function candidate(side='BUY'){return {candidateAction:side,entry:100,target1:side==='BUY'?110:90,ict:{hasSweep:true,coreIctEntryReady:true,hasDisplacement:true,dir5:side==='BUY'?-1:1,legSweep:{tf:15,liquidityClass:'EXTERNAL',t:sweepClose-900000,closeT:sweepClose,extreme:side==='BUY'?95:105},sequence1:{firstMss:{mss:true,displacement:true,level:100,closeT:mssT}},m1MssRetest:{confirmed:false}}};}
test('closed M15 sweep followed by displaced closed M1 MSS qualifies with no retest or M5 alignment',()=>{for(const side of ['BUY','SELL'])assert.ok(ctx.coreIctMssExecutionAccepted(candidate(side),100,now));});
test('M30 or internal sweep, stale or intrabar MSS and missing displacement fail closed',()=>{
 for(const mutate of [m=>m.ict.legSweep.tf=30,m=>m.ict.legSweep.liquidityClass='INTERNAL',m=>m.ict.sequence1.firstMss.closeT=now-121000,m=>m.ict.sequence1.firstMss.closeT=now+1000,m=>m.ict.sequence1.firstMss.displacement=false,m=>m.ict.sequence1.firstMss.closeT=sweepClose]){
 const m=candidate();mutate(m);assert.equal(ctx.coreIctMssExecutionAccepted(m,100,now),false);
 }
 assert.equal(ctx.coreIctMssExecutionAccepted(candidate(),94,now),false);
});
test('authoritative generated engine retains quote, journal and duplicate controls',()=>{assert.match(generated,/!freshQuote\(q,now\)/);assert.match(generated,/performanceJournal\.hasSetup/);assert.match(generated,/JOURNAL_EPOCH/);assert.match(generated,/coreMssAccepted\?'M1_MSS_DISPLACEMENT'/);});
