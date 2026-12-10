// Technikai indikátorok. Minden függvény a bemenettel azonos hosszú tömböt ad,
// az indikátor indulása előtti helyeken NaN van.

const nanArray = (n) => new Array(n).fill(NaN);

export function sma(values, period) {
  const out = nanArray(values.length);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

// EMA: az első érték az első `period` darab egyszerű átlaga.
// A bemenet elején lévő NaN-okat átugorja (a MACD signal vonalához kell).
export function ema(values, period) {
  const out = nanArray(values.length);
  const k = 2 / (period + 1);
  const start = values.findIndex((v) => Number.isFinite(v));
  if (start < 0 || values.length - start < period) return out;
  let seed = 0;
  for (let i = start; i < start + period; i++) seed += values[i];
  let prev = seed / period;
  out[start + period - 1] = prev;
  for (let i = start + period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// RSI Wilder-simítással.
export function rsi(closes, period = 14) {
  const out = nanArray(closes.length);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  const calc = () => (avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss));
  out[period] = calc();
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = calc();
  }
  return out;
}

export function macd(closes, fast = 12, slow = 26, signalP = 9) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => (Number.isFinite(f[i]) && Number.isFinite(s[i]) ? f[i] - s[i] : NaN));
  const signal = ema(line, signalP);
  const hist = line.map((v, i) => (Number.isFinite(v) && Number.isFinite(signal[i]) ? v - signal[i] : NaN));
  return { line, signal, hist };
}

function trueRanges(candles) {
  return candles.map((k, i) =>
    i === 0 ? k.h - k.l : Math.max(k.h - k.l, Math.abs(k.h - candles[i - 1].c), Math.abs(k.l - candles[i - 1].c)),
  );
}

// ATR Wilder-simítással.
export function atr(candles, period = 14) {
  const out = nanArray(candles.length);
  if (candles.length < period) return out;
  const tr = trueRanges(candles);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += tr[i];
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < candles.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

// ADX, DI+ és DI- (Wilder).
export function adx(candles, period = 14) {
  const n = candles.length;
  const adxArr = nanArray(n);
  const plusDI = nanArray(n);
  const minusDI = nanArray(n);
  if (n < period * 2) return { adx: adxArr, plusDI, minusDI };

  const tr = trueRanges(candles);
  const pdm = new Array(n).fill(0);
  const mdm = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const down = candles[i - 1].l - candles[i].l;
    pdm[i] = up > down && up > 0 ? up : 0;
    mdm[i] = down > up && down > 0 ? down : 0;
  }

  let sTR = 0;
  let sP = 0;
  let sM = 0;
  for (let i = 1; i <= period; i++) {
    sTR += tr[i];
    sP += pdm[i];
    sM += mdm[i];
  }
  const dx = nanArray(n);
  const setDI = (i) => {
    plusDI[i] = sTR === 0 ? 0 : (100 * sP) / sTR;
    minusDI[i] = sTR === 0 ? 0 : (100 * sM) / sTR;
    const sum = plusDI[i] + minusDI[i];
    dx[i] = sum === 0 ? 0 : (100 * Math.abs(plusDI[i] - minusDI[i])) / sum;
  };
  setDI(period);
  for (let i = period + 1; i < n; i++) {
    sTR = sTR - sTR / period + tr[i];
    sP = sP - sP / period + pdm[i];
    sM = sM - sM / period + mdm[i];
    setDI(i);
  }

  let prev = 0;
  for (let i = period; i < period * 2; i++) prev += dx[i];
  prev /= period;
  adxArr[period * 2 - 1] = prev;
  for (let i = period * 2; i < n; i++) {
    prev = (prev * (period - 1) + dx[i]) / period;
    adxArr[i] = prev;
  }
  return { adx: adxArr, plusDI, minusDI };
}

export function bollinger(closes, period = 20, mult = 2) {
  const mid = sma(closes, period);
  const upper = nanArray(closes.length);
  const lower = nanArray(closes.length);
  for (let i = period - 1; i < closes.length; i++) {
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(sq / period);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

export function obv(candles) {
  const out = new Array(candles.length).fill(0);
  for (let i = 1; i < candles.length; i++) {
    const d = candles[i].c - candles[i - 1].c;
    out[i] = out[i - 1] + (d > 0 ? candles[i].v : d < 0 ? -candles[i].v : 0);
  }
  return out;
}

// Relatív volumen: az adott gyertya volumene az előző `period` gyertya átlagához képest.
export function relVolume(candles, period = 20) {
  const out = nanArray(candles.length);
  for (let i = period; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period; j < i; j++) sum += candles[j].v;
    const avg = sum / period;
    out[i] = avg === 0 ? NaN : candles[i].v / avg;
  }
  return out;
}

// Klasszikus pivot szintek az előző (lezárt) napi gyertyából.
export function pivots(prev) {
  const p = (prev.h + prev.l + prev.c) / 3;
  return {
    p,
    r1: 2 * p - prev.l,
    s1: 2 * p - prev.h,
    r2: p + (prev.h - prev.l),
    s2: p - (prev.h - prev.l),
  };
}

// Lengőpontok (swing high/low): egy gyertya akkor csúcs/völgy, ha `left` gyertyával előtte
// és `right` gyertyával utána sem volt nála magasabb/alacsonyabb. A legutolsó `right` gyertya
// még nem lehet lengőpont, mert a jövője ismeretlen.
export function swings(candles, left = 3, right = 3) {
  const highs = [];
  const lows = [];
  for (let i = left; i < candles.length - right; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].h >= candles[i].h) isHigh = false;
      if (candles[j].l <= candles[i].l) isLow = false;
    }
    if (isHigh) highs.push({ i, price: candles[i].h });
    if (isLow) lows.push({ i, price: candles[i].l });
  }
  return { highs, lows };
}

// Piaci struktúra az utolsó két csúcs és két völgy alapján.
// "up": HH + HL, "down": LH + LL, különben "mixed".
export function structure(candles, left = 3, right = 3) {
  const { highs, lows } = swings(candles, left, right);
  if (highs.length < 2 || lows.length < 2) return "mixed";
  const [h1, h2] = highs.slice(-2);
  const [l1, l2] = lows.slice(-2);
  if (h2.price > h1.price && l2.price > l1.price) return "up";
  if (h2.price < h1.price && l2.price < l1.price) return "down";
  return "mixed";
}

export const last = (arr) => arr[arr.length - 1];
export const prev = (arr, n = 1) => arr[arr.length - 1 - n];
