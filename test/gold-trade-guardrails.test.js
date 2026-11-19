import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { entryZoneAudit, goldSetupAuditScore } from '../gold-trade-guardrails.js';

test('out-of-POI actual M1 retest fills are explicitly audited without hiding actual price',()=>{
  const audit=entryZoneAudit(4129.725,4130.3,4133.675,4136.185);
  assert.equal(audit.inside,false);
  assert.equal(audit.actualEntry,4129.725);
  assert.equal(audit.status,'EXECUTED_OUTSIDE_PLANNED_POI');
  assert.equal(audit.executionPolicy,'M1_MSS_RETEST_HOLD_NOT_ORIGINAL_POI_RETOUCH');
  assert.equal(entryZoneAudit(4131,4130,4132,4136).inside,true);
});

test('audit score distinguishes target practicality and zone drift but does not gate entry',()=>{
  const ict={legSweep:{liquidityClass:'EXTERNAL'},sequence1:{firstMss:{mss:true,closeT:12345}},hasDisplacement:true,coreIctEntryReady:true};
  const a=goldSetupAuditScore({ict,entry:4120,stopLoss:4125,target1:4110,entryLow:4119.8,entryHigh:4120.2,sessionAllowed:true});
  const b=goldSetupAuditScore({ict,entry:4120,stopLoss:4125,target1:4070,entryLow:4123,entryHigh:4124,sessionAllowed:true});
  assert.ok(a.score>b.score);
  assert.equal(a.calibratedWinProbability,false);
  assert.equal(a.entryGate,false);
  assert.ok(a.score<=100);
});

test('production engine persists one halfway event and validates the stop against the sweep',()=>{
  const src=fs.readFileSync(new URL('../gold-site-signal-engine-v9.js',import.meta.url),'utf8');
  assert.match(src,/halfwayTp1Hit:false/);
  assert.match(src,/halfwayTp1AtMs=now/);
  assert.match(src,/if\(!s\.halfwayTp1Hit&&halfwayTp1Reached/);
  assert.match(src,/side==='BUY'\?sl>=sweepExtreme:sl<=sweepExtreme/);
  assert.match(src,/goldSetupAuditScore/);
  assert.match(src,/coreRetestAccepted/);
  assert.doesNotMatch(src,/applyManagement\(s,0,/);
});
