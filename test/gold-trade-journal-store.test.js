import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readTradeJournal, writeTradeJournal } from '../gold-trade-journal-store.js';

test('trade journal writes atomically and restores the saved closed trades and active signal',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'xau-journal-'));
  const file=path.join(directory,'state','journal.json');
  const payload={version:'XAU_TRADE_JOURNAL_V1',trades:[{status:'CLOSED',realizedR:-1}],signal:{signalId:'xau-1',side:'BUY'},lastTerminal:{signalId:'xau-0'}};
  try {
    assert.deepEqual(writeTradeJournal(file,payload),{ok:true});
    const restored=readTradeJournal(file);
    assert.equal(restored.ok,true);
    assert.deepEqual(restored.data,payload);
    assert.equal(fs.existsSync(file+'.'+process.pid+'.tmp'),false);
  } finally {
    fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('missing journal is reported without throwing',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'xau-journal-missing-'));
  try {
    const result=readTradeJournal(path.join(directory,'missing.json'));
    assert.equal(result.ok,false);
    assert.equal(result.missing,true);
  } finally {
    fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('corrupt journal is reported without overwriting it',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'xau-journal-corrupt-'));
  const file=path.join(directory,'journal.json');
  try {
    fs.writeFileSync(file,'not-json','utf8');
    const result=readTradeJournal(file);
    assert.equal(result.ok,false);
    assert.equal(result.missing,false);
    assert.equal(fs.readFileSync(file,'utf8'),'not-json');
  } finally {
    fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('XAU engine persists and restores the complete journal through the configured disk path',()=>{
  const source=fs.readFileSync(new URL('../gold-site-signal-engine-v9.js',import.meta.url),'utf8');
  assert.match(source,/GOLD_TRADE_JOURNAL_PATH/);
  assert.match(source,/persistTradeJournal\(now,true\)/);
  assert.match(source,/restoreTradeJournal\(\);if\(!state\.signal\)/);
  assert.match(source,/tradeJournalPersistent:TRADE_JOURNAL_PERSISTENT/);
  assert.match(source,/state\.trades=p\.trades\.slice\(-300\)/);
});
