import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ui=fs.readFileSync(new URL('../site-indicator-start.js',import.meta.url),'utf8');
const script=ui.split('const js = `')[1].split('`;')[0].replace(/^<script>|<\/script>$/g,'');
async function render(payload){
  const nodes=new Map();
  const document={getElementById(id){if(!nodes.has(id))nodes.set(id,{textContent:'',innerHTML:'',className:''});return nodes.get(id);}};
  const sandbox=vm.createContext({document,fetch:async()=>({json:async()=>payload}),setTimeout:()=>{},Date});
  vm.runInContext(script,sandbox);
  await new Promise(resolve=>setImmediate(resolve));
  return nodes;
}
test('waiting state does not claim a FVG requirement or display missing prices as zero',async()=>{
 const nodes=await render({status:'WAIT',signal:'WAIT',updatedAt:new Date().toISOString(),timeframeAgents:{timeframes:{M30:{status:'INSUFFICIENT_DATA',liquidity:{high:null,low:null}}}},ict:{m1FvgRetest:true}});
 assert.match(nodes.get('siteM5Retest').textContent,/قراءة فقط، لا يشترط retest/);
 assert.match(nodes.get('siteM5Retest').textContent,/FVG/);
 assert.match(nodes.get('dolM15').textContent,/M15/);
 assert.match(nodes.get('goldTfAgentGrid').innerHTML,/M30 AGENT/);
 assert.doesNotMatch(nodes.get('goldTfAgentGrid').innerHTML,/0\.00/);
});
test('closed M1 MSS, later retest and immediately subsequent completed hold are displayed faithfully',async()=>{
 const now=Date.now(),mssClose=now-180000;
 const ict={dir5:1,legSweep:{tf:15,name:'m15RangeLow',liquidityClass:'EXTERNAL'},sequence1:{firstMss:{mss:true,displacement:true,closeT:mssClose,level:4190}},m1MssRetest:{confirmed:true,t:mssClose,holdT:mssClose+60000},coreIctEntryReady:true};
 const nodes=await render({status:'WAIT',signal:'WAIT',updatedAt:new Date(now).toISOString(),ict});
 assert.match(nodes.get('dolM15').textContent,/M15.*M5 BUY/);
 assert.match(nodes.get('siteZoneTrigger').textContent,/M1 MSS \+ DISPLACEMENT CONFIRMED/);
 const broken=await render({status:'WAIT',signal:'WAIT',updatedAt:new Date(now).toISOString(),ict:{...ict,m1MssRetest:{...ict.m1MssRetest,holdT:mssClose+120000}}});
 assert.match(broken.get('siteZoneTrigger').textContent,/M1 MSS \+ DISPLACEMENT CONFIRMED/);
});
test('neutral authoritative M5 and independent bullish reading are distinguished with available data',async()=>{
 const now=Date.now();
 const nodes=await render({status:'WAIT',signal:'WAIT',liveFeedFresh:true,updatedAt:new Date(now).toISOString(),
  ict:{dir5:0,legSweep:{tf:15,name:'m15RangeHigh',level:3640.545,liquidityClass:'EXTERNAL'},sequence1:{firstMss:null}},
  timeframeAgents:{timeframes:{M5:{status:'ACTIVE',bias:'BULLISH',barsAvailable:120},M15:{status:'ACTIVE',bias:'BEARISH',barsAvailable:79}}}});
 const grid=nodes.get('goldTfAgentGrid').innerHTML;
 assert.match(grid,/سياق M5 فقط: NEUTRAL — الاتجاه غير مكتمل/);
 assert.match(grid,/قراءة استرشادية: BULLISH/);
 assert.match(grid,/سحب خارجي للمحرك: m15RangeHigh @ 3640.55/);
 assert.match(grid,/بيانات متاحة/);
 assert.match(nodes.get('dolM15').textContent,/M5 NEUTRAL/);
 assert.equal(nodes.get('siteSignalWord').textContent,'WAIT');
});

test('expired direct MSS is visibly not presented as an entry-ready setup',async()=>{
 const nodes=await render({status:'WAIT',updatedAt:new Date().toISOString(),ict:{coreIctEntryReady:false,entryWindow:{state:'EXPIRED'},legSweep:{tf:15,liquidityClass:'EXTERNAL',name:'m15RangeHigh'},sequence1:{firstMss:{mss:true,displacement:true,level:3636.38}}}});
 assert.match(nodes.get('siteZoneTrigger').textContent,/EXPIRED/);
 assert.match(nodes.get('dolSequenceGate').textContent,/EXPIRED/);
 assert.match(nodes.get('dolM5').textContent,/EXPIRED/);
});
