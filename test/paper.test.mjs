import test from "node:test";
import assert from "node:assert/strict";
import { emptyState, updatePaper, paperSummary } from "../src/lib/paper.mjs";
import { runTick } from "../src/lib/tick.mjs";
import { alignTo, bullScenario, toOkxRows } from "./helpers.mjs";

const H = 3600000;
const T = Math.floor(Date.UTC(2026, 5, 1) / H) * H;
const c = (i, o, h, l, cl) => ({ t: T + i * H, o, h, l, c: cl, v: 1 });
const zero = { fee: 0, slip: 0, maxHoldBars: 336 };
const sig = (asset = "BTC", extra = {}) => ({
  asset, status: "signal", signalKey: `${asset}:long:1`, candleTime1h: T, score: 6, quality: "erős",
  entry: 100, stop: 95, tp1: 107.5, tp2: 115, ...extra,
});
const run = (st, results, candles, now, cost = zero) => updatePaper(st, { results, candles1h: candles, fxHuf: 340, now, cost });

test("papír: jelzés -> függő -> belépés a következő nyitáson -> stop = -1R", () => {
  let st = run(emptyState(), [sig()], { BTC: [c(0, 99, 101, 98, 100)] }, T + H + 60000);
  assert.equal(st.pending.length, 1);
  assert.equal(st.signals[0].fill, "függőben");
  // a következő gyertya még nem zárt: tovább vár
  st = run(st, [], { BTC: [c(0, 99, 101, 98, 100)] }, T + H + 120000);
  assert.equal(st.pending.length, 1);
  // a belépő gyertya lezárult (nyitás 100), közben a stop is megvolt
  st = run(st, [], { BTC: [c(0, 99, 101, 98, 100), c(1, 100, 101, 94, 96)] }, T + 2 * H + 60000);
  assert.equal(st.open.length, 0);
  assert.equal(st.closed.length, 1);
  assert.ok(Math.abs(st.closed[0].R + 1) < 1e-9);
  assert.equal(st.closed[0].reason, "stop");
  assert.equal(st.signals[0].fill, "belépett");
});

test("papír: TP1 + TP2, a gyertyák nem számolódnak kétszer", () => {
  const candles = { BTC: [c(0, 99, 101, 98, 100), c(1, 100, 101, 99.5, 100.5), c(2, 101, 108, 100.5, 107), c(3, 107, 116, 106, 115)] };
  let st = run(emptyState(), [sig()], { BTC: [candles.BTC[0]] }, T + H + 1);
  st = run(st, [], { BTC: candles.BTC.slice(0, 3) }, T + 3 * H + 1);
  assert.equal(st.open.length, 1);
  const bars = st.open[0].bars;
  st = run(st, [], { BTC: candles.BTC.slice(0, 3) }, T + 3 * H + 2); // ugyanaz az adat még egyszer
  assert.equal(st.open[0].bars, bars);
  st = run(st, [], candles, T + 4 * H + 1);
  assert.equal(st.closed.length, 1);
  assert.equal(st.closed[0].reason, "TP2");
  // 0,5 x 1,5R + 0,5 x 3R = 2,25R
  assert.ok(Math.abs(st.closed[0].R - 2.25) < 1e-9, `R=${st.closed[0].R}`);
  assert.equal(paperSummary(st).trades, 1);
});

test("papír: ugyanarra a jelzésre nincs második belépés; elszaladt ár és lejárt jelzés kimarad", () => {
  let st = run(emptyState(), [sig(), sig()], { BTC: [] }, T + 1);
  assert.equal(st.pending.length, 1);
  assert.equal(st.signals.length, 1);
  // a belépő nyitás már a TP1 felett: kimarad
  st = run(st, [], { BTC: [c(1, 108, 109, 107, 108)] }, T + 2 * H + 1);
  assert.equal(st.open.length, 0);
  assert.match(st.signals[0].fill, /kimaradt/);
  // soha nem érkezik gyertya: lejár
  let st2 = run(emptyState(), [sig()], { BTC: [] }, T + 1);
  st2 = run(st2, [], { BTC: [] }, T + 5 * H);
  assert.equal(st2.pending.length, 0);
  assert.equal(st2.signals[0].fill, "lejárt");
});

test("papír: kriptó csoportban legfeljebb 2 nyitott pozíció", () => {
  const cs = (a) => [c(0, 99, 101, 98, 100), c(1, 100, 101, 99.5, 100.5)];
  const results = ["BTC", "ETH", "SOL"].map((a) => sig(a));
  let st = run(emptyState(), results, { BTC: [], ETH: [], SOL: [] }, T + 1);
  assert.equal(st.pending.length, 3);
  st = run(st, [], { BTC: cs(), ETH: cs(), SOL: cs() }, T + 2 * H + 1);
  assert.equal(st.open.length, 2);
  assert.ok(st.signals.some((x) => /kimaradt/.test(x.fill)));
});

test("tick: élő adat -> állapot mentése, ismételt futásra nincs duplikátum", async () => {
  const scn = bullScenario();
  const now = Date.now();
  const D1 = 86400000, H4 = 4 * H;
  const rows = { "1Dutc": toOkxRows(alignTo(scn.c1d, D1, now)), "4H": toOkxRows(alignTo(scn.c4, H4, now)), "1H": toOkxRows(alignTo(scn.c1, H, now)) };
  const live = { fx: 340, source: "teszt", assets: ["BTC", "ETH", "SOL"].map((a) => [a, { symbol: a + "-USDT" }]), fetched: [rows, rows, rows] };
  const mem = {};
  const store = { async get(k) { return mem[k] ? JSON.parse(mem[k]) : null; }, async setJSON(k, v) { mem[k] = JSON.stringify(v); } };
  const a = await runTick({ store, live, now });
  assert.equal(a.signals.length, 3);
  assert.equal(a.pending.length, 3);
  const b = await runTick({ store, live, now: now + 60000 });
  assert.equal(b.signals.length, 3);
  assert.equal(b.pending.length, 3);
  // hibás adatnál nem lesz új jelzés, és megjelenik a megjegyzés
  const bad = { ...live, fetched: [{ ...rows, "1H": null }, rows, rows] };
  const c2 = await runTick({ store, live: bad, now: now + 120000 });
  assert.ok(c2.note);
});
