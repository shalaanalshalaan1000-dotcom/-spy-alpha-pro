import http from 'node:http';
import { spawn } from 'node:child_process';
import { renderTradeJournalPage } from './trade-journal.js';
import { configureTelegramWebhook, handleTelegramWebhook } from './telegram-command-webhook.js';
import { orchestrateGoldAgents, applyAgentExecutionGate } from './gold-agent-orchestrator.js';
import { buildTomorrowOutlook } from './gold-tomorrow-outlook.js';
import { withGoldTimeframeAlignment } from './gold-timeframe-alignment.js';
import { buildGoldDolMap } from './gold-dol-map.js';
import { assessGoldLiquidity } from './gold-liquidity-window.js';
import { buildGoldTimeframeAgents } from './gold-timeframe-agents.js';

const PORT = Number(process.env.PORT || 3000);
const INNER_PORT = Number(process.env.GOLD_ALPHA_INNER_PORT || 3100);
const BUILD_TAG = 'site-indicator-v28-timeframe-agents';

const app = spawn(process.execPath, ['gold-unified-start.js'], {
  env: { ...process.env, PORT: String(INNER_PORT) },
  stdio: ['ignore', 'inherit', 'inherit']
});

app.on('exit', code => console.error('gold unified child exited', code));

function shutdown(signal) {
  if (!app.killed) app.kill(signal);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

function proxy(req) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: '127.0.0.1',
      port: INNER_PORT,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `127.0.0.1:${INNER_PORT}` }
    };
    const upstream = http.request(options, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode || 502,
        headers: response.headers,
        body: Buffer.concat(chunks)
      }));
    });
    upstream.on('error', reject);
    upstream.setTimeout(10000, () => upstream.destroy(new Error('upstream timeout')));
    if (req.method === 'GET' || req.method === 'HEAD') upstream.end();
    else req.pipe(upstream);
  });
}

function getJson(path) {
  return new Promise((resolve, reject) => {
    const request = http.get({ hostname: '127.0.0.1', port: INNER_PORT, path, headers: { accept: 'application/json' } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        try {
          resolve({ status: response.statusCode || 500, data: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') });
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on('error', reject);
    request.setTimeout(8000, () => request.destroy(new Error('indicator upstream timeout')));
  });
}

function publicJson(value){
  const privateSizing=new Set(['balanceUsd','accountBalanceUsd','accountBalance','recommendedLot','maxLot','safeLot','actualRiskUsd','estimatedRiskUsd','estimatedRiskPct','safeRiskUsd','maxRiskUsd','riskBudgetUsd','riskAmountUsd','lotSizing']);
  return JSON.stringify(value,(key,val)=>privateSizing.has(key)?undefined:val);
}
function mapIndicator(source = {}) {
  const sourceStatus = String(source.status || '').toUpperCase();
  const tradeState = source.tradeState || source.agentStack?.tradeState || {};
  const activeTrade = Boolean(
    source.signalId && tradeState?.active === true && tradeState.signalId===source.signalId && source.entered===true && source.triggered===true && ['ACTIVE','MANAGING','CONFIRMED'].includes(sourceStatus)
  );
  const authoritativeSide = activeTrade && ['BUY','SELL'].includes(tradeState?.side)
    ? tradeState.side
    : activeTrade && ['BUY','SELL'].includes(source.side)
      ? source.side
      : null;
  const raw = authoritativeSide || (['BUY', 'SELL'].includes(source.action)
    ? source.action
    : ['BUY', 'SELL'].includes(source.candidateAction)
      ? source.candidateAction
      : null);

  const newsRisk = source.newsRisk || null;
  const blockedByNews = Boolean(newsRisk?.blockEntries);
  const signal = activeTrade ? (raw === 'BUY' ? 'BULL' : raw === 'SELL' ? 'BEAR' : 'WAIT') : 'WAIT';
  const confidence = Number(source.signalConfidence ?? source.confidence ?? 0);
  const scenarioPlan = source.scenarioPlan || source.momentum?.scenarioPlan || null;
  const agentStack = orchestrateGoldAgents(source);
  const alignment = withGoldTimeframeAlignment(source).timeframeAlignment;

  return {
    signal,
    source: 'GOLD_ALPHA_SITE',
    executable: false,
    confidence: Number.isFinite(confidence) ? confidence : 0,
    halfwayTp1Hit: source.halfwayTp1Hit === true,
    halfwayTp1Level: source.halfwayTp1Level ?? null,
    price: Number.isFinite(Number(source.price)) ? Number(source.price) : null,
    timeframe: 'M15/M30 external sweep · M5 structural direction · M1 break/retest/hold · H1 advisory',
    plan: activeTrade?{signalId:source.signalId||tradeState.signalId,entry:source.triggerPrice??source.entry??tradeState.entry,stop:source.stopLoss??tradeState.managedStopLoss??tradeState.initialStopLoss,initialStop:source.originalStopLoss??tradeState.initialStopLoss,targets:[source.target1,source.target2,source.target3,source.target4],hits:source.targetHits||[],priceBasis:'OANDA indicative quote, not Exness fill'}:null,
    provider: source.provider || null,
    liveFeedFresh: source.liveFeedFresh === true && source.degraded !== true,
    status: activeTrade ? (source.status || 'ACTIVE') : 'WAIT',
    tradeState: activeTrade ? {...tradeState,active:true,side:authoritativeSide||tradeState?.side||source.side||null} : tradeState,
    timeframeAlignment: alignment,
    dol: buildGoldDolMap(source),
    timeframeAgents: buildGoldTimeframeAgents(source),
    // Keep the clock-based next liquidity session visible while price feed is stale/closed.
    goldLiquidity: source.goldLiquidity || assessGoldLiquidity({samples:[],now:Date.now(),quote:{provider:source.provider}}),
    scenarioPlan,
    tradeStyle: source.tradeStyle || source.strategy || 'MULTI_MODEL_CONFLUENCE',
    newsRisk,
    ict: source.ict || source.liquidityContext || null,
    riskFramework: source.riskFramework || source.ict?.month2Risk || source.liquidityContext?.month2Risk || null,
    ictMonth3: source.ictMonth3 || source.confluence?.month3Sponsorship || agentStack.agents?.month3Sponsorship || null,
    luxalgo: source.luxalgo || null,
    confluence: source.confluence || null,
    multiTimeframe: source.multiTimeframe || source.confluence?.multiTimeframe || null,
    importantCandles: source.importantCandles || null,
    chartPatterns: source.chartPatterns || null,
    month5Context: source.month5Context || source.confluence?.month5Context || null,
    snr: agentStack.agents?.snr || null,
    architecture: agentStack.architecture,
    agentMode: agentStack.mode,
    agentDecision: {...agentStack.decision,side:activeTrade?authoritativeSide:null,stage:activeTrade?'ACTIVE':'WAIT',action:activeTrade?authoritativeSide:'WAIT',ready:activeTrade,executable:false,reason:source.reason||'Waiting for authoritative XAU signal'},
    decisionSchema: agentStack.decisionSchema,
    agents: agentStack.agents,
    tomorrowOutlook: buildTomorrowOutlook({...source,agents:agentStack.agents}),
    reason: blockedByNews ? (newsRisk.reason || 'USD news blackout') : (source.reason || 'بانتظار اكتمال شروط إشارة الموقع'),
    updatedAt: source.updatedAt || new Date().toISOString()
  };
}

function injectIndicator(html) {
  if (html.includes('siteOwnedIndicator')) return html;
  // Drop the old equity/options dashboard and its client polling entirely.
  html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gold Alpha Pro · Pure ICT</title></head><body><header class="masthead"><div class="brand"><div class="brandmark" aria-hidden="true">GA</div><div><h1>Gold Alpha <em>Pro</em></h1><small>منصة الذهب · <bdi>PURE ICT • XAUUSD</bdi></small></div></div><nav aria-label="روابط المنصة"><a href="#gold-chart">الشارت</a><a class="journalLink" href="/journal">سجل الإشارات <span aria-hidden="true">↗</span></a></nav></header><main></main><footer>إشارات الموقع للقراءة فقط، والأسعار استرشادية. لا تعني تنفيذ صفقة لدى الوسيط أو ربحًا مضمونًا.</footer></body></html>';


  const css = `<style>
:root{color-scheme:dark;--bg:#0b0d0e;--surface:#121617;--surface-2:#171b1c;--text:#f2f0e9;--muted:#9fa6a7;--gold:#e7c47a;--line:#33352f;--green:#5ed9ac;--red:#ff8293;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:var(--bg);color:var(--text)}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:radial-gradient(ellipse at 80% 2%,#292417 0,transparent 28rem),var(--bg);padding:0 16px;line-height:1.65}a{color:var(--gold);text-decoration:none}a:focus-visible,summary:focus-visible{outline:2px solid var(--gold);outline-offset:4px}header,main,footer{max-width:1200px;margin:auto}
.masthead{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:22px 0;border-bottom:1px solid var(--line)}.brand{display:flex;align-items:center;gap:12px;min-width:0}.brandmark{display:grid;place-items:center;width:44px;height:44px;flex:none;border-radius:12px;background:linear-gradient(145deg,#f6dc98,#b18b43);color:#15120c;font:700 17px Georgia,serif;letter-spacing:-1px;box-shadow:0 6px 24px #d8ab4820}.brand h1{margin:0;font:700 clamp(20px,3vw,29px)/1.1 Georgia,serif;direction:ltr;letter-spacing:-.8px}.brand em{font-style:normal;color:var(--gold)}.brand small{display:block;color:var(--muted);font-size:11px;margin-top:6px}.masthead nav{display:flex;align-items:center;gap:14px;font-size:13px;white-space:nowrap}
.journalLink{display:inline-flex;align-items:center;gap:7px;padding:9px 14px;border:1px solid #ab8a48;border-radius:9px;color:#19160f;background:var(--gold);font-size:12px;font-weight:800}.journalLink:hover{background:#f4d78e}
#siteOwnedIndicator{margin:24px 0;direction:rtl;min-width:0}.siteIndicatorTop{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}.siteIndicatorTop h3{font-size:13px;font-weight:700;color:var(--muted);margin:0}.siteIndicatorTop .journalLink{display:none}
.signal-hero{display:grid;grid-template-columns:1.25fr 1fr;gap:18px;border:1px solid #5b4d2e;border-radius:18px;background:linear-gradient(135deg,#211d14,#121617 60%);padding:24px;box-shadow:0 16px 42px #0002}.eyebrow{display:block;color:var(--gold);font-size:11px;font-weight:750;letter-spacing:.08em}.signal-hero h2{font-size:12px;color:var(--muted);font-weight:600;margin:10px 0 0}#siteSignalWord{font-size:clamp(28px,6vw,47px);font-weight:750;letter-spacing:.035em;line-height:1.25;margin:6px 0 9px;overflow-wrap:anywhere}.siteBull{color:var(--green)}.siteBear{color:var(--red)}.siteWait{color:#e9cf8d}.siteNewsBlock{color:#efad81}#siteLivePlan{font-size:14px;margin:6px 0;color:var(--text);overflow-wrap:anywhere}#siteSignalReason{font-size:12px;line-height:1.7;color:var(--muted);overflow-wrap:anywhere;margin:8px 0 0}.hero-metrics{display:grid;grid-template-columns:1fr 1fr;gap:8px;align-content:start}.hero-metrics div{padding:12px;border:1px solid var(--line);background:#1013139c;border-radius:12px;min-width:0}.hero-metrics span{font-size:11px;color:var(--muted);display:block}.hero-metrics strong{display:block;font-size:17px;line-height:1.5;margin-top:3px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.hero-metrics .price{grid-column:span 2}.hero-metrics .price strong{font-size:27px;direction:ltr;text-align:right;letter-spacing:-.5px}
.gold-plot,.dolRead,.tomorrowRead,.insight{margin:16px 0;border:1px solid var(--line);border-radius:16px;background:var(--surface);min-width:0}.gold-plot{padding:16px}.plot-head,.tomorrowHead{display:flex;justify-content:space-between;align-items:center;gap:9px}.plot-head h2,.dolRead h4{margin:0;font-size:17px}.plot-head small,.tomorrowHead span{color:var(--muted);font-size:11px}.gold-plot iframe{width:100%;height:470px;border:1px solid var(--line);border-radius:10px;margin-top:12px;background:#080a0a;display:block}.gold-plot p,.dolRead p,.tomorrowRead p{font-size:12px;color:var(--muted);margin:10px 0 0;line-height:1.7}
.dolRead,.tomorrowRead{padding:15px}.dolRead h4{margin-bottom:8px}.dolGrid,.tomorrowGrid,.siteIndicatorMeta{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-top:10px}.dolGrid div,.tomorrowGrid div,.siteIndicatorMeta div,.goldTfAgent{padding:12px;background:var(--surface-2);border:1px solid var(--line);border-radius:10px;min-width:0}.dolGrid span,.tomorrowGrid span,.siteIndicatorMeta span{display:block;color:var(--muted);font-size:11px}.dolGrid strong,.tomorrowGrid strong,.siteIndicatorMeta strong{display:block;font-size:13px;line-height:1.6;margin-top:4px;overflow-wrap:anywhere}.goldTfAgentGrid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-top:12px}.goldTfAgent strong{font-size:12px;color:var(--gold);display:block;margin-bottom:5px;overflow-wrap:anywhere}.goldTfAgent span{display:block;overflow-wrap:anywhere;font-size:11px;color:var(--muted);line-height:1.75}.goldTfAgent .bull{color:var(--green)}.goldTfAgent .bear{color:var(--red)}.goldTfAgent .wait{color:var(--gold)}
.insight{padding:0 14px}.insight>summary{cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;font-weight:700;padding:14px 0;list-style:none}.insight>summary::-webkit-details-marker{display:none}.insight>summary:after{content:'+';color:var(--gold);font-size:19px}.insight[open]>summary:after{content:'−'}.insight .dolRead,.insight .tomorrowRead{margin:0 0 12px;background:#101414}.insight .siteIndicatorMeta{margin:0 0 14px}footer{color:var(--muted);font-size:12px;text-align:center;padding:12px 0 30px}
[hidden]{display:none!important}@media(max-width:900px){.goldTfAgentGrid{grid-template-columns:repeat(3,minmax(0,1fr))}.signal-hero{grid-template-columns:1fr 1fr}.dolGrid,.tomorrowGrid,.siteIndicatorMeta{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){body{padding:0 12px}.masthead{padding:15px 0;gap:8px}.brandmark{width:36px;height:36px;font-size:14px}.brand{gap:9px}.masthead nav{gap:6px}.masthead nav>a:first-child{display:none}.journalLink{padding:8px 10px;font-size:11px}.brand small{font-size:10px}#siteOwnedIndicator{margin:16px 0}.signal-hero{grid-template-columns:1fr;padding:17px;gap:15px}.hero-metrics{gap:6px}.hero-metrics div{padding:9px}.hero-metrics .price{grid-column:span 2}.gold-plot{padding:12px}.gold-plot iframe{height:355px}.plot-head h2,.dolRead h4{font-size:15px}.goldTfAgentGrid{grid-template-columns:repeat(2,minmax(0,1fr))}.goldTfAgent:last-child{grid-column:span 2}.dolRead,.tomorrowRead{padding:12px}.dolGrid div,.tomorrowGrid div,.siteIndicatorMeta div{padding:9px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
</style>`;

  const panel = `<section id="siteOwnedIndicator"><div class="siteIndicatorTop"><h3>مؤشر الموقع — المصدر الوحيد للإشارة</h3><a class="journalLink" href="/journal">Trade Journal</a></div><section class="signal-hero"><div><span class="eyebrow">XAUUSD · MARKET TERMINAL</span><h2>حالة الإشارة</h2><div id="siteSignalWord" class="siteWait" aria-live="polite">WAIT</div><p id="siteLivePlan">بانتظار إشارة مؤكدة من المحرك.</p><p id="siteSignalReason">—</p></div><div class="hero-metrics"><div class="price"><span id="sitePriceLabel">سعر الذهب · USD</span><strong id="siteSignalPrice">—</strong></div><div><span>درجة إعداد ICT (ليست احتمال ربح)</span><strong id="siteSignalConfidence">0/100</strong></div><div><span>50٪ من المسافة إلى TP1</span><strong id="siteTp1Half">—</strong></div><div><span>الحالة</span><strong id="siteSignalStatus">WAIT</strong></div></div></section><section id="gold-chart" class="gold-plot"><div class="plot-head"><h2>شارت الذهب الفوري</h2><small>TradingView · OANDA · M5</small></div><iframe title="XAUUSD 5m chart" loading="lazy" src="https://s.tradingview.com/widgetembed/?symbol=OANDA%3AXAUUSD&interval=5&theme=dark&style=1&timezone=Asia%2FRiyadh"></iframe><p>الشارت للقراءة؛ الإشارة الوحيدة من محرك الموقع. الأسعار استرشادية وليست تنفيذ الوسيط.</p></section><section class="dolRead" id="goldTfAgents" aria-label="Independent Gold Timeframe Agents"><h4>Gold ICT — H1 context / M15–M30 sweep / M5 direction / M1 execution</h4><p>H1 للسياق، سحب سيولة خارجية مؤكدة M15/M30، اتجاه هيكلي M5، والكسر والتنفيذ M1 فقط.</p><div id="goldTfAgentGrid" class="goldTfAgentGrid"><div class="goldTfAgent"><strong>H1 AGENT</strong><span>جارٍ تحميل بيانات الفريم…</span></div><div class="goldTfAgent"><strong>5M AGENT</strong><span>جارٍ تحميل بيانات الفريم…</span></div><div class="goldTfAgent"><strong>15M AGENT</strong><span>جارٍ تحميل بيانات الفريم…</span></div><div class="goldTfAgent"><strong>30M AGENT</strong><span>جارٍ تحميل بيانات الفريم…</span></div><div class="goldTfAgent"><strong>1M AGENT</strong><span>جارٍ تحميل بيانات الفريم…</span></div></div></section><details class="insight"><summary>قراءة الجلسة القادمة</summary><section class="tomorrowRead"><div class="tomorrowHead"><strong>قراءة الغد — ICT Pre-market Plan</strong><span id="tomorrowDate">—</span></div><div class="tomorrowGrid"><div><span>الميل الأساسي</span><strong id="tomorrowBias">BALANCED</strong></div><div><span>جذب السيولة المتوقع</span><strong id="tomorrowDraw">—</strong></div><div><span>قوة السياق</span><strong id="tomorrowScore">0/100</strong></div><div><span>الموقع السعري</span><strong id="tomorrowPd">UNKNOWN</strong></div></div><p id="tomorrowPlan" class="tomorrowPlan">جارٍ بناء قراءة الغد…</p><p id="tomorrowTriggers" class="tomorrowTriggers">لا دخول قبل سحب السيولة الخارجية M15/M30 → اتجاه M5 الهيكلي → إغلاق M1 MSS + displacement → إعادة اختبار مستوى MSS ثم شمعة M1 مغلقة أخرى تؤكد الثبات (FVG عامل مساعد اختياري).</p></section></details><details class="insight"><summary>خارطة السيولة وتسلسل ICT</summary><section class="dolRead" aria-label="ICT Draw on Liquidity"><h4>ICT Draw on Liquidity — W1 / D1 / H4 / H1</h4><div class="dolGrid"><div><span>Weekly DOL</span><strong id="dolW1">—</strong></div><div><span>Daily DOL</span><strong id="dolD1">—</strong></div><div><span>4H structure</span><strong id="dolH4">—</strong></div><div><span>1H structure</span><strong id="dolH1">—</strong></div><div><span>M15/M30 External Sweep • M5 Direction</span><strong id="dolM15">—</strong></div><div><span>M1 execution sequence</span><strong id="dolM5">—</strong></div><div><span>External TP preview</span><strong id="dolTargets">—</strong></div><div><span>DOL status</span><strong id="dolStatus">—</strong></div></div><p>W1/D1 والجلسات: مستويات خارجية مسماة • H4/H1: قمم وقيعان سياقية غير مثبتة كسيولة خارجية • مصدر السحب: نطاق سيولة خارجية مؤكدة M15 أو M30؛ اتجاه M5 الهيكلي؛ التنفيذ: إغلاق M1 MSS/displacement، ثم إعادة اختبار مستوى MSS وشمعة M1 مغلقة لاحقة تؤكد الثبات؛ FVG اختياري. هذه الخريطة لا تغيّر أهداف الصفقات النشطة أو بوابة ICT.</p></section><section class="dolRead" aria-label="ICT Internal and External Liquidity"><h4>ICT Liquidity Map — Internal / External + Sequence</h4><div class="dolGrid"><div><span>Dealing Range</span><strong id="dolRange">—</strong></div><div><span>External Pools</span><strong id="dolExternalPools">—</strong></div><div><span>Internal Liquidity</span><strong id="dolInternalPools">—</strong></div><div><span>Liquidity Sweep</span><strong id="dolSweepState">—</strong></div><div><span>MSS + Displacement</span><strong id="dolMssDisplacement">—</strong></div><div><span>Retest / Hold</span><strong id="dolRetestState">—</strong></div><div><span>Entry Status</span><strong id="dolSequenceGate">WAIT</strong></div><div><span>Classification</span><strong id="dolMapQuality">—</strong></div></div><p>السيولة الداخلية تُصنّف فقط إذا توفّر نطاق تداول معروف وكانت القمم/القيعان داخله. القمم غير المثبتة لا تُعامل كسيولة خارجية مؤكدة. الخريطة للقراءة ولا تتجاوز بوابة الدخول الحالية.</p></section></details><details class="insight"><summary>توقيت السوق والنشاط</summary><section class="dolRead" aria-label="Gold Liquidity and Timing"><h4>Gold — وقت السيولة والنشاط قبل إشارة الدخول</h4><div class="dolGrid"><div><span>وقت دخول السيولة المرجح • السعودية</span><strong id="goldNextLiquidityTime">—</strong></div><div><span>حالة نافذة التداول</span><strong id="goldLiquidityWindow">—</strong></div><div><span>نشاط تحديثات السعر • Proxy</span><strong id="goldLiquidityActivity">—</strong></div><div><span>سياق النشاط فقط</span><strong id="goldLiquidityGate">—</strong></div></div><p>Tick/quote observation proxy وليس تداولًا فعليًا أو حجم عقود حقيقيًا. سياق النشاط استرشادي فقط؛ تُقبل جلسة آسيا عند اكتمال تسلسل ICT وبيانات السعر الحية. لا دخول على سعر قديم أو سوق مغلق.</p></section></details><details class="insight"><summary>تفاصيل الإعداد والتحليل الفني</summary><div class="siteIndicatorMeta"><div hidden><span>Market Bias</span><strong id="siteMarketBias">—</strong></div><div hidden><span>SNR — عامل مساعد</span><strong id="siteGoldSnr">—</strong></div><div hidden><span>BUY Zone</span><strong id="siteBuyZone">—</strong></div><div hidden><span>SELL Zone</span><strong id="siteSellZone">—</strong></div><div><span>M1 Trigger</span><strong id="siteZoneTrigger">WAIT</strong></div><div hidden><span>Chart Patterns — M15 (قراءة فقط)</span><strong id="siteChartPattern">—</strong></div><div><span>الشمعة المهمة</span><strong id="siteKeyCandle">—</strong></div><div><span>HTF FVG — دعم إضافي</span><strong id="siteHtfFvg">—</strong></div><div><span>ICT Month 1 — Price Delivery</span><strong id="siteIctDelivery">—</strong></div><div><span>Premium / Discount + EQ</span><strong id="siteIctLocation">—</strong></div><div><span>External Liquidity Draw</span><strong id="siteIctDraw">—</strong></div><div><span>ICT Reference Point</span><strong id="siteIctReference">—</strong></div><div><span>ICT Month 3 — Sponsorship</span><strong id="siteIctMonth3">—</strong></div><div><span>Month 3 Evidence</span><strong id="siteIctMonth3Detail">—</strong></div><div><span>M1 MSS — تأكيد الدخول</span><strong id="siteM5Mss">—</strong></div><div><span>M1 MSS Retest + Hold</span><strong id="siteM5Retest">—</strong></div><div hidden><span>Confluence</span><strong id="siteConfluence">WAITING</strong></div><div><span>ICT Month 5 — Institutional Swing</span><strong id="siteMonth5Swing">—</strong></div><div><span>ICT Month 5 — Open Float</span><strong id="siteMonth5Float">—</strong></div><div><span>ICT Month 5 — PD Arrays</span><strong id="siteMonth5Pd">—</strong></div><div><span>ICT Month 5 — 20/40/60D</span><strong id="siteMonth5Quarterly">—</strong></div><div hidden><span>Macro Bias</span><strong id="siteMacroBias">—</strong></div><div hidden><span>H4 Trend Alignment — استرشادي فقط</span><strong id="siteTrendAlignment">—</strong></div><div hidden><span>Top-down TFs</span><strong id="siteTimeframeChain">—</strong></div><div hidden><span>ICT Month 6 — HTF Support</span><strong id="siteMonth6Htf">—</strong></div><div hidden><span>ICT Month 6 — PD Array</span><strong id="siteMonth6Pd">—</strong></div><div><span>حالة الأخبار</span><strong id="siteNewsRisk">جارٍ الفحص…</strong></div><div><span>الخبر المؤثر</span><strong id="siteNewsEvent">—</strong></div><div><span>التنفيذ</span><strong id="siteSignalExecutable">غير تنفيذي</strong></div><div><span>المصدر</span><strong>Gold Alpha Site</strong></div><div><span>Agent Stage</span><strong id="siteAgentStage">WAIT</strong></div><div hidden><span>Risk Agent</span><strong id="siteRiskAgent">—</strong></div><div hidden><span>Trade Manager</span><strong id="siteTradeManager">OBSERVE</strong></div><div><span>Agent Mode</span><strong id="siteAgentMode">OBSERVE_ONLY</strong></div><div hidden><span>BRAIN</span><strong id="siteBrain">NEUTRAL</strong></div><div hidden><span>REFLEX</span><strong id="siteReflex">WAIT</strong></div><div hidden><span>Risk State</span><strong id="siteRiskState">BLOCKED</strong></div><div><span>ICT Month 2 — Risk</span><strong id="siteMonth2Risk">—</strong></div></div></details></section>`;

  const js = `<script>
(function(){
 async function refreshSiteIndicator(){
  try{
   const r=await fetch('/api/site-indicator',{cache:'no-store'});if(r.ok===false)throw new Error('HTTP '+r.status);const s=await r.json();
   const word=document.getElementById('siteSignalWord');if(!word)return;
   const sourceStatus=String(s.status||'').toUpperCase(),trade=s.tradeState||{},activeTrade=Boolean(trade.active===true||(['ACTIVE','MANAGING','CONFIRMED'].includes(sourceStatus)&&['BUY','SELL'].includes(trade.side||s.agentDecision?.side))),activeSide=['BUY','SELL'].includes(trade.side)?trade.side:(['BUY','SELL'].includes(s.agentDecision?.side)?s.agentDecision.side:null);
   word.textContent=activeTrade&&activeSide?'CONFIRMED '+activeSide:'WAIT';const plan=s.plan,fmt=x=>x==null||!Number.isFinite(Number(x))?'—':Number(x).toFixed(3);document.getElementById('siteLivePlan').textContent=activeTrade&&plan?[plan.signalId,'Entry '+fmt(plan.entry),'SL '+fmt(plan.stop),...plan.targets.map((t,i)=>t==null?null:'TP'+(i+1)+' '+fmt(t)+(plan.hits[i]?' ✓':'')).filter(Boolean)].join(' • '):'بانتظار اكتمال M15/M30 sweep → M5 direction → closed M1 MSS + retest/hold.';word.className=s.status==='NEWS_BLOCK'?'siteNewsBlock':s.signal==='BULL'?'siteBull':s.signal==='BEAR'?'siteBear':'siteWait';
   document.getElementById('siteSignalConfidence').textContent=Math.round(Number(s.confidence)||0)+'/100';
   document.getElementById('siteTp1Half').textContent=activeTrade?(s.halfwayTp1Hit?'✓ وصل نصف المسافة للهدف الأول':'بانتظار نصف المسافة للهدف الأول')+(s.halfwayTp1Level!=null?' • '+Number(s.halfwayTp1Level).toFixed(3):''):'—';
   document.getElementById('sitePriceLabel').textContent=s.liveFeedFresh?'سعر الذهب · USD':'آخر سعر متاح · USD (غير حي)';
   document.getElementById('siteSignalPrice').textContent=s.price!=null&&Number.isFinite(Number(s.price))?Number(s.price).toFixed(2):'—';
   document.getElementById('siteSignalStatus').textContent=s.status||'WAIT';
   const tfAgents=s.timeframeAgents?.timeframes||{};
   const tfGrid=document.getElementById('goldTfAgentGrid');
   if(tfGrid){
    const moneyTf=v=>v!=null&&v!==''&&typeof v!=='boolean'&&Number.isFinite(Number(v))?Number(v).toFixed(2):'—';
    const timeTf=v=>{if(v==null)return '—';const d=new Date(v);return Number.isNaN(d.getTime())?String(v):d.toLocaleString('en-GB',{timeZone:'Asia/Riyadh',hour12:false});};
    tfGrid.innerHTML=['H1','M30','M15','M5','M1'].map(k=>{
     const a=tfAgents[k]||{},liq=a.liquidity||{},sw=a.sweep||{},m=a.mss||{};
     const bias=String(a.bias||'UNKNOWN'),biasClass=bias==='BULLISH'?'bull':bias==='BEARISH'?'bear':'wait';
     const engine=s.ict||{},ext=engine.legSweep,hasData=a.status==='ACTIVE';
     const m5Engine=engine.dir5===1?'BUY':engine.dir5===-1?'SELL':engine.dir5===0?'NEUTRAL — الاتجاه غير مكتمل':'بيانات الاتجاه غير متاحة';
     const authority=k==='M5'?'اتجاه محرك ICT: '+m5Engine:((k==='M15'||k==='M30')&&ext?.tf===Number(k.slice(1))&&ext?.liquidityClass==='EXTERNAL'?'سحب خارجي للمحرك: '+ext.name+' @ '+moneyTf(ext.level):k==='M1'?(engine.sequence1?.firstMss?.mss?'محرك M1: كسر مؤكد':'محرك M1: بانتظار كسر بعد السحب'):'قراءة الفريم استرشادية');
     const statusLabel=hasData?(s.liveFeedFresh?'بيانات متاحة':'بيانات تاريخية / السعر غير حي'):a.status==='INSUFFICIENT_DATA'?'بيانات غير كافية':'بانتظار بيانات الفريم';
     const mssText=m.status==='CONFIRMED'?(m.direction+' • close broke '+moneyTf(m.brokenSwing)):(m.status==='NONE'?'NONE on latest closed candle':'INSUFFICIENT DATA');
     const sweepText=sw.status==='CONFIRMED'?(sw.side+' swept • '+moneyTf(sw.level)):(sw.status==='NOT_DETECTED'?'No sweep detected':'Unknown');
     return '<div class="goldTfAgent"><strong>'+k+' AGENT • '+statusLabel+'</strong><span>'+authority+'</span><span class="'+biasClass+'">قراءة استرشادية: '+(bias==='UNKNOWN'?'غير متاحة':bias)+'</span><span>Liquidity High: '+moneyTf(liq.high)+' • Low: '+moneyTf(liq.low)+'</span><span>Sweep: '+sweepText+'</span><span>MSS: '+mssText+'</span><span>Closed candles: '+(a.barsAvailable??0)+' • Confirmed: '+timeTf(m.confirmationTime)+'</span><span>'+String(a.reason||'Waiting for timeframe data')+'</span></div>';
    }).join('');
   }
   const dol=s.dol||{},dolRows=dol.byTimeframe||{};
   for(const tf of ['W1','D1','H4','H1']){
     const rows=dolRows[tf]||[],hi=rows.find(x=>x.liquiditySide==='BSL'),lo=rows.find(x=>x.liquiditySide==='SSL');
     const value=rows.length?('High '+(hi?Number(hi.level).toFixed(2):'—')+' • Low '+(lo?Number(lo.level).toFixed(2):'—')+(tf==='H1'||tf==='H4'?' • UNVERIFIED':' • EXTERNAL REFERENCE')):'بيانات غير كافية';
     document.getElementById('dol'+tf).textContent=value;
   }
   const execIct=s.ict||{},externalSweep=execIct.legSweep||null;
   const sweepConfirmed=[15,30].includes(externalSweep?.tf)&&externalSweep?.liquidityClass==='EXTERNAL';
   const m5Direction=execIct.dir5===1?'BUY':execIct.dir5===-1?'SELL':execIct.dir5===0?'NEUTRAL — الاتجاه غير مكتمل':'بيانات الاتجاه غير متاحة';
   const m1Mss=execIct.sequence1?.firstMss||null,m1MssConfirmed=m1Mss?.mss===true&&m1Mss?.displacement===true;
   const m1Retest=execIct.m1MssRetest||{},hasRetestTimes=m1Retest.t!=null&&m1Retest.holdT!=null&&m1Mss?.closeT!=null;
   const m1RetestHoldConfirmed=Boolean(m1MssConfirmed&&m1Retest.confirmed===true&&hasRetestTimes&&m1Retest.t>=m1Mss.closeT&&m1Retest.holdT===m1Retest.t+60000&&m1Retest.holdT+60000<=Date.parse(s.updatedAt));
   document.getElementById('dolM15').textContent=(sweepConfirmed?('M'+externalSweep.tf+' • '+externalSweep.name+' ✓'):'بانتظار سحب خارجي M15/M30')+' • M5 '+m5Direction;
   document.getElementById('dolM5').textContent=(m1MssConfirmed?'M1 MSS/Displacement ✓':'M1 MSS/Displacement —')+' • '+(m1RetestHoldConfirmed?'Retest + Hold ✓':'Retest + Hold —');
   document.getElementById('dolTargets').textContent=(dol.targetPreview||[]).length?dol.targetPreview.map(x=>x.target+' '+x.label+' '+Number(x.price).toFixed(2)).join(' • '):'لا توجد أهداف خارجية مؤكدة في الاتجاه المحدد';
   document.getElementById('dolStatus').textContent=(dol.drawSide||'WAIT')+' • '+(dol.dataStatus||'WAIT')+' • قراءة فقط';
   const lm=dol.liquidityMap||{},ext=lm.external||{},inside=lm.internal||{},seq=lm.sequence||{},sw=lm.sweep||{};
   const fmtPools=pools=>(pools||[]).slice(0,4).map(x=>x.label+' '+Number(x.level).toFixed(2)).join(' • ')||'لا توجد مستويات مؤكدة';
   document.getElementById('dolRange').textContent=lm.dealingRange?(Number(lm.dealingRange.low).toFixed(2)+' – '+Number(lm.dealingRange.high).toFixed(2)):'غير متوفر — لا نخمن النطاق';
   document.getElementById('dolExternalPools').textContent=(ext.count??0)+' • '+fmtPools(ext.pools);
   document.getElementById('dolInternalPools').textContent=inside.rangeKnown?((inside.count??0)+' • '+fmtPools(inside.pools)):'غير مصنّف — النطاق غير متوفر';
   document.getElementById('dolSweepState').textContent=(sw.confirmed?'CONFIRMED':'NOT CONFIRMED')+' • '+(sw.side||'لا يوجد سحب مؤكد');
   document.getElementById('dolMssDisplacement').textContent=(seq.mss?'MSS ✓':'MSS —')+' • '+(seq.displacement?'Displacement ✓':'Displacement —');
   document.getElementById('dolRetestState').textContent=m1RetestHoldConfirmed?'M1 RETEST + CLOSED HOLD ✓':'WAIT FOR M1 RETEST + SUBSEQUENT CLOSED HOLD';
   document.getElementById('dolSequenceGate').textContent=execIct.coreIctEntryReady&&sweepConfirmed&&m1RetestHoldConfirmed?'SEQUENCE OBSERVED • EXISTING GATE STILL REQUIRED':'WAIT • SEQUENCE INCOMPLETE';
   document.getElementById('dolMapQuality').textContent=(inside.rangeKnown?'RANGE KNOWN':'RANGE UNKNOWN')+' • '+(ext.count?'EXTERNAL REFS FOUND':'NO EXTERNAL REFS')+' • advisory only';
   const goldActivity=s.goldLiquidity||{},upcoming=goldActivity.recommendedWindow||{};
   document.getElementById('goldNextLiquidityTime').textContent=upcoming.riyadhTime?(upcoming.session+' • '+upcoming.riyadhTime+' KSA'):'بانتظار بيانات موعد الجلسة';
   document.getElementById('goldLiquidityWindow').textContent=(goldActivity.session||'UNKNOWN')+' • '+(goldActivity.sessionEntryAllowed?'ENTRY WINDOW':'NO NEW ENTRY');
   document.getElementById('goldLiquidityActivity').textContent=(goldActivity.marketActivity||'UNAVAILABLE')+' • observations '+(goldActivity.recentM5Observations??0)+' / M5 • ratio '+(goldActivity.activityRatio??'—');
   document.getElementById('goldLiquidityGate').textContent='ACTIVITY PROXY • ADVISORY ONLY • '+(goldActivity.marketActivity||'UNAVAILABLE');
   const to=s.tomorrowOutlook||{},todraw=to.liquidityTarget||{};
   document.getElementById('tomorrowDate').textContent=to.sessionDate?('Session '+to.sessionDate):'NEXT SESSION';
   const tb=document.getElementById('tomorrowBias');tb.textContent=to.bias||'BALANCED';tb.className=to.bias==='BUY'?'siteBull':to.bias==='SELL'?'siteBear':'siteWait';
   document.getElementById('tomorrowDraw').textContent=todraw.price!=null&&Number.isFinite(Number(todraw.price))?((todraw.label||'EXTERNAL')+' • '+Number(todraw.price).toFixed(2)):'WAIT FOR EXTERNAL LIQUIDITY';
   document.getElementById('tomorrowScore').textContent=Math.round(Number(to.contextScore)||0)+'/100 • context only';
   document.getElementById('tomorrowPd').textContent=(to.pdLocation||'UNKNOWN')+(to.htfConflict?' • W1/D1 CONFLICT':'');
   document.getElementById('tomorrowPlan').textContent=to.primaryPlan||'قراءة الغد غير مكتملة بعد.';
   document.getElementById('tomorrowTriggers').textContent='BUY: '+(to.bullishTrigger||'—')+' • SELL: '+(to.bearishTrigger||'—')+' • Advisory only';
   const sp=s.scenarioPlan||{},buy=sp.buy||{},sell=sp.sell||{};
   const money=v=>v!=null&&v!==''&&typeof v!=='boolean'&&Number.isFinite(Number(v))?Number(v).toFixed(2):'—';
   document.getElementById('siteMarketBias').textContent=(sp.bias||'RANGE')+(activeTrade&&activeSide?' • ADVISORY ONLY • active '+activeSide+' unchanged':' • ADVISORY ONLY');
   const snr=s.snr||{},snrSup=snr.nearestSupport?.level,snrRes=snr.nearestResistance?.level;document.getElementById('siteGoldSnr').textContent='S '+money(snrSup)+' • R '+money(snrRes)+' • '+(snr.alignment||'NEUTRAL')+' • advisory only';
   document.getElementById('siteBuyZone').textContent=buy.zoneLow!=null?money(buy.zoneLow)+' – '+money(buy.zoneHigh):'—';
   document.getElementById('siteSellZone').textContent=sell.zoneLow!=null?money(sell.zoneLow)+' – '+money(sell.zoneHigh):'—';
   const inBuy=Boolean(buy.insideZone),inSell=Boolean(sell.insideZone),buyTrig=Boolean(buy?.trigger?.ready),sellTrig=Boolean(sell?.trigger?.ready);
   document.getElementById('siteZoneTrigger').textContent=activeTrade&&activeSide?('CONFIRMED '+activeSide+' • ENTRY ACTIVE'):m1RetestHoldConfirmed&&sweepConfirmed&&execIct.coreIctEntryReady?'M1 RETEST + HOLD CONFIRMED • ENGINE CHECK':'WAIT • M1 STRUCTURE / RETEST + HOLD';
   const cp=s.chartPatterns||{},p=cp.primary||null;
   document.getElementById('siteChartPattern').textContent=p?((p.name||'PATTERN').replaceAll('_',' ')+' • '+(p.side||'NEUTRAL')+' • '+(p.stage||'FORMING')+' • Q'+(p.qualityScore??'—')+'/100 • ليس إشارة دخول'):(cp.status==='INSUFFICIENT_M15_DATA'?'جمع شموع M15 المغلقة':'لا يوجد نموذج مكتمل • M15 قراءة فقط');
   const kc=s.importantCandles?.primary||null;document.getElementById('siteKeyCandle').textContent=kc?(kc.pattern+' • '+kc.side+' • '+Math.round(Number(kc.score)||0)+'/100 • '+(kc.status||'CANDIDATE')):'—';
   const tc=s.ict?.trendContinuation||{},hf=tc.htfFvg||{};
   document.getElementById('siteHtfFvg').textContent=hf.valid?(hf.timeframe+' '+money(hf.low)+' – '+money(hf.high)):'غير متوفر — اختياري';
   const ict=s.ict||{},phase=String(ict.phase||'').toUpperCase();
   let delivery='WAIT / BALANCE';
   if(phase.includes('RETRACE'))delivery='RETRACEMENT';
   else if(phase.includes('EXPANSION')||phase.includes('CONTINUATION')||phase.includes('DISPLACEMENT'))delivery='EXPANSION';
   else if(phase.includes('LIQUIDITY_TAKEN')||ict.hasSweep)delivery='REVERSAL WATCH';
   const range=ict.rangeContext||{},location=range.location||ict.location||'—',eq=range.equilibrium??ict.equilibrium;
   document.getElementById('siteIctDelivery').textContent=delivery+(phase?(' • '+phase):'');
   document.getElementById('siteIctLocation').textContent=location+(eq!=null&&Number.isFinite(Number(eq))?(' • EQ '+money(eq)):'');
   const draw=ict.primaryLiquidity||ict.mainLiquidity||ict.secondaryLiquidity||null;
   document.getElementById('siteIctDraw').textContent=draw?((draw.label||draw.role||'EXTERNAL')+' • '+money(draw.price??draw.level)):'—';
   const refs=[];
   if(ict.legSweep?.name)refs.push('Sweep '+String(ict.legSweep.name).toUpperCase()+' '+money(ict.legSweep.level));
   if(ict.originFvg)refs.push('FVG '+money(ict.originFvg.low)+'–'+money(ict.originFvg.high));
   if(ict.orderBlock)refs.push('OB '+money(ict.orderBlock.low)+'–'+money(ict.orderBlock.high));
   document.getElementById('siteIctReference').textContent=refs.length?refs.join(' • '):'—';
   const m3=s.ictMonth3||{},m3Checks=Number(m3.confirmations)||0,m3Total=Number(m3.totalChecks)||4;
   document.getElementById('siteIctMonth3').textContent=m3.available===false?'غير متوفر':(m3.side&&m3.side!=='WAIT'?(m3.side+' • '+m3Checks+'/'+m3Total+' دعم فقط'):(m3Checks+'/'+m3Total+' دعم فقط'));
   const mark=x=>x?.supported?'✓':'–';
   document.getElementById('siteIctMonth3Detail').textContent='HTF '+mark(m3.higherTimeFramePriceDisplacement)+' • Liquidity '+mark(m3.intermediateTermImbalance)+' • Target '+mark(m3.shortTermExitLiquidity)+' • Time '+mark(m3.timeOfDayInfluence);
   const m1MssLevel=m1Mss?.level??m1Mss?.trigger??m1Mss?.close;
   document.getElementById('siteM5Mss').textContent=m1MssConfirmed?('مؤكد'+(m1MssLevel!=null&&Number.isFinite(Number(m1MssLevel))?' • '+money(m1MssLevel):'')):'بانتظار إغلاق M1 MSS + displacement';
   document.getElementById('siteM5Retest').textContent=m1RetestHoldConfirmed?'إعادة اختبار MSS وثبات شمعة M1 مغلقة تالية مؤكّدان':'بانتظار إعادة اختبار مستوى MSS ثم شمعة M1 مغلقة تالية تؤكد الثبات — FVG اختياري';
   const cf=s.confluence||{},scores=cf.scores||{};
   const support=cf.imageSupport||{};
   document.getElementById('siteConfluence').textContent=(support.advisoryOnly?('دعم الصور +'+(support.bonus||0)+'/100 • '):'')+'BUY '+Math.round(Number(scores.BUY)||0)+'/100 • SELL '+Math.round(Number(scores.SELL)||0)+'/100';
   const mtf=s.multiTimeframe||{},tf=mtf.reads||{};
   document.getElementById('siteMacroBias').textContent=(mtf.side||'NEUTRAL')+' • HTF '+(mtf.macroAligned??0)+'/4 • Intraday '+(mtf.intradayAligned??0)+'/3';
   const align=s.timeframeAlignment||{};document.getElementById('siteTrendAlignment').textContent=(align.classification||'UNKNOWN')+' • H4 '+(align.h4Side||'UNKNOWN')+' • H1 '+(align.h1Side||'UNKNOWN')+' • ADVISORY ONLY';
   document.getElementById('siteTimeframeChain').textContent='MN1 '+(tf.MN1?.side||'—')+' • W1 '+(tf.W1?.side||'—')+' • 2D '+(tf.D2?.side||'—')+' • D1 '+(tf.D1?.side||'—')+' • H4 '+(tf.H4?.side||'—')+' • H1 '+(tf.H1?.side||'—')+' • M15 '+(tf.M15?.side||'—')+' • M5 '+(tf.M5?.side||'—')+' • M1 '+(tf.M1?.side||'—');
   const m6=mtf.month6Support||s.agents?.market?.context?.month6Support||{},m6tf=m6.reads||{};
   const m6Chain='MN1 '+(m6tf.MN1||'—')+' → W1 '+(m6tf.W1||'—')+' → D1 '+(m6tf.D1||'—')+' → H4 '+(m6tf.H4||'—');
   document.getElementById('siteMonth6Htf').textContent=m6.mode==='SUPPORT_ONLY'?('SUPPORT ONLY • '+m6Chain+' • '+(m6.aligned??0)+'/4'+(m6.htfConflict?' • W1/D1 conflict':'')).replace(/undefined/g,'—'):'—';
   const m6Draw=m6.drawOnLiquidity||null,m6Poi=m6.poiType||'—';
   document.getElementById('siteMonth6Pd').textContent=m6.pdLocation?((m6.pdLocation||'UNKNOWN')+(m6.pdPreferred?' ✓ preferred':' • context')+' • '+m6Poi+(m6Draw?(' → '+(m6Draw.label||'LIQUIDITY')+' '+money(m6Draw.price)):'')+' • non-blocking'):'—';
   document.getElementById('siteSignalExecutable').textContent=s.executable?'تنفيذي':'قراءة فقط';
   const nr=s.newsRisk||{};
   const newsLabel=nr.blockEntries?'⛔ إيقاف صفقات — خبر مؤثر':nr.dayHasHighImpactUsd?'⚠️ يوم أخبار USD':'✅ أخبار طبيعية';
   document.getElementById('siteNewsRisk').textContent=nr.available===false?'⚠️ مصدر الأخبار غير متاح — استرشادي فقط':newsLabel;
   const ev=nr.activeEvent||nr.nextEvent||null;
   document.getElementById('siteNewsEvent').textContent=ev?.title||'لا يوجد خبر أمريكي مؤثر قريب';
   const ad=s.agentDecision||{},ags=s.agents||{},risk=ags.risk||{},tm=ags.tradeManager||{};
   document.getElementById('siteAgentStage').textContent=(ad.stage||'WAIT')+' • '+(ad.side||'WAIT');
   document.getElementById('siteRiskAgent').textContent=risk.recommendedLot!=null?('Lot '+Number(risk.recommendedLot).toFixed(2)+' • Risk USD '+Number(risk.estimatedRiskUsd||0).toFixed(2)):(risk.allowed?'READY':'WAIT');
   const md=tm.managementDecision||{},mdConf=Number.isFinite(Number(md.confidence))?Math.round(Number(md.confidence))+'%':'—';document.getElementById('siteTradeManager').textContent=md.action==='STOP'?('⛔ STOP • '+mdConf):md.action==='CONTINUE'?('✅ CONTINUE • '+mdConf):((tm.action||'OBSERVE')+' • HOLD PLAN')+(tm.suggestedProtection?' • MOVE SL TO BE':'');
   document.getElementById('siteAgentMode').textContent=s.agentMode||'OBSERVE_ONLY';
   const brain=ags.brain||{},reflex=ags.reflex||{},schema=s.decisionSchema||{};
   document.getElementById('siteBrain').textContent=(brain.direction||'NEUTRAL')+' • '+(brain.regime||'TRANSITION')+' • Q'+(brain.setupQuality??0);
   document.getElementById('siteReflex').textContent=activeTrade&&activeSide?((reflex.executable?activeSide+' • EXECUTE':activeSide+' CONFIRMED • MANUAL/TELEGRAM')):((reflex.advisoryAction||reflex.action||'WAIT')+(reflex.executable?' • EXECUTE':' • GATED'));
   document.getElementById('siteRiskState').textContent=schema.riskState||'BLOCKED';
   const m2=s.riskFramework||s.ict?.month2Risk||{};
   const m2El=document.getElementById('siteMonth2Risk');
   if(m2El)m2El.textContent=m2.riskDistance!=null?(m2.primaryBeyond3R?('3R '+money(m2.threeRPrice)+' • 50% اختياري ثم Primary liquidity'):('Primary liquidity قبل 3R • لا نفرض هدف 3R')):'—';
   document.getElementById('siteSignalReason').textContent=(activeTrade&&activeSide?('[TRADE STATE] '+activeSide+' CONFIRMED • Entry/SL/Targets locked until TP/SL/invalidation • '):'')+(s.reason||'—');
  }catch(e){const word=document.getElementById('siteSignalWord');if(word){word.textContent='WAIT';word.className='siteWait';}const reason=document.getElementById('siteSignalReason'),priceLabel=document.getElementById('sitePriceLabel');if(reason)reason.textContent='تعذر تحديث البيانات؛ جاري إعادة المحاولة. لا تعتمد على السعر السابق.';if(priceLabel)priceLabel.textContent='آخر سعر متاح · غير مؤكد';}
 }
 // Three seconds is fast enough for a 5m execution model and cuts needless internal polling by ~67%.
 (async function loop(){await refreshSiteIndicator();setTimeout(loop,3000)})();
})();
</script>`;

  html = html.replace('</head>', `${css}</head>`);
  html = html.replace('<main></main>', `<main>${panel}</main>`);
  html = html.replace('</body>', `${js}</body>`);
  return html;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if(/^\/api\/(?:config$|telegram\/run$|telegram\/test$|scan|speculative|analyze(?:\/|$)|options(?:\/|$)|spx(?:[-/]|$))/.test(url.pathname)){
    res.writeHead(410,{'content-type':'application/json','cache-control':'no-store'});
    return res.end(JSON.stringify({status:'REMOVED',reason:'XAUUSD only'}));
  }
  if (req.method === 'POST' && url.pathname === '/api/telegram/webhook') {
    return handleTelegramWebhook(req, res);
  }

  if (req.method === 'GET' && (url.pathname === '/journal' || url.pathname === '/trade-journal')) {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-gold-alpha-build': BUILD_TAG
    });
    return res.end(renderTradeJournalPage());
  }

  if (req.method === 'GET' && (url.pathname === '/api/btc-signal' || url.pathname === '/api/btc')) {
    res.writeHead(410, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'x-gold-alpha-build': BUILD_TAG
    });
    return res.end(JSON.stringify({
      ok: false,
      status: 'DISABLED',
      symbol: 'BTCUSD',
      reason: 'BTC trading and signals are disabled. Gold-only mode is active.'
    }));
  }

  if (req.method === 'GET' && url.pathname === '/api/auto-trade/signal') {
    try {
      const upstream = await getJson(req.url || '/api/auto-trade/signal');
      const observeOnly = url.searchParams.get('observe') === '1';
      const payload = observeOnly
        ? {...withGoldTimeframeAlignment(upstream.data), agentStack:orchestrateGoldAgents(upstream.data)}
        : withGoldTimeframeAlignment(applyAgentExecutionGate(upstream.data));
      if (String(upstream.data?.status||'').toUpperCase()==='WAIT' && upstream.data?.reason) payload.reason=upstream.data.reason;
      const active=Boolean(payload.tradeState?.active&&payload.signalId&&['ACTIVE','MANAGING'].includes(payload.status)&&['BUY','SELL'].includes(payload.side));
      const authoritativeDecision={...payload.agentStack?.decision,stage:active?payload.status:'WAIT',side:active?payload.side:null,ready:active,executable:false,action:active?payload.side:'WAIT',manualAction:active?payload.side:'WAIT',reason:payload.reason||'Waiting for authoritative XAU signal',advisoryOnly:true};
      payload.agentDecision=authoritativeDecision;
      if(payload.agentStack)payload.agentStack={...payload.agentStack,decision:authoritativeDecision};
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
        'x-gold-alpha-build': BUILD_TAG
      });
      return res.end(publicJson(payload));
    } catch (error) {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
        'x-gold-alpha-build': BUILD_TAG
      });
      return res.end(JSON.stringify({
        status:'WAIT', action:'WAIT', executable:false,
        reason:'AGENT GATE UNAVAILABLE — fail closed',
        architecture:'GOLD_AGENT_STACK_V2_BRAIN_REFLEX',
        updatedAt:new Date().toISOString()
      }));
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/agents/status') {
    try {
      const upstream = await getJson('/api/auto-trade/signal?observe=1');
      const payload = orchestrateGoldAgents(upstream.data);
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
        'x-gold-alpha-build': BUILD_TAG
      });
      return res.end(publicJson(payload));
    } catch (error) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({architecture:'GOLD_AGENT_STACK_V2_BRAIN_REFLEX',symbol:'XAUUSD',mode:'OBSERVE_ONLY',decision:{stage:'WAIT',side:'WAIT',ready:false,executable:false,reason:'Agent upstream unavailable'},agents:{},updatedAt:new Date().toISOString()}));
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/site-indicator') {
    try {
      const upstream = await getJson('/api/auto-trade/signal?observe=1');
      const payload = mapIndicator(upstream.data);
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
        'x-gold-alpha-build': BUILD_TAG
      });
      return res.end(publicJson(payload));
    } catch (error) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({
        signal: 'WAIT', source: 'GOLD_ALPHA_SITE', executable: false, confidence: 0,
        status: 'ENGINE_UNAVAILABLE', reason: 'محرك الموقع غير متاح مؤقتاً', updatedAt: new Date().toISOString()
      }));
    }
  }

  try {
    const out = await proxy(req);
    const headers = { ...out.headers, 'x-gold-alpha-build': BUILD_TAG };
    delete headers['content-length'];

    if (req.method === 'GET' && url.pathname === '/' && String(headers['content-type'] || '').includes('text/html')) {
      const html = injectIndicator(out.body.toString('utf8'));
      headers['content-type'] = 'text/html; charset=utf-8';
      headers['cache-control'] = 'no-store';
      res.writeHead(out.status, headers);
      return res.end(html);
    }

    res.writeHead(out.status, headers);
    res.end(out.body);
  } catch (error) {
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('Gold Alpha temporarily unavailable');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Site indicator ${BUILD_TAG} listening on ${PORT}; inner=${INNER_PORT}`);
  configureTelegramWebhook().catch(error => console.error('[telegram-webhook] setup failed', error?.message || error));
});
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
