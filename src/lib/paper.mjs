// Papírkereskedés: a jelzéseket pénz nélkül "lekereskedjük" ugyanazokkal a szabályokkal, mint a visszateszt.
// Belépés a jelzést követő 1H gyertya nyitásán; kezelés lezárt 1H gyertyákkal; minden gyertya pontosan egyszer.

import { ACCOUNT, GROUPS } from "./config.mjs";
import { closePnl, DEFAULT_COST, stepPosition } from "./backtest.mjs";
import { checkPortfolio, sizePosition } from "./risk.mjs";

const H = 3600000;
const LIMIT = { seen: 500, signals: 100, closed: 500 };

export const emptyState = () => ({ open: [], pending: [], closed: [], seen: [], signals: [], lastSigT: {}, updatedAt: null, note: null });

function finish(state, pos, exitT, fx) {
  const pnlUsd = pos.pnl - pos.fees;
  state.closed.push({
    asset: pos.asset, entryT: pos.entryT, exitT, entry: pos.entry, R: pnlUsd / pos.risk1, pnlHuf: pnlUsd * pos.fx,
    reason: pos.reason, bars: pos.bars, score: pos.score, riskHuf: pos.riskHuf,
  });
  if (state.closed.length > LIMIT.closed) state.closed.splice(0, state.closed.length - LIMIT.closed);
}

// results: runAsset eredmények; candles1h: { BTC: [lezárt 1H gyertyák időrendben], ... }
export function updatePaper(state, { results, candles1h, fxHuf, now = Date.now(), account = ACCOUNT, groups = GROUPS, cost = DEFAULT_COST }) {
  const s = JSON.parse(JSON.stringify(state));
  const maxRiskHuf = account.capitalHuf * account.maxTotalRiskPct;

  // 1. függő belépések
  const stillPending = [];
  for (const p of s.pending) {
    const c = (candles1h[p.asset] || []).find((k) => k.t === p.fillT);
    if (!c) {
      if (now - p.fillT < 3 * H) stillPending.push(p); // még várunk a gyertya lezárására
      else s.signals.find((x) => x.key === p.key) && (s.signals.find((x) => x.key === p.key).fill = "lejárt");
      continue;
    }
    const mark = (txt) => { const l = s.signals.find((x) => x.key === p.key); if (l) l.fill = txt; };
    const entry = c.o * (1 + cost.slip);
    if (entry <= p.stop || entry >= p.tp1) { mark("kimaradt (az ár elszaladt)"); continue; }
    const riskHuf = account.capitalHuf * Math.min(p.maxRiskPct ?? account.riskPct, account.riskPct);
    const open = s.open.map((x) => ({ asset: x.asset, riskHuf: x.riskHuf }));
    const gate = checkPortfolio({ open, candidate: { asset: p.asset, riskHuf }, maxTotalRiskHuf: maxRiskHuf, groups, maxPerGroup: account.maxPerGroup });
    if (!gate.allowed) { mark("kimaradt: " + gate.reason); continue; }
    if (!(fxHuf > 0)) { mark("kimaradt (nincs árfolyam)"); continue; }
    const used = s.open.reduce((a, x) => a + x.valueHuf, 0);
    const sz = sizePosition({ entry, stop: p.stop, riskHuf, fxHuf, freeCapitalHuf: account.capitalHuf - used });
    if (!sz.ok) { mark("kimaradt: " + sz.reason); continue; }
    s.open.push({
      asset: p.asset, entry, stop0: p.stop, stop: p.stop, tp1: p.tp1, tp2: p.tp2, qty: sz.qty,
      riskHuf: sz.lossAtStopHuf, valueHuf: sz.positionValueHuf, risk1: (entry - p.stop) * sz.qty, fx: fxHuf,
      remaining: 1, tp1hit: false, bars: 0, entryT: c.t, score: p.score, fees: entry * sz.qty * cost.fee, pnl: 0,
      lastT: c.t - H,
    });
    mark("belépett");
  }
  s.pending = stillPending;

  // 2. nyitott pozíciók kezelése, minden gyertya pontosan egyszer
  const keep = [];
  for (const pos of s.open) {
    let done = false;
    for (const c of (candles1h[pos.asset] || []).filter((k) => k.t > pos.lastT)) {
      pos.lastT = c.t;
      const ex = stepPosition(pos, c, cost);
      if (ex.length) {
        pos.pnl += closePnl(pos, ex, cost, pos.fx);
        pos.reason = ex.at(-1).reason;
        if (pos.remaining <= 1e-9) { finish(s, pos, c.t, pos.fx); done = true; break; }
      }
    }
    if (!done) keep.push(pos);
  }
  s.open = keep;

  // 3. új jelzések
  for (const r of results) {
    if (r.status !== "signal") continue;
    if (!s.seen.includes(r.signalKey)) {
      s.seen.push(r.signalKey);
      if (s.seen.length > LIMIT.seen) s.seen.shift();
      s.signals.push({ key: r.signalKey, asset: r.asset, at: now, quality: r.quality, score: r.score, entry: r.entry, stop: r.stop, tp1: r.tp1, tp2: r.tp2, fill: "függőben" });
      if (s.signals.length > LIMIT.signals) s.signals.shift();
    }
    const busy = s.open.some((x) => x.asset === r.asset) || s.pending.some((x) => x.asset === r.asset);
    if (busy || s.lastSigT[r.asset] === r.candleTime1h) continue;
    s.lastSigT[r.asset] = r.candleTime1h;
    s.pending.push({ key: r.signalKey, asset: r.asset, stop: r.stop, tp1: r.tp1, tp2: r.tp2, score: r.score, fillT: r.candleTime1h + H });
  }

  s.updatedAt = now;
  return s;
}

export function paperSummary(state) {
  const c = state.closed;
  const total = c.reduce((a, t) => a + t.R, 0);
  return {
    trades: c.length,
    wins: c.filter((t) => t.R > 0).length,
    totalR: Number(total.toFixed(2)),
    pnlHuf: Math.round(c.reduce((a, t) => a + t.pnlHuf, 0)),
  };
}
