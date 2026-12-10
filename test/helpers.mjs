// Hamis (szintetikus) gyertyák az egységtesztekhez. Determinisztikus, nincs véletlen.

export function mkCandles(closes, { t0 = 1_700_000_000_000, step = 3600000, spread = 0.002, upVol = 120, downVol = 80, wickVar = true } = {}) {
  return closes.map((c, i) => {
    const o = i === 0 ? c : closes[i - 1];
    // Kis, gyertyánként eltérő kanóc, hogy ne legyenek pontosan egyenlő csúcsok (valós adatban sem jellemző).
    const wick = wickVar ? spread * (1 + 0.05 * (i % 5)) : spread;
    return {
      t: t0 + i * step,
      o,
      h: Math.max(o, c) * (1 + wick),
      l: Math.min(o, c) * (1 - wick),
      c,
      v: c >= o ? upVol : downVol,
    };
  });
}

// Emelkedő trend szinuszos ingadozással: a csúcsok és völgyek is emelkednek (HH/HL).
export function uptrend(n, { start = 100, slope = 0.003, wobble = 0.012, period = 3.4 } = {}) {
  return Array.from({ length: n }, (_, i) => start * Math.exp(slope * i) * (1 + wobble * Math.sin(i / period)));
}

export function downtrend(n, opts = {}) {
  const { start = 100, slope = 0.003, wobble = 0.012, period = 3.4 } = opts;
  return Array.from({ length: n }, (_, i) => start * Math.exp(-slope * i) * (1 + wobble * Math.sin(i / period)));
}

export function sideways(n, { start = 100, wobble = 0.01, period = 5 } = {}) {
  return Array.from({ length: n }, (_, i) => start * (1 + wobble * Math.sin(i / period)));
}

// Trend nélküli zaj: egy rögzített magú (determinisztikus) generátor a 100 körüli értékeket szór.
// Valós oldalazó piacra hasonlít: az ár hol fel, hol le lép, a két irány kiegyenlített.
export function choppy(n, { start = 100, amp = 0.012, seed = 12345 } = {}) {
  let x = seed;
  const rnd = () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
  return Array.from({ length: n }, () => start * (1 + amp * (rnd() - 0.5) * 2));
}

// ---- Jelzést adó forgatókönyv (a motor tesztjéhez) ----
const H4 = 4 * 3600000;
const D1 = 86400000;
const H1 = 3600000;

export function pullbackOneH({ bars = 2, drop = 0.006, rebound = 0.004, scale = 1 } = {}) {
  const c = [];
  for (let i = 0; i < 90; i++) c.push(100 * Math.exp(0.0015 * i));
  for (let k = 0; k < bars; k++) c.push(c.at(-1) * (1 - drop));
  c.push(c.at(-1) * (1 + rebound));
  return mkCandles(c.map((x) => x * scale), { step: H1, spread: 0.0015 });
}

export function bullScenario({ noResistance = true } = {}) {
  const c1d = mkCandles(uptrend(120, { start: 60, slope: 0.01, wobble: 0.03, period: 4 }), { step: D1, spread: 0.004 });
  const c4 = mkCandles(uptrend(280, { start: 100, slope: 0.003, wobble: 0.05, period: 3.4 }), { step: H4, spread: 0.003 });
  // Az 1H sor árszintje: a 4H csúcsok fölött (nincs ellenállás), vagy nem.
  const base = 100 * Math.exp(0.0015 * 89) * (1 + 0.004) * (1 - 0.006) ** 2; // a pullback utolsó záróára skála nélkül
  const target = noResistance ? c4.at(-1).c * 1.15 : c4.at(-1).c;
  const c1 = pullbackOneH({ scale: target / (100 * Math.exp(0.0015 * 89)) });
  return { c1d, c4, c1, base };
}

// Gyertyák időbélyegét úgy tolja, hogy az utolsó gyertya éppen `now`-kor záruljon.
export function alignTo(candles, step, now) {
  const shift = now - step - candles.at(-1).t;
  return candles.map((k) => ({ ...k, t: k.t + shift }));
}

// Gyertyák -> OKX-sorok (legújabb elöl, confirm = "1").
export function toOkxRows(candles) {
  return [...candles]
    .reverse()
    .map((k) => [String(k.t), String(k.o), String(k.h), String(k.l), String(k.c), String(k.v), String(k.v), String(k.v), "1"]);
}
