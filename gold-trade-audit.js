// Recompute trade outcomes from executable prices and the immutable initial stop.
// Stored R is retained for comparison, but never overrides a verifiable exit-derived R.
const finite = value => value !== null && value !== undefined && value !== '' &&
  typeof value !== 'boolean' && Number.isFinite(Number(value)) ? Number(value) : null;
const directionalMove = (side, entry, price) => side === 'BUY' ? price - entry : entry - price;
const classifyR = r => r > 0.05 ? 'WIN' : r >= -0.05 ? 'BREAKEVEN' : 'LOSS';

export function auditTrade(trade = {}) {
  const side = ['BUY', 'SELL'].includes(trade.side) ? trade.side : null;
  const entry = finite(trade.triggerPrice) ?? finite(trade.entry);
  const exit = finite(trade.exitPrice);
  const initialStop = finite(trade.originalStopLoss) ?? finite(trade.initialStopLoss) ?? finite(trade.stopLoss);
  const risk = entry != null && initialStop != null ? Math.abs(entry - initialStop) : null;
  const verified = Boolean(side && entry != null && exit != null && risk > 0);
  const calculatedR = verified ? directionalMove(side, entry, exit) / risk : null;
  const storedR = finite(trade.realizedR);
  const realizedR = calculatedR ?? storedR;
  const storedResult = String(trade.result || '').toUpperCase();
  const result = calculatedR != null ? classifyR(calculatedR) :
    (['WIN', 'LOSS', 'BREAKEVEN'].includes(storedResult) ? storedResult : 'UNKNOWN');
  const best = finite(trade.bestPrice) ?? finite(trade.maxFavorablePrice);
  const worst = finite(trade.worstPrice) ?? finite(trade.maxAdversePrice);
  const mfeR = risk > 0 && best != null && side ? directionalMove(side, entry, best) / risk : null;
  const maeR = risk > 0 && worst != null && side ? Math.max(0, -directionalMove(side, entry, worst) / risk) : null;
  const tp1 = finite(trade.target1);
  const rr = risk > 0 && tp1 != null && side
    ? (side === 'BUY' ? tp1 - entry : entry - tp1) / risk
    : finite(trade.liveTp1R);
  const hits = Array.isArray(trade.targetHits)
    ? trade.targetHits.filter(Boolean).length
    : [1, 2, 3, 4].filter(i => trade[`tp${i}`] === true).length;
  const rMismatch = calculatedR != null && storedR != null && Math.abs(calculatedR - storedR) > 0.05;
  const resultMismatch = Boolean(calculatedR != null && storedResult && storedResult !== result);
  return {
    side: side || String(trade.side || '—'), entry, exit, initialStop, risk, tp1, rr,
    realizedR, calculatedR, storedR, verified, rMismatch, resultMismatch,
    mfeR, maeR, bestPrice: best, worstPrice: worst, hits,
    confidence: finite(trade.signalConfidence) ?? finite(trade.confidence),
    outcome: String(trade.outcome || '—'), result
  };
}

export function summarizeTrades(trades = []) {
  const closed = (Array.isArray(trades) ? trades : [])
    .filter(t => String(t?.status || '').toUpperCase() === 'CLOSED');
  const audits = closed.map(auditTrade);
  const wins = audits.filter(t => t.result === 'WIN').length;
  const losses = audits.filter(t => t.result === 'LOSS').length;
  const breakeven = audits.filter(t => t.result === 'BREAKEVEN').length;
  const verified = audits.filter(t => t.verified && t.calculatedR != null);
  const netR = verified.reduce((sum, t) => sum + t.calculatedR, 0);
  return {
    total: closed.length, wins, losses, breakeven,
    winRate: closed.length ? wins / closed.length * 100 : 0,
    netR, avgR: verified.length ? netR / verified.length : null,
    verifiedCount: verified.length,
    unverifiedCount: closed.length - verified.length,
    rMismatchCount: audits.filter(t => t.rMismatch).length,
    resultMismatchCount: audits.filter(t => t.resultMismatch).length,
    audits
  };
}
