// Visszateszt: az éles jelzésmotor (analyze) végigjátszása a múlton, gyertyáról gyertyára.
// Nincs jövőbe nézés: minden lépésben csak az akkor már LEZÁRT gyertyákat látja a motor.

import { ACCOUNT, DEFAULT_PROFILE, GROUPS, PROFILES } from "./config.mjs";
import { analyze } from "./engine.mjs";
import { checkPortfolio, sizePosition } from "./risk.mjs";

const H = 3600000;
const WINDOW = 300;

// 1H -> nagyobb idősík; csak teljes (minden órát tartalmazó) időszeletek kerülnek be.
export function aggregate(candles1h, hours) {
  const size = hours * H;
  const out = [];
  let cur = null;
  let n = 0;
  for (const k of candles1h) {
    const b = Math.floor(k.t / size) * size;
    if (!cur || cur.t !== b) {
      if (cur && n === hours) out.push(cur);
      cur = { t: b, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v };
      n = 1;
    } else {
      cur.h = Math.max(cur.h, k.h);
      cur.l = Math.min(cur.l, k.l);
      cur.c = k.c;
      cur.v += k.v;
      n++;
    }
  }
  if (cur && n === hours) out.push(cur);
  return out;
}

function gapPrefix(arr, step) {
  const g = new Array(arr.length).fill(0);
  for (let i = 1; i < arr.length; i++) g[i] = g[i - 1] + (arr[i].t - arr[i - 1].t !== step ? 1 : 0);
  return g;
}
const contiguous = (g, a, b) => g[b] - g[a] === 0; // a..b között nincs hézag

export function prepare(candles1h) {
  const h4 = aggregate(candles1h, 4);
  const d1 = aggregate(candles1h, 24);
  return {
    h1: candles1h,
    h4,
    d1,
    g1: gapPrefix(candles1h, H),
    g4: gapPrefix(h4, 4 * H),
    gd: gapPrefix(d1, 24 * H),
    idx: new Map(candles1h.map((k, i) => [k.t, i])),
  };
}

// Egy nyitott pozíció kezelése egy 1H gyertyával. Óvatos sorrend: előbb a stop.
export function stepPosition(pos, c, cost) {
  const { slip } = cost;
  const exits = [];
  const sell = (price, frac, reason, market) => {
    const px = market ? price * (1 - slip) : price;
    exits.push({ px, frac, reason });
    pos.remaining -= frac;
  };
  pos.bars++;
  const stopHit = () => {
    if (c.o <= pos.stop) return sell(c.o, pos.remaining, pos.tp1hit ? "break-even" : "stop", true), true;
    if (c.l <= pos.stop) return sell(pos.stop, pos.remaining, pos.tp1hit ? "break-even" : "stop", true), true;
    return false;
  };
  if (!pos.tp1hit) {
    if (!stopHit()) {
      if (c.h >= pos.tp1) {
        sell(pos.tp1, 0.5, "TP1", false);
        pos.tp1hit = true;
        pos.stop = pos.entry; // break-even
        // ugyanabban a gyertyában a visszaesés is megtörténhetett: óvatosan feltételezzük
        if (c.l <= pos.stop) sell(pos.stop, pos.remaining, "break-even", true);
        else if (c.h >= pos.tp2) sell(pos.tp2, pos.remaining, "TP2", false);
      }
    }
  } else if (!stopHit()) {
    if (c.h >= pos.tp2) sell(pos.tp2, pos.remaining, "TP2", false);
  }
  if (pos.remaining > 1e-9 && pos.bars >= cost.maxHoldBars) sell(c.c, pos.remaining, "időkorlát", true);
  pos.remaining = Math.max(0, pos.remaining);
  return exits;
}

export function closePnl(pos, exits, cost, fxHuf) {
  // USD-ben, darabszámmal; belépési díj az első lezáráskor kerül elszámolásra (egyszerűség)
  let pnl = 0;
  for (const e of exits) {
    pnl += (e.px - pos.entry) * pos.qty * e.frac;
    pnl -= e.px * pos.qty * e.frac * cost.fee;
  }
  return pnl;
}

export const DEFAULT_COST = { fee: 0.001, slip: 0.0005, maxHoldBars: 336 };

export function runBacktest({
  data, // { BTC: prepare(...), ... }
  profiles = PROFILES,
  overrides = {},
  evalFromTs,
  account = ACCOUNT,
  groups = GROUPS,
  cost = DEFAULT_COST,
  fxHuf = 340,
  deadline = Infinity,
  analyzeFn = analyze,
}) {
  const assets = Object.keys(data);
  const prof = Object.fromEntries(assets.map((a) => [a, { ...DEFAULT_PROFILE, ...profiles[a], ...overrides }]));
  const timeline = [...new Set(assets.flatMap((a) => data[a].h1.map((k) => k.t)))].sort((x, y) => x - y);
  const ptr4 = Object.fromEntries(assets.map((a) => [a, 0]));
  const ptrD = Object.fromEntries(assets.map((a) => [a, 0]));
  const pos = {}; // nyitott
  const pending = {}; // jelzés, a következő 1H nyitáson lépünk be
  const trades = [];
  let partial = false;
  const maxRiskHuf = account.capitalHuf * account.maxTotalRiskPct;

  for (let ti = 0; ti < timeline.length; ti++) {
    const ts = timeline[ti];
    if ((ti & 255) === 0 && Date.now() > deadline) { partial = true; break; }
    const live = ts >= evalFromTs;

    // a) függő belépések a gyertya nyitásán
    for (const a of assets) {
      const sig = pending[a];
      if (!sig) continue;
      delete pending[a];
      const i = data[a].idx.get(ts);
      if (i === undefined) continue;
      const c = data[a].h1[i];
      const entry = c.o * (1 + cost.slip);
      if (entry <= sig.stop || entry >= sig.tp1) continue;
      const riskHuf = account.capitalHuf * Math.min(prof[a].maxRiskPct, account.riskPct);
      const open = Object.values(pos).map((p) => ({ asset: p.asset, riskHuf: p.riskHuf }));
      if (!checkPortfolio({ open, candidate: { asset: a, riskHuf }, maxTotalRiskHuf: maxRiskHuf, groups, maxPerGroup: account.maxPerGroup }).allowed) continue;
      const used = Object.values(pos).reduce((s, p) => s + p.valueHuf, 0);
      const sz = sizePosition({ entry, stop: sig.stop, riskHuf, fxHuf, freeCapitalHuf: account.capitalHuf - used });
      if (!sz.ok) continue;
      pos[a] = {
        asset: a, entry, stop0: sig.stop, stop: sig.stop, tp1: sig.tp1, tp2: sig.tp2, qty: sz.qty,
        riskHuf: sz.lossAtStopHuf, valueHuf: sz.positionValueHuf, risk1: (entry - sig.stop) * sz.qty,
        remaining: 1, tp1hit: false, bars: 0, entryT: ts, score: sig.score, fees: entry * sz.qty * cost.fee,
        pnl: 0,
      };
    }

    // b) nyitott pozíciók kezelése + c) új jelzések
    for (const a of assets) {
      const d = data[a];
      const i = d.idx.get(ts);
      if (i === undefined) continue;
      const c = d.h1[i];
      const p = pos[a];
      if (p) {
        const ex = stepPosition(p, c, cost);
        if (ex.length) {
          p.pnl += closePnl(p, ex, cost, fxHuf);
          p.reason = ex.at(-1).reason;
          if (p.remaining <= 1e-9) {
            const pnlUsd = p.pnl - p.fees;
            trades.push({
              asset: a, entryT: p.entryT, exitT: ts, R: pnlUsd / p.risk1, pnlHuf: pnlUsd * fxHuf,
              reason: p.reason, bars: p.bars, score: p.score, riskHuf: p.riskHuf,
              stopPct: (p.entry - p.stop0) / p.entry, feeHuf: p.fees * fxHuf,
            });
            delete pos[a];
          }
        }
      }
      if (!live || pos[a] || pending[a] || ti === timeline.length - 1) continue;

      // jelzéskeresés a gyertya zárásakor
      const close = ts + H;
      if (i < WINDOW) continue;
      while (ptr4[a] < d.h4.length && d.h4[ptr4[a]].t + 4 * H <= close) ptr4[a]++;
      while (ptrD[a] < d.d1.length && d.d1[ptrD[a]].t + 24 * H <= close) ptrD[a]++;
      const e4 = ptr4[a], eD = ptrD[a];
      if (e4 < WINDOW || eD < 250) continue;
      const s1 = i - WINDOW + 1, s4 = e4 - WINDOW, sD = Math.max(0, eD - WINDOW);
      if (!contiguous(d.g1, s1, i) || !contiguous(d.g4, s4, e4 - 1) || !contiguous(d.gd, sD, eD - 1)) continue;
      const sig = analyzeFn({
        asset: a, profile: prof[a],
        candles1h: d.h1.slice(s1, i + 1), candles4h: d.h4.slice(s4, e4), candles1d: d.d1.slice(sD, eD),
      });
      if (sig.status === "signal") pending[a] = sig;
    }
  }

  // adatvég: nyitott pozíciók lezárása az utolsó záróáron
  for (const a of assets) {
    const p = pos[a];
    if (!p || p.remaining <= 1e-9) continue;
    const last = data[a].h1.at(-1);
    const px = last.c * (1 - cost.slip);
    p.pnl += closePnl(p, [{ px, frac: p.remaining }], cost, fxHuf);
    const pnlUsd = p.pnl - p.fees;
    trades.push({ asset: a, entryT: p.entryT, exitT: last.t, R: pnlUsd / p.risk1, pnlHuf: pnlUsd * fxHuf, reason: "adatvég", bars: p.bars, score: p.score, riskHuf: p.riskHuf, stopPct: (p.entry - p.stop0) / p.entry, feeHuf: p.fees * fxHuf });
  }
  trades.sort((x, y) => x.exitT - y.exitT);
  return { trades, partial };
}

function stats(trades) {
  const n = trades.length;
  if (!n) return { trades: 0 };
  const wins = trades.filter((t) => t.R > 0);
  const grossW = wins.reduce((s, t) => s + t.R, 0);
  const grossL = -trades.filter((t) => t.R <= 0).reduce((s, t) => s + t.R, 0);
  let eq = 0, peak = 0, dd = 0, run = 0, maxRun = 0;
  for (const t of trades) {
    eq += t.R; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
    run = t.R <= 0 ? run + 1 : 0; maxRun = Math.max(maxRun, run);
  }
  const r2 = (x) => Number(x.toFixed(2));
  return {
    trades: n,
    winRate: r2((wins.length / n) * 100),
    totalR: r2(eq),
    avgR: r2(eq / n),
    profitFactor: grossL > 0 ? r2(grossW / grossL) : null,
    maxDrawdownR: r2(dd),
    maxLossStreak: maxRun,
    avgHoldHours: r2(trades.reduce((s, t) => s + t.bars, 0) / n),
    pnlHuf: Math.round(trades.reduce((s, t) => s + t.pnlHuf, 0)),
    avgStopPct: r2((trades.reduce((s, t) => s + (t.stopPct || 0), 0) / n) * 100),
    exits: trades.reduce((m, t) => ((m[t.reason] = (m[t.reason] || 0) + 1), m), {}),
  };
}

const qLabel = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`; };

export function summarize(trades, data, evalFromTs) {
  const assets = Object.keys(data);
  const byAsset = {};
  for (const a of assets) byAsset[a] = stats(trades.filter((t) => t.asset === a));
  const quarters = {};
  for (const t of trades) (quarters[qLabel(t.entryT)] ||= []).push(t);
  const byQuarter = Object.fromEntries(Object.entries(quarters).sort().map(([k, v]) => [k, stats(v)]));
  const mid = evalFromTs + (Math.max(...assets.map((a) => data[a].h1.at(-1).t)) - evalFromTs) / 2;
  const buyHold = {};
  for (const a of assets) {
    const h = data[a].h1.filter((k) => k.t >= evalFromTs);
    if (h.length) buyHold[a] = Number(((h.at(-1).c / h[0].o - 1) * 100).toFixed(1));
  }
  return {
    overall: stats(trades),
    byAsset,
    byQuarter,
    firstHalf: stats(trades.filter((t) => t.entryT < mid)),
    secondHalf: stats(trades.filter((t) => t.entryT >= mid)),
    buyHoldPct: buyHold,
  };
}

export const VARIANTS = [
  { key: "alap", label: "Alap (stop 2,0 × ATR)", overrides: {} },
  { key: "stop15", label: "Stop 1,5 × ATR (régi)", overrides: { atrStopMult: 1.5 } },
  { key: "stop25", label: "Stop 2,5 × ATR", overrides: { atrStopMult: 2.5 } },
  { key: "stop30", label: "Stop 3,0 × ATR", overrides: { atrStopMult: 3.0 } },
  { key: "tp2", label: "Stop 2,0 + TP1 2R / TP2 4R", overrides: { tp1R: 2, tp2R: 4 } },
  { key: "adx25", label: "Stop 2,0 + ADX 25", overrides: { adxMin: 25 } },
];
