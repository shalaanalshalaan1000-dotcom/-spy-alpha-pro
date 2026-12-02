import test from 'node:test';
import assert from 'node:assert/strict';
import { auditTrade, summarizeTrades } from '../gold-trade-audit.js';

test('exit-derived R overrides a corrupted stored R and flags the discrepancy',()=>{
  const trade={status:'CLOSED',side:'SELL',entry:100,triggerPrice:100,originalStopLoss:105,
    exitPrice:105,target1:80,bestPrice:96,realizedR:4.34,result:'WIN'};
  const audit=auditTrade(trade);
  assert.equal(audit.verified,true);
  assert.equal(audit.calculatedR,-1);
  assert.equal(audit.realizedR,-1);
  assert.equal(audit.result,'LOSS');
  assert.equal(audit.rMismatch,true);
  assert.equal(audit.resultMismatch,true);
  assert.equal(audit.mfeR,.8);
});

test('MFE and MAE use direction-aware movement for BUY and SELL',()=>{
  const buy=auditTrade({status:'CLOSED',side:'BUY',entry:100,originalStopLoss:95,exitPrice:95,bestPrice:104,worstPrice:94});
  assert.equal(buy.mfeR,.8);
  assert.equal(buy.maeR,1.2);
  const sell=auditTrade({status:'CLOSED',side:'SELL',entry:100,originalStopLoss:105,exitPrice:105,bestPrice:96,worstPrice:106});
  assert.equal(sell.mfeR,.8);
  assert.equal(sell.maeR,1.2);
});

test('summary counts and net R are based on exit-derived results, not stale labels',()=>{
  const summary=summarizeTrades([
    {status:'CLOSED',side:'BUY',entry:100,originalStopLoss:95,exitPrice:105,result:'LOSS',realizedR:-1},
    {status:'CLOSED',side:'SELL',entry:100,originalStopLoss:105,exitPrice:95,result:'LOSS',realizedR:1},
    {status:'CLOSED',side:'BUY',entry:100,originalStopLoss:95,exitPrice:100,result:'WIN',realizedR:1}
  ]);
  assert.equal(summary.total,3);
  assert.equal(summary.wins,1);
  assert.equal(summary.losses,1);
  assert.equal(summary.breakeven,1);
  assert.equal(summary.netR,0);
  assert.equal(summary.rMismatchCount,2);
  assert.equal(summary.resultMismatchCount,2);
});

test('missing exit prices are marked unverified and do not inflate verified net R',()=>{
  const summary=summarizeTrades([
    {status:'CLOSED',side:'BUY',entry:100,originalStopLoss:95,realizedR:2,result:'WIN'}
  ]);
  assert.equal(summary.verifiedCount,0);
  assert.equal(summary.unverifiedCount,1);
  assert.equal(summary.netR,0);
});
