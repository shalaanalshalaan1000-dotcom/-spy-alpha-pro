// One production writer and Telegram sender. The secondary Render URL is read-only
// and cannot promote a trade or register the Telegram webhook.
import http from 'node:http';
import { goldRuntimeRole, GOLD_PRIMARY_HOST } from './gold-runtime-authority.js';
const role=goldRuntimeRole();
process.env.AGENT_EXECUTION_ENABLED='false';
process.env.BTC_TELEGRAM_ENABLED='false';
if(role==='PRIMARY'){
  await import('./site-indicator-start.js');
}else{
  const port=Number(process.env.PORT||3000);
  http.createServer((req,res)=>{
    const u=new URL(req.url||'/', 'http://localhost');
    if(u.pathname==='/api/health'){res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});return res.end(JSON.stringify({ok:true,role:'READ_ONLY',primary:'https://'+GOLD_PRIMARY_HOST,telegram:false,engineWriter:false}));}
    if(u.pathname.startsWith('/api/btc')){res.writeHead(410,{'content-type':'application/json'});return res.end(JSON.stringify({status:'REMOVED',reason:'XAUUSD only'}));}
    if(req.method==='GET'||req.method==='HEAD'){res.writeHead(308,{location:'https://'+GOLD_PRIMARY_HOST+u.pathname+u.search,'cache-control':'no-store'});return res.end();}
    res.writeHead(410,{'content-type':'application/json'});return res.end(JSON.stringify({status:'READ_ONLY',reason:'Use canonical primary service'}));
  }).listen(port,'0.0.0.0');
}
