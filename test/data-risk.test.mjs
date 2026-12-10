import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOkx, STEP } from "../src/lib/data.mjs";
import { checkPortfolio, sizePosition } from "../src/lib/risk.mjs";

const H = STEP["1H"];
// OKX sor: [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]
const row = (t, c, confirm = "1") => [String(t), String(c), String(c + 1), String(c - 1), String(c), "10", "10", "10", confirm];

function okxRows(n, now, { confirmLast = "1" } = {}) {
  // legújabb elöl, mint az OKX-nél
  const out = [];
  const lastOpen = now - H; // az utolsó gyertya éppen lezárult
  for (let i = 0; i < n; i++) out.push(row(lastOpen - i * H, 100 + i, i === 0 ? confirmLast : "1"));
  return out;
}

test("adat: lezárt gyertyák időrendben, rendben van", () => {
  const now = 1_800_000_000_000;
  const r = normalizeOkx(okxRows(50, now), "1H", now);
  assert.equal(r.ok, true);
  assert.equal(r.count, 50);
  assert.ok(r.candles[0].t < r.candles.at(-1).t);
});

test("adat: a még nem lezárt gyertya kimarad", () => {
  const now = 1_800_000_000_000;
  const rows = okxRows(50, now, { confirmLast: "0" });
  const r = normalizeOkx(rows, "1H", now);
  assert.equal(r.count, 49);
});

test("adat: hiányzó gyertya, hibás gyertya és elavult adat jelzése", () => {
  const now = 1_800_000_000_000;
  const gapRows = okxRows(50, now);
  gapRows.splice(10, 1);
  assert.equal(normalizeOkx(gapRows, "1H", now).ok, false);
  assert.equal(normalizeOkx(gapRows, "1H", now).gaps, 1);

  const badRows = okxRows(50, now);
  badRows[5][2] = "1"; // a maximum kisebb a záróárnál
  assert.equal(normalizeOkx(badRows, "1H", now).invalid > 0, true);

  const stale = normalizeOkx(okxRows(50, now), "1H", now + 5 * H);
  assert.equal(stale.ok, false);
  assert.equal(stale.stale, true);
});

test("adat: üres vagy hibás válaszból nincs jelzésalap", () => {
  assert.equal(normalizeOkx(undefined, "1H").ok, false);
  assert.equal(normalizeOkx([], "1H").ok, false);
});

test("méretezés: a stopnál pontosan a tervezett veszteség", () => {
  // belépő 100, stop 95 USDT, 10 000 Ft kockázat, 360 Ft/USD
  const s = sizePosition({ entry: 100, stop: 95, riskHuf: 10000, fxHuf: 360, freeCapitalHuf: 1_000_000 });
  assert.equal(s.ok, true);
  assert.ok(Math.abs(s.lossAtStopHuf - 10000) < 1e-6);
  assert.ok(Math.abs(s.qty - 10000 / (5 * 360)) < 1e-12);
  assert.equal(s.cappedByCapital, false);
});

test("méretezés: a pozíció értéke nem lépheti túl a szabad tőkét (nincs tőkeáttétel)", () => {
  // nagyon közeli stop: óriási pozíció lenne
  const s = sizePosition({ entry: 100, stop: 99.99, riskHuf: 10000, fxHuf: 360, freeCapitalHuf: 1_000_000 });
  assert.equal(s.cappedByCapital, true);
  assert.ok(s.positionValueHuf <= 1_000_000 + 1e-6);
  assert.ok(s.lossAtStopHuf < 10000);
});

test("méretezés: érvénytelen bemenet nem ad méretet", () => {
  assert.equal(sizePosition({ entry: 100, stop: 100, riskHuf: 1, fxHuf: 1, freeCapitalHuf: 1 }).ok, false);
  assert.equal(sizePosition({ entry: 100, stop: 95, riskHuf: 1, fxHuf: NaN, freeCapitalHuf: 1 }).ok, false);
});

test("portfólió: 3% összkockázati limit és korrelált csoport", () => {
  const cfg = { maxTotalRiskHuf: 30000, groups: { crypto: ["BTC", "ETH", "SOL"] }, maxPerGroup: 2 };
  assert.equal(checkPortfolio({ ...cfg, open: [], candidate: { asset: "BTC", riskHuf: 10000 } }).allowed, true);
  assert.equal(
    checkPortfolio({ ...cfg, open: [{ asset: "BTC", riskHuf: 10000 }], candidate: { asset: "BTC", riskHuf: 10000 } }).allowed,
    false,
  );
  // két kripto már nyitva: a harmadik nem mehet, bár a kockázat (30 000) még belefér
  const two = [{ asset: "BTC", riskHuf: 10000 }, { asset: "ETH", riskHuf: 10000 }];
  const third = checkPortfolio({ ...cfg, open: two, candidate: { asset: "SOL", riskHuf: 10000 } });
  assert.equal(third.allowed, false);
  assert.match(third.reason, /korrelált/);
  // limit túllépése nem korrelált eszközzel
  const heavy = [{ asset: "NVDA", riskHuf: 15000 }, { asset: "TSLA", riskHuf: 15000 }];
  const over = checkPortfolio({ ...cfg, open: heavy, candidate: { asset: "BTC", riskHuf: 10000 } });
  assert.equal(over.allowed, false);
  assert.match(over.reason, /limit/);
});
