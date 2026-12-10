import test from "node:test";
import assert from "node:assert/strict";
import { adx, atr, bollinger, ema, macd, obv, pivots, relVolume, rsi, sma, structure, swings } from "../src/lib/indicators.mjs";
import { mkCandles, uptrend, downtrend, choppy } from "./helpers.mjs";

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("SMA kézzel számolt értéke", () => {
  const out = sma([1, 2, 3, 4, 5], 3);
  assert.ok(Number.isNaN(out[1]));
  close(out[2], 2);
  close(out[4], 4);
});

test("EMA: konstans sorra konstans, a kezdőérték az SMA", () => {
  const e = ema(new Array(50).fill(7), 10);
  assert.ok(Number.isNaN(e[8]));
  close(e[9], 7);
  close(e[49], 7);
  // 1..10 átlaga 5,5 ; következő érték 11: 11*k + 5,5*(1-k), k = 2/11
  const e2 = ema([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 10);
  close(e2[9], 5.5);
  close(e2[10], 11 * (2 / 11) + 5.5 * (1 - 2 / 11));
});

test("RSI: csak emelkedő sor 100, csak csökkenő 0, konstans 50", () => {
  close(rsi(Array.from({ length: 40 }, (_, i) => 100 + i), 14).at(-1), 100);
  close(rsi(Array.from({ length: 40 }, (_, i) => 100 - i), 14).at(-1), 0);
  close(rsi(new Array(40).fill(100), 14).at(-1), 50);
});

test("RSI: Wilder-példa 14 periódusra (ismert tankönyvi sor)", () => {
  // Wilder/StockCharts klasszikus adatsor, az első RSI(14) érték kb. 70,46
  const c = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
  close(rsi(c, 14)[14], 70.46, 0.05);
});

test("ATR: konstans tartományú gyertyákra egyenlő a tartománnyal", () => {
  const candles = Array.from({ length: 40 }, (_, i) => ({ t: i, o: 100, h: 102, l: 98, c: 100, v: 1 }));
  close(atr(candles, 14).at(-1), 4);
});

test("ADX: erős trendben magas és DI+ > DI-, csökkenőben fordítva, oldalazóban alacsony", () => {
  const up = adx(mkCandles(uptrend(200, { wobble: 0 })), 14);
  assert.ok(up.adx.at(-1) > 40, `ADX ${up.adx.at(-1)}`);
  assert.ok(up.plusDI.at(-1) > up.minusDI.at(-1));
  const down = adx(mkCandles(downtrend(200, { wobble: 0 })), 14);
  assert.ok(down.minusDI.at(-1) > down.plusDI.at(-1));
  const flat = adx(mkCandles(choppy(200)), 14);
  assert.ok(flat.adx.at(-1) < 25, `ADX ${flat.adx.at(-1)}`);
});

test("MACD: emelkedőben pozitív vonal és hisztogram határon belül", () => {
  const m = macd(uptrend(150, { wobble: 0 }));
  assert.ok(m.line.at(-1) > 0);
  assert.ok(Number.isFinite(m.hist.at(-1)));
});

test("Bollinger: konstans sorra a sávok összeesnek", () => {
  const b = bollinger(new Array(30).fill(50));
  close(b.upper.at(-1), 50);
  close(b.lower.at(-1), 50);
});

test("OBV és relatív volumen", () => {
  const candles = [
    { c: 10, v: 5 }, { c: 11, v: 3 }, { c: 11, v: 9 }, { c: 10, v: 4 },
  ];
  assert.deepEqual(obv(candles), [0, 3, 3, -1]);
  const rv = relVolume(Array.from({ length: 21 }, (_, i) => ({ v: i === 20 ? 40 : 10 })), 20);
  close(rv[20], 4);
});

test("Pivot szintek az előző napból", () => {
  const p = pivots({ h: 110, l: 90, c: 100 });
  close(p.p, 100);
  close(p.r1, 110);
  close(p.s1, 90);
  close(p.r2, 120);
  close(p.s2, 80);
});

test("Struktúra: emelkedő HH/HL, csökkenő LH/LL, oldalazó vegyes", () => {
  const opts = { start: 100, slope: 0.004, wobble: 0.06 };
  assert.equal(structure(mkCandles(uptrend(120, opts), { step: 14400000 })), "up");
  assert.equal(structure(mkCandles(downtrend(120, opts), { step: 14400000 })), "down");
  // kézzel épített sor: magasabb csúcs (14 -> 14,5), de alacsonyabb mélypont (10 -> 9) = vegyes
  const mixed = [10, 11, 12, 13, 14, 13, 12, 11, 10, 11, 12, 13, 14.5, 13, 12, 11, 9, 10, 11, 12];
  assert.equal(structure(mkCandles(mixed, { spread: 0.0005 })), "mixed");
});

test("Lengőpont: az utolsó gyertyák még nem lehetnek lengőpontok", () => {
  const c = mkCandles([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((x) => x * 10));
  const s = swings(c, 3, 3);
  assert.equal(s.highs.length, 0);
});
