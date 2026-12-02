import test from 'node:test';
import assert from 'node:assert/strict';
import { auditTrade, summarizeTrades } from '../gold-trade-audit.js';
import fs from 'node:fs';

test('production XAU engine records +0.8R milestone and worst excursion without moving SL',()=>{
  const source=fs.readFileSync(new URL('../gold-site-signal-engine-v9.js',import.meta.url),'utf8');
  assert.match(source,/profitProtection08RHit:false/);
  assert.match(source,/source\.replace\(creation,\"issuedAt:iso\(now\),issuedAtMs:now,profitProtection08RHit:false/);
  assert.match(source,/const creation=\"issuedAt:iso\(now\),issuedAtMs:now,targetHits/);
  assert.match(source,/checkpointMfe>=\.8/);
  assert.match(source,/worstPrice:p/);
  assert.match(source,/s\.worstPrice=Math\.min/);
  assert.match(source,/s\.worstPrice=Math\.max/);
  assert.match(source,/summarizeTrades\(state\.trades\)/);
  assert.match(source,/rMismatchCount:summary\.rMismatchCount/);
  assert.match(source,/core M1 ICT execution gate required/);
});

test('Telegram +0.8R alert is advisory and follows TP/management notifications',()=>{
  const source=fs.readFileSync(new URL('../telegram-xau-bot-v2.js',import.meta.url),'utf8');
  assert.match(source,/\+0\.8R FAVORABLE MOVE/);
  assert.match(source,/لا يغيّر SL أو يغلق الصفقة تلقائيًا/);
  assert.match(source,/await sendTargetHits\(s\);\s*await sendTradeManagement\(s\);\s*await sendProfitProtection08R\(s,now\);/);
});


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
    {status:'CLOSED',side:'BUY',entry:100,originalStopLoss:95,exitPrice:95,result:'WIN',realizedR:1},
    {status:'CLOSED',side:'SELL',entry:100,originalStopLoss:105,exitPrice:95,result:'LOSS',realizedR:-1},
    {status:'CLOSED',side:'BUY',entry:100,originalStopLoss:95,exitPrice:100,result:'WIN',realizedR:1}
  ]);
  assert.equal(summary.total,3);
  assert.equal(summary.wins,1);
  assert.equal(summary.losses,1);
  assert.equal(summary.breakeven,1);
  assert.equal(summary.netR,0);
  assert.equal(summary.rMismatchCount,3);
  assert.equal(summary.resultMismatchCount,3);
});

test('missing exit prices are marked unverified and do not inflate verified net R',()=>{
  const summary=summarizeTrades([
    {status:'CLOSED',side:'BUY',entry:100,originalStopLoss:95,realizedR:2,result:'WIN'}
  ]);
  assert.equal(summary.verifiedCount,0);
  assert.equal(summary.unverifiedCount,1);
  assert.equal(summary.netR,0);
});
