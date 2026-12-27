import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {renderTradeJournalPage} from '../trade-journal.js';
const source=fs.readFileSync(new URL('../site-indicator-start.js',import.meta.url),'utf8');
const ctx=vm.createContext({});
vm.runInContext(source.slice(source.indexOf('function injectIndicator(html)'),source.indexOf('const server =')),ctx);
const html=ctx.injectIndicator('<html></html>');
test('premium dashboard places authoritative signal, price, and chart before advanced disclosures',()=>{
 assert.ok(html.indexOf('class="signal-hero"')<html.indexOf('id="gold-chart"'));
 assert.ok(html.indexOf('id="gold-chart"')<html.indexOf('<details'));
 assert.match(html,/<a class="journalLink" href="\/journal">/);
 assert.match(html,/@media\(max-width:600px\)/);
 assert.match(html,/\.signal-hero\{grid-template-columns:1fr;/);
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
 assert.equal(ids.length,new Set(ids).size,'no duplicate IDs');
 for(const id of ['siteSignalWord','siteSignalPrice','sitePriceLabel','siteLivePlan','siteSignalReason','siteM5Retest','goldTfAgentGrid','dolM15'])assert.ok(ids.includes(id),id);
 assert.equal([...html.matchAll(/<details\b/g)].length,[...html.matchAll(/<\/details>/g)].length);
});
test('journal preserves its live rows, trade metrics and download control',()=>{
 const page=renderTradeJournalPage();
 for(const id of ['closed','wlt','wr','net','avg','pf','unresolved','archive','active','rows','persistence','sync','legacy','download'])assert.match(page,new RegExp('id="'+id+'"'));
 assert.match(page,/\/api\/performance\/journal/);
 assert.match(page,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});
