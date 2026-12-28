import fs from 'node:fs';
import path from 'node:path';
import { auditTrade, summarizeTrades } from './gold-trade-audit.js';

// Start at the published full XAU market opening (Monday 02:05 Riyadh); actual entries still require fresh live market data.
// This intentionally excludes every signal issued before the new Monday session.
export const JOURNAL_EPOCH = '2026-12-27T23:05:00.000Z';
const epochMs = Date.parse(JOURNAL_EPOCH);
const version = 'XAU_SIGNAL_JOURNAL_V2';
const finite = x => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x)) ? Number(x) : null;
const issued = t => finite(t?.issuedAtMs) ?? Date.parse(t?.issuedAt || '');
const validRow = t => t && typeof t.signalId === 'string' && t.signalId.startsWith('XAU-') && ['BUY','SELL'].includes(t.side) && Number.isFinite(issued(t));
const terminal = t => String(t?.status || '').toUpperCase() === 'CLOSED' || Number.isFinite(finite(t?.closedAtMs)) || Boolean(t?.closedAt);
const keep = (t, status) => {
  const fields = ['signalId','setupId','side','strategy','tradeStyle','entryConfirmation','entry','triggerPrice','originalStopLoss','initialStopLoss','stopLoss','managedStopLoss','target1','target2','target3','target4','targetLabels','targetHits','issuedAt','issuedAtMs','closedAt','closedAtMs','exitPrice','outcome','result','realizedR','realizedUsd','bestPrice','worstPrice','halfwayTp1Hit','profitProtection08RHit','signalConfidence','confidence','managementStage','initialRiskUsd'];
  const row = Object.fromEntries(fields.filter(k=>t[k]!==undefined).map(k=>[k,t[k]]));
  row.status = status;
  if(status==='CLOSED') {
    const audit=auditTrade(row);
    row.verified=audit.verified;
    row.calculatedR=audit.calculatedR;
    row.result=audit.result;
    row.mfeR=audit.mfeR;
    row.maeR=audit.maeR;
  }
  return row;
};

export function createPerformanceJournal({
  filename = process.env.GOLD_TRADE_JOURNAL_PATH || '/tmp/gold-alpha-performance-journal-v2.json'
} = {}) {
  const rows=new Map(),rejections=new Map();
  const MAX_REJECTIONS=200;
  const rejectionKey=x=>x.setupId+'|'+x.reason;
  const validRejection=x=>x&&typeof x.setupId==='string'&&x.setupId.length<=160&&['BUY','SELL'].includes(x.side)&&typeof x.reason==='string'&&x.reason.length<=160&&Number.isFinite(x.observedAtMs)&&Number.isFinite(x.mssAtMs)&&x.mssAtMs>=epochMs;
  let persistenceError=null, readonly=false, lastSavedAt=null;
  function load(){
    try{
      const data=JSON.parse(fs.readFileSync(filename,'utf8'));
      if(data?.version!==version||!Array.isArray(data.rows))throw new Error('unrecognized journal format');
      for(const row of data.rows)if(validRow(row))rows.set(row.signalId,row);
      for(const row of Array.isArray(data.rejections)?data.rejections.slice(-MAX_REJECTIONS):[])if(validRejection(row))rejections.set(rejectionKey(row),row);
      lastSavedAt=data.savedAt||null;
    }catch(e){if(e.code!=='ENOENT'){persistenceError='Cannot read existing journal; preserved without overwriting';readonly=true;}}
  }
  function save(){
    if(readonly)return false;
    const tmp=filename+'.tmp-'+process.pid;
    try{
      fs.mkdirSync(path.dirname(filename),{recursive:true});
      const savedAt=new Date().toISOString();
      fs.writeFileSync(tmp,JSON.stringify({version,savedAt,rows:[...rows.values()],rejections:[...rejections.values()]}),{encoding:'utf8',mode:0o600});
      fs.renameSync(tmp,filename);lastSavedAt=savedAt;persistenceError=null;return true;
    }catch(e){persistenceError='Journal write failed';try{fs.unlinkSync(tmp)}catch{}return false;}
  }
  function record(t, {persist=true}={}){
    if(!validRow(t))return false;
    const old=rows.get(t.signalId);
    const status=terminal(t)?'CLOSED':'ACTIVE';
    if(old?.status==='CLOSED'&&status!=='CLOSED')return false;
    const row=keep({...old,...t},status);
    rows.set(t.signalId,row);
    if(persist)save();
    return true;
  }
  function importRows(incoming=[]){
    for(const row of Array.isArray(incoming)?incoming:[])record(row,{persist:false});
    if(rows.size)save();
  }
  // Diagnostic-only: never put rejected setups in the performance/trade totals.
  function recordRejection(event,{persist=true}={}){
    if(!validRejection(event)||[...rows.values()].some(row=>row.setupId===event.setupId))return false;
    const key=rejectionKey(event);
    if(rejections.has(key))return false; // one event per setup/reason, not per poll
    const row={setupId:event.setupId,side:event.side,reason:event.reason,
      observedAtMs:event.observedAtMs,mssAtMs:event.mssAtMs,
      sweepAtMs:finite(event.sweepAtMs),sweptLevel:finite(event.sweptLevel),
      entryReference:finite(event.entryReference),observedPrice:finite(event.observedPrice),
      target1:finite(event.target1),targetLabel:typeof event.targetLabel==='string'?event.targetLabel.slice(0,80):null,
      detail:typeof event.detail==='string'?event.detail.slice(0,300):null};
    rejections.set(key,row);
    while(rejections.size>MAX_REJECTIONS)rejections.delete(rejections.keys().next().value);
    if(persist)save();
    return true;
  }
  function importRejections(incoming=[]){
    for(const row of Array.isArray(incoming)?incoming:[])recordRejection(row,{persist:false});
    if(rejections.size)save();
  }
  function snapshot(active=null){
    const current=[],archived=[];
    for(const raw of rows.values()){
      const row=raw.status==='ACTIVE'&&active?.signalId!==raw.signalId?{...raw,status:'UNRESOLVED'}:raw;
      (issued(row)>=epochMs?current:archived).push(row);
    }
    if(validRow(active)&&issued(active)>=epochMs&&!current.some(t=>t.signalId===active.signalId))current.push(keep(active,'ACTIVE'));
    current.sort((a,b)=>issued(b)-issued(a));
    const summary=summarizeTrades(current);
    const verified=summary.audits.filter(t=>t.verified);
    const winR=verified.reduce((sum,t)=>sum+Math.max(t.calculatedR,0),0);
    const lossR=verified.reduce((sum,t)=>sum+Math.max(-t.calculatedR,0),0);
    return {epoch:JOURNAL_EPOCH,timezone:'Asia/Riyadh',source:'SITE_SIGNALS_ONLY',version,archiveCount:archived.length,
      trades:current,rejections:[...rejections.values()].sort((a,b)=>b.observedAtMs-a.observedAtMs),rejectionCount:rejections.size,active:current.find(t=>t.status==='ACTIVE')||null,unresolved:current.filter(t=>t.status==='UNRESOLVED').length,
      closed:summary.total,wins:summary.wins,losses:summary.losses,breakeven:summary.breakeven,
      protectedExits:current.filter(t=>t.status==='CLOSED'&&t.outcome==='MANAGED_STOP').length,
      winRate:summary.total?summary.winRate:null,netR:summary.netR,avgR:summary.avgR,
      rVerified:summary.verifiedCount,rUnverified:summary.unverifiedCount,rMismatchCount:summary.rMismatchCount,resultMismatchCount:summary.resultMismatchCount,
      profitFactor:lossR>0?winR/lossR:null,
      persistence:{mode:process.env.GOLD_TRADE_JOURNAL_PATH?'CONFIGURED_PATH':'EPHEMERAL_LOCAL',lastSavedAt,error:persistenceError}};
  }
  load();
  return {record,importRows,recordRejection,importRejections,snapshot,hasSetup:id=>[...rows.values()].some(row=>row.setupId===id)};
}
