import test from "node:test";
import assert from "node:assert/strict";
import { aggregate, prepare, runBacktest, stepPosition, summarize, DEFAULT_COST } from "../src/lib/backtest.mjs";
import { fetchHistory1h } from "../src/lib/history.mjs";

const H = 3600000;
const T0 = Math.floor(Date.UTC(2024, 0, 1) / 86400000) * 86400000;
function gen(n, seed) {
  let s = seed;
  const r = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  let p = 100;
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = p;
    p = p * (1 + Math.sin(i / 1500) * 0.0004 + (r() - 0.5) * 0.012);
    out.push({ t: T0 + i * H, o, h: Math.max(o, p) * (1 + r() * 0.003), l: Math.min(o, p) * (1 - r() * 0.003), c: p, v: 100 + r() * 50 });
  }
  return out;
}

test("aggregate: 4H és napi gyertya, csak teljes szeletek", () => {
  const c = Array.from({ length: 30 }, (_, i) => ({ t: T0 + i * H, o: i, h: i + 2, l: i - 1, c: i + 1, v: 1 }));
  const h4 = aggregate(c, 4);
  assert.equal(h4.length, 7);
  assert.deepEqual([h4[0].o, h4[0].c, h4[0].h, h4[0].l, h4[0].v], [0, 4, 5, -1, 4]);
  assert.equal(aggregate(c, 24).length, 1);
  // hiányzó óra -> a szelet kimarad
  const holey = c.filter((k) => k.t !== T0 + 5 * H);
  assert.equal(aggregate(holey, 4).length, 6);
  // félkész első szelet kimarad
  assert.equal(aggregate(c.slice(2), 4).length, 6);
});

test("history: lapozás, duplikátum nélkül, időrendben", async () => {
  const all = Array.from({ length: 250 }, (_, i) => T0 + i * H);
  const calls = [];
  const fetchFn = async (url) => {
    const after = +new URL(url).searchParams.get("after");
    calls.push(after);
    const rows = all.filter((t) => t < after).sort((a, b) => b - a).slice(0, 100)
      .map((t) => [String(t), "1", "2", "0.5", "1.5", "10", "0", "0", "1"]);
    return { ok: true, json: async () => ({ code: "0", data: rows }) };
  };
  const out = await fetchHistory1h({ instId: "BTC-USDT", fromTs: T0, toTs: T0 + 250 * H, fetchFn, sleep: async () => {} });
  assert.equal(out.length, 250);
  assert.ok(out.every((k, i) => i === 0 || k.t > out[i - 1].t));
  assert.equal(calls.length, 3);
});

test("history: 429 esetén újrapróbál, tartós hibánál hibát dob", async () => {
  let n = 0;
  const flaky = async () => {
    if (n++ < 2) return { ok: false, status: 429, json: async () => ({}) };
    return { ok: true, json: async () => ({ code: "0", data: [["1700000000000", "1", "2", "0.5", "1.5", "1", "0", "0", "1"]] }) };
  };
  const out = await fetchHistory1h({ instId: "X", fromTs: 1699990000000, toTs: 1700000100000, fetchFn: flaky, sleep: async () => {} });
  assert.equal(out.length, 1);
  await assert.rejects(fetchHistory1h({ instId: "X", fromTs: 0, fetchFn: async () => ({ ok: false }), sleep: async () => {}, maxRetries: 1 }));
  // nem lezárt gyertya kimarad
  const open = async () => ({ ok: true, json: async () => ({ code: "0", data: [["1700000000000", "1", "2", "0.5", "1.5", "1", "0", "0", "0"]] }) });
  assert.equal((await fetchHistory1h({ instId: "X", fromTs: 0, fetchFn: open, sleep: async () => {} })).length, 0);
});

const mkPos = () => ({ entry: 100, stop: 95, tp1: 107.5, tp2: 115, remaining: 1, tp1hit: false, bars: 0 });
const cost0 = { fee: 0, slip: 0, maxHoldBars: 336 };
const cd = (o, h, l, c) => ({ o, h, l, c });
const frac = (ex) => ex.map((e) => `${e.reason}:${e.frac}@${e.px}`);

test("stepPosition: stop, TP1+TP2, TP1 majd break-even, gap, időkorlát", () => {
  let p = mkPos();
  assert.deepEqual(frac(stepPosition(p, cd(100, 101, 94, 96), cost0)), ["stop:1@95"]);
  p = mkPos();
  assert.deepEqual(frac(stepPosition(p, cd(101, 108, 100.5, 107), cost0)), ["TP1:0.5@107.5"]);
  assert.equal(p.stop, 100);
  assert.deepEqual(frac(stepPosition(p, cd(107, 116, 106, 115), cost0)), ["TP2:0.5@115"]);
  p = mkPos();
  stepPosition(p, cd(101, 108, 100.5, 107), cost0);
  assert.deepEqual(frac(stepPosition(p, cd(105, 106, 99, 100), cost0)), ["break-even:0.5@100"]);
  p = mkPos();
  assert.deepEqual(frac(stepPosition(p, cd(92, 93, 90, 91), cost0)), ["stop:1@92"]); // gap lefelé: nyitóáron
  // egy gyertyában TP1 és visszaesés: óvatosan break-even
  p = mkPos();
  const ex = stepPosition(p, cd(100, 108, 99, 101), cost0);
  assert.deepEqual(frac(ex), ["TP1:0.5@107.5", "break-even:0.5@100"]);
  // időkorlát
  p = mkPos();
  p.bars = 335;
  assert.deepEqual(frac(stepPosition(p, cd(100, 101, 99, 100.5), { ...cost0, maxHoldBars: 336 })), ["időkorlát:1@100.5"]);
  // csúszás a stopnál rontja a kilépést
  p = mkPos();
  assert.ok(stepPosition(p, cd(100, 101, 94, 96), { ...cost0, slip: 0.01 })[0].px < 95);
});

test("visszateszt: determinisztikus, a stop veszteség ≈ -1R díjak nélkül", () => {
  const data = { BTC: prepare(gen(9000, 7)), ETH: prepare(gen(9000, 8)) };
  const from = T0 + 260 * 24 * H;
  const cost = { fee: 0, slip: 0, maxHoldBars: 336 };
  const a = runBacktest({ data, evalFromTs: from, cost });
  const b = runBacktest({ data, evalFromTs: from, cost });
  assert.deepEqual(a.trades, b.trades);
  assert.ok(a.trades.length > 0);
  for (const t of a.trades.filter((x) => x.reason === "stop")) assert.ok(Math.abs(t.R + 1) < 1e-6, `stop R=${t.R}`);
  // díjak rontanak
  const c = runBacktest({ data, evalFromTs: from });
  const sum = (x) => x.trades.reduce((s, t) => s + t.R, 0);
  assert.ok(sum(c) < sum(a));
  const s = summarize(c.trades, data, from);
  assert.equal(s.overall.trades, c.trades.length);
});

test("visszateszt: NINCS jövőbe nézés (a későbbi adat nem változtatja a korábbi belépéseket)", () => {
  const full = gen(16000, 11);
  const cut = 12000;
  const from = T0 + 260 * 24 * H;
  const A = runBacktest({ data: { BTC: prepare(full) }, evalFromTs: from });
  const B = runBacktest({ data: { BTC: prepare(full.slice(0, cut)) }, evalFromTs: from });
  const limit = T0 + (cut - 2) * H;
  const ea = A.trades.filter((t) => t.entryT < limit).map((t) => t.entryT);
  const eb = B.trades.filter((t) => t.entryT < limit).map((t) => t.entryT);
  assert.ok(ea.length >= 3, `csak ${ea.length} belépés`);
  assert.deepEqual(ea, eb);
});

test("visszateszt: kockázati korlát (max 3% nyitott) érvényesül", () => {
  const data = { BTC: prepare(gen(9000, 21)), ETH: prepare(gen(9000, 21)), SOL: prepare(gen(9000, 21)) };
  const from = T0 + 260 * 24 * H;
  const r = runBacktest({ data, evalFromTs: from });
  // minden időpontban legfeljebb 3 pozíció x 1% = 3% kockázat
  const ev = [];
  for (const t of r.trades) { ev.push([t.entryT, 1], [t.exitT, -1]); }
  ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let open = 0, max = 0;
  for (const [, d] of ev) { open += d; max = Math.max(max, open); }
  assert.ok(max <= 2, `egyszerre ${max} pozíció`); // a kripto csoportban max 2
});
