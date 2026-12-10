import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/lib/engine.mjs";
import { atr, swings } from "../src/lib/indicators.mjs";
import { runAsset } from "../src/lib/pipeline.mjs";
import { alignTo, bullScenario, downtrend, mkCandles, toOkxRows, uptrend, choppy, pullbackOneH } from "./helpers.mjs";

const H4 = 4 * 3600000;
const D1 = 86400000;
const H1 = 3600000;
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test("motor: emelkedő trend és 1H visszahúzódás után long jelzés, helyes stop és célok", () => {
  const { c1d, c4, c1 } = bullScenario();
  const r = analyze({ asset: "BTC", candles1d: c1d, candles4h: c4, candles1h: c1 });
  assert.equal(r.status, "signal");
  assert.equal(r.direction, "long");
  assert.ok(r.score >= 5);
  const atr4 = atr(c4, 14).at(-1);
  const dist = 1.5 * atr4;
  near(r.entry, c1.at(-1).c, 1e-6);
  near(r.entry - r.stop, dist, 1e-5);
  near(r.tp1 - r.entry, 1.5 * dist, 1e-5);
  near(r.tp2 - r.entry, 3 * dist, 1e-5);
  assert.equal(r.rr, 1.5);
  assert.ok(r.stop < r.entryZone[0], "a stop az belépési zóna alatt van");
  assert.ok(r.tp1 < r.tp2);
  assert.ok(r.signalKey.startsWith("BTC:long:"));
  assert.ok(r.reasons.length >= 5);
});

test("motor: kevés adatból nincs jelzés", () => {
  const { c1d, c4, c1 } = bullScenario();
  const r = analyze({ asset: "SPCX", candles1d: c1d, candles4h: c4.slice(-100), candles1h: c1 });
  assert.equal(r.status, "insufficient_data");
  assert.match(r.reasons[0], /kevés adat/);
});

test("motor: csökkenő trendben nincs belépés, csak kilépési figyelmeztetés (short tiltva)", () => {
  const c1d = mkCandles(downtrend(120, { start: 200, slope: 0.01, wobble: 0.03, period: 4 }), { step: D1, spread: 0.004, upVol: 80, downVol: 120 });
  const c4 = mkCandles(downtrend(280, { start: 300, slope: 0.003, wobble: 0.05, period: 3.4 }), { step: H4, spread: 0.003, upVol: 80, downVol: 120 });
  const c1 = mkCandles(downtrend(100, { start: 100, slope: 0.0015, wobble: 0.012, period: 2.5 }), { step: H1, spread: 0.0015 });
  const r = analyze({ asset: "BTC", candles1d: c1d, candles4h: c4, candles1h: c1 });
  assert.notEqual(r.status, "signal");
  assert.ok(["exit_warning", "no_signal"].includes(r.status), r.status);
  assert.notEqual(r.direction, "long");
});

test("motor: trend nélküli piacon nincs jelzés", () => {
  const c1d = mkCandles(choppy(120), { step: D1 });
  const c4 = mkCandles(choppy(280, { seed: 7 }), { step: H4 });
  const c1 = mkCandles(choppy(100, { seed: 99 }), { step: H1 });
  const r = analyze({ asset: "ETH", candles1d: c1d, candles4h: c4, candles1h: c1 });
  assert.equal(r.status, "no_signal");
});

test("motor: erős trend, de az 1H belépés nem teljesül (üldözés) -> nincs jelzés", () => {
  const { c1d, c4 } = bullScenario();
  // tiszta emelkedő 1H sor, visszahúzódás nélkül
  const c1 = mkCandles(uptrend(100, { start: 100, slope: 0.0015, wobble: 0, period: 2.5 }).map((x) => x * 2.7), { step: H1, spread: 0.0015 });
  const r = analyze({ asset: "BTC", candles1d: c1d, candles4h: c4, candles1h: c1 });
  assert.equal(r.status, "no_signal");
  assert.match(r.reasons[0], /1H belépési feltétel/);
});

test("motor: túl közeli ellenállás blokkolja a jelzést", () => {
  const { c1d, c4 } = bullScenario();
  const atr4 = atr(c4, 14).at(-1);
  const top = Math.max(...swings(c4.slice(-120)).highs.map((h) => h.price));
  // az 1H belépő épp a legmagasabb 4H csúcs alá kerül, fél ATR-re
  const raw = pullbackOneH({ scale: 1 });
  const scale = (top - 0.5 * atr4) / raw.at(-1).c;
  const c1 = pullbackOneH({ scale });
  const r = analyze({ asset: "BTC", candles1d: c1d, candles4h: c4, candles1h: c1 });
  assert.equal(r.status, "no_signal");
  assert.match(r.reasons[0], /ellenállás/);
});

// ---- teljes folyamat: adat -> elemzés -> kockázat -> méretezés ----
function rowsFor(scn, now) {
  return {
    "1Dutc": toOkxRows(alignTo(scn.c1d, D1, now)),
    "4H": toOkxRows(alignTo(scn.c4, H4, now)),
    "1H": toOkxRows(alignTo(scn.c1, H1, now)),
  };
}
const NOW = 1_800_000_000_000;

test("folyamat: jelzés méretezéssel; a stopnál a veszteség pontosan 10 000 Ft", () => {
  const scn = bullScenario();
  const r = runAsset({ asset: "BTC", rows: rowsFor(scn, NOW), now: NOW, fxHuf: 360 });
  assert.equal(r.status, "signal");
  assert.equal(r.sizing.riskHuf, 10000);
  assert.ok(Math.abs(r.sizing.lossAtStopHuf - 10000) <= 1);
  assert.ok(r.sizing.positionValueHuf <= 1_000_000);
  // visszaszámolás: db * (belépő - stop) * árfolyam = kockázat
  near(r.sizing.qty * (r.entry - r.stop) * 360, 10000, 1e-3);
  assert.equal(r.sizing.totalOpenRiskAfterHuf, 10000);
});

test("folyamat: elavult adatnál nincs jelzés", () => {
  const scn = bullScenario();
  const r = runAsset({ asset: "BTC", rows: rowsFor(scn, NOW), now: NOW + 6 * H1, fxHuf: 360 });
  assert.equal(r.status, "data_error");
  assert.match(r.reasons.join(" "), /elavult/);
});

test("folyamat: hiányzó gyertyánál nincs jelzés", () => {
  const scn = bullScenario();
  const rows = rowsFor(scn, NOW);
  rows["4H"].splice(20, 1);
  const r = runAsset({ asset: "BTC", rows, now: NOW, fxHuf: 360 });
  assert.equal(r.status, "data_error");
  assert.match(r.reasons.join(" "), /hiányzó/);
});

test("folyamat: nem lezárt utolsó gyertyát nem használ", () => {
  const scn = bullScenario();
  const rows = rowsFor(scn, NOW);
  rows["1H"][0][8] = "0"; // az utolsó 1H gyertya még fut
  const r = runAsset({ asset: "BTC", rows, now: NOW, fxHuf: 360 });
  // a maradék 1H sorból nem lehet ugyanaz a jelzés: vagy adathiba, vagy más eredmény, de ugyanaz a belépő nem
  if (r.status === "signal") assert.notEqual(r.entry, scn.c1.at(-1).c);
});

test("folyamat: árfolyam nélkül nincs jelzés", () => {
  const scn = bullScenario();
  const r = runAsset({ asset: "BTC", rows: rowsFor(scn, NOW), now: NOW });
  assert.equal(r.status, "data_error");
  assert.match(r.reasons[0], /árfolyam/);
});

test("folyamat: a kockázati keret blokkol (korrelált csoport, összkockázat)", () => {
  const scn = bullScenario();
  const rows = rowsFor(scn, NOW);
  const twoCrypto = [{ asset: "ETH", riskHuf: 10000, valueHuf: 100000 }, { asset: "SOL", riskHuf: 10000, valueHuf: 100000 }];
  const a = runAsset({ asset: "BTC", rows, now: NOW, fxHuf: 360, open: twoCrypto });
  assert.equal(a.status, "blocked");
  assert.match(a.reasons.at(-1), /korrelált/);
  const heavy = [{ asset: "NVDA", riskHuf: 15000 }, { asset: "TSLA", riskHuf: 15000 }];
  const b = runAsset({ asset: "BTC", rows, now: NOW, fxHuf: 360, open: heavy });
  assert.equal(b.status, "blocked");
  assert.match(b.reasons.at(-1), /limit/);
});
