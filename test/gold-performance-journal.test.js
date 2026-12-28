import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createPerformanceJournal,JOURNAL_EPOCH} from '../gold-performance-journal.js';
import {goldRuntimeRole} from '../gold-runtime-authority.js';
const epoch=Date.parse(JOURNAL_EPOCH);
test('new Monday journal excludes historical trades, deduplicates, restores and never invents closes',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xau-journal-test-'));try{
  const filename=path.join(dir,'journal.json'),j=createPerformanceJournal({filename});
  const old={signalId:'XAU-old',side:'BUY',issuedAtMs:epoch-1,status:'CLOSED',entry:100,originalStopLoss:95,exitPrice:110};
  const active={...old,signalId:'XAU-new',issuedAtMs:epoch,status:'ACTIVE',exitPrice:null};
  j.record(old);j.record(active);
  assert.equal(j.snapshot(active).archiveCount,1);assert.equal(j.snapshot(active).closed,0);assert.equal(j.snapshot(active).active.signalId,'XAU-new');
  assert.equal(createPerformanceJournal({filename}).snapshot().unresolved,1);
  j.record({...active,status:'CLOSED',exitPrice:110,closedAtMs:epoch+100});
  j.record(active);const result=createPerformanceJournal({filename}).snapshot();
  assert.equal(result.closed,1);assert.equal(result.netR,2);assert.equal(result.wins,1);assert.equal(result.trades.length,1);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('only canonical Render service can write signals; unknown Render deployment fails read-only',()=>{
 assert.equal(goldRuntimeRole({RENDER_EXTERNAL_HOSTNAME:'spy-alpha-pro-1.onrender.com'}),'PRIMARY');
 assert.equal(goldRuntimeRole({RENDER_EXTERNAL_HOSTNAME:'spy-alpha-pro.onrender.com',GOLD_RUNTIME_ROLE:'PRIMARY'}),'READ_ONLY');
 assert.equal(goldRuntimeRole({RENDER:'true'}),'READ_ONLY');
 assert.equal(goldRuntimeRole({}),'PRIMARY');
});

test('rejected direct MSS is persisted, deduplicated and never counted as a trade',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xau-rejection-test-'));try{
  const filename=path.join(dir,'journal.json'),j=createPerformanceJournal({filename});
  const event={setupId:'SELL|'+epoch,side:'SELL',reason:'M1_ENTRY_WINDOW_EXPIRED',observedAtMs:epoch+180000,mssAtMs:epoch,entryReference:3633.235,observedPrice:3596.88};
  assert.equal(j.recordRejection(event),true);
  assert.equal(j.recordRejection({...event,observedAtMs:epoch+240000}),false);
  assert.equal(j.recordRejection({...event,reason:'NO_CHASE'}),true);
  const restored=createPerformanceJournal({filename});const snapshot=restored.snapshot();
  assert.equal(snapshot.rejectionCount,2);assert.equal(snapshot.trades.length,0);assert.equal(snapshot.closed,0);
  assert.equal(snapshot.rejections[0].reason,'M1_ENTRY_WINDOW_EXPIRED');assert.equal(snapshot.rejections[0].entryReference,3633.235);
  restored.record({signalId:'XAU-confirmed',setupId:event.setupId,side:'SELL',issuedAtMs:epoch,status:'ACTIVE'});
  assert.equal(restored.recordRejection({...event,reason:'POST_SIGNAL'}),false);
  assert.equal(restored.snapshot().rejectionCount,2);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
