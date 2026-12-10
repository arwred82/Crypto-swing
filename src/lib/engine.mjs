// Jelzésmotor: napi trend -> 4H trend és struktúra -> 1H belépés -> stop/TP -> jelzésminőség.
// Csak LEZÁRT gyertyákat kap (lásd data.mjs), időrendben, a legújabb az utolsó.

import { DEFAULT_PROFILE } from "./config.mjs";
import {
  adx as adxFn,
  atr as atrFn,
  bollinger,
  ema,
  last,
  macd as macdFn,
  obv as obvFn,
  pivots,
  prev,
  relVolume,
  rsi as rsiFn,
  sma,
  structure,
  swings,
} from "./indicators.mjs";

const fin = (...v) => v.every(Number.isFinite);
const price = (x) => (Number.isFinite(x) ? Number(x.toPrecision(7)) : null);

function base(asset, status, extra = {}) {
  return { asset, status, direction: null, quality: null, score: null, reasons: [], ...extra };
}

export function analyze({ asset, profile = DEFAULT_PROFILE, candles1d, candles4h, candles1h }) {
  const p = { ...DEFAULT_PROFILE, ...profile };

  // 1. Elég adat van-e? (EMA200 a 4H-n, EMA50 a napin, az 1H belépéshez is kell előzmény)
  if (candles4h.length < p.minCandles4h || candles1d.length < p.minCandles1d || candles1h.length < p.minCandles1h) {
    return base(asset, "insufficient_data", {
      reasons: [
        `kevés adat (4H: ${candles4h.length}/${p.minCandles4h}, napi: ${candles1d.length}/${p.minCandles1d}, 1H: ${candles1h.length}/${p.minCandles1h})`,
      ],
    });
  }

  // 2. Indikátorok
  const c1d = candles1d.map((k) => k.c);
  const d21 = ema(c1d, p.emaPeriods[0]);
  const d50 = ema(c1d, p.emaPeriods[1]);
  const d200 = ema(c1d, p.emaPeriods[2]);

  const c4 = candles4h.map((k) => k.c);
  const e21 = ema(c4, p.emaPeriods[0]);
  const e50 = ema(c4, p.emaPeriods[1]);
  const e200 = ema(c4, p.emaPeriods[2]);
  const rsi14 = rsiFn(c4, p.rsiPeriods[1]);
  const m = macdFn(c4, ...p.macd);
  const dmi = adxFn(candles4h, p.adxPeriod);
  const atr4 = atrFn(candles4h, p.atrPeriod);
  const bb = bollinger(c4);
  const obv4 = obvFn(candles4h);
  const obvAvg = sma(obv4, 20);
  const rv4 = relVolume(candles4h, 20);
  const struct4 = structure(candles4h);

  const c1 = candles1h.map((k) => k.c);
  const h21 = ema(c1, p.emaPeriods[0]);
  const atr1 = atrFn(candles1h, p.atrPeriod);
  const rsi7 = rsiFn(c1, p.rsiPeriods[0]);

  const need = [
    last(d21), last(d50), last(e21), last(e50), last(e200), last(rsi14), last(m.hist),
    last(dmi.adx), last(dmi.plusDI), last(dmi.minusDI), last(atr4), last(obvAvg),
    last(h21), last(atr1), last(rsi7), prev(rsi7),
  ];
  if (!fin(...need)) {
    return base(asset, "insufficient_data", { reasons: ["az indikátorok nem számolhatók (kevés vagy hibás adat)"] });
  }

  const dClose = last(c1d);
  const hasD200 = Number.isFinite(last(d200));
  const close4 = last(c4);
  const lastH = last(candles1h);

  // 3. Pontozás irányonként (max. 7 pont)
  function score(dir) {
    const up = dir === "long";
    const pts = [];
    const add = (ok, text) => ok && pts.push(text);
    add(up ? dClose > last(d50) && last(d21) > last(d50) : dClose < last(d50) && last(d21) < last(d50),
      up ? "napi trend emelkedő (ár és EMA21 az EMA50 felett)" : "napi trend csökkenő");
    add(hasD200 && (up ? dClose > last(d200) : dClose < last(d200)),
      up ? "napi ár az EMA200 felett" : "napi ár az EMA200 alatt");
    add(up ? last(e21) > last(e50) && last(e50) > last(e200) : last(e21) < last(e50) && last(e50) < last(e200),
      up ? "4H EMA21 > EMA50 > EMA200" : "4H EMA21 < EMA50 < EMA200");
    add(last(dmi.adx) >= p.adxMin && (up ? last(dmi.plusDI) > last(dmi.minusDI) : last(dmi.minusDI) > last(dmi.plusDI)),
      `4H trend (ADX ${last(dmi.adx).toFixed(0)} ≥ ${p.adxMin}, ${up ? "DI+ > DI-" : "DI- > DI+"})`);
    add(struct4 === (up ? "up" : "down"), up ? "4H struktúra: HH/HL" : "4H struktúra: LH/LL");
    add(up ? last(m.hist) > 0 && last(rsi14) >= 45 && last(rsi14) <= 72 : last(m.hist) < 0 && last(rsi14) >= 28 && last(rsi14) <= 55,
      `4H momentum (MACD hisztogram ${up ? "pozitív" : "negatív"}, RSI ${last(rsi14).toFixed(0)})`);
    add(up ? last(obv4) > last(obvAvg) : last(obv4) < last(obvAvg),
      up ? "OBV az átlaga felett (vételi nyomás)" : "OBV az átlaga alatt (eladási nyomás)");
    return pts;
  }
  const longPts = score("long");
  const shortPts = score("short");

  const indicators = {
    daily: { close: price(dClose), ema21: price(last(d21)), ema50: price(last(d50)), ema200: hasD200 ? price(last(d200)) : null },
    h4: {
      close: price(close4), ema21: price(last(e21)), ema50: price(last(e50)), ema200: price(last(e200)),
      rsi14: price(last(rsi14)), macdHist: price(last(m.hist)), adx: price(last(dmi.adx)),
      plusDI: price(last(dmi.plusDI)), minusDI: price(last(dmi.minusDI)), atr: price(last(atr4)),
      relVolume: price(last(rv4)), structure: struct4,
      bbUpper: price(last(bb.upper)), bbLower: price(last(bb.lower)),
    },
    h1: { close: price(lastH.c), ema21: price(last(h21)), rsi7: price(last(rsi7)), atr: price(last(atr1)) },
    pivots: Object.fromEntries(Object.entries(pivots(last(candles1d))).map(([k, v]) => [k, price(v)])),
  };
  const trend = { daily: longPts.length > shortPts.length ? "up" : shortPts.length > longPts.length ? "down" : "flat", h4: struct4 };

  // 4. Irány kiválasztása
  const bestLong = longPts.length >= shortPts.length;
  const dir = bestLong ? "long" : "short";
  const pts = bestLong ? longPts : shortPts;

  if (dir === "short") {
    if (pts.length >= p.minScore) {
      return base(asset, "exit_warning", {
        direction: "short", score: pts.length, reasons: pts, trend, indicators,
        note: "Csökkenő trend. Tőkeáttétel nélkül nincs short belépés, de nyitott long pozíciónál ez kilépési figyelmeztetés.",
      });
    }
    return base(asset, "no_signal", { score: pts.length, reasons: ["nincs elég erős trend"], trend, indicators });
  }
  if (pts.length < p.minScore) {
    return base(asset, "no_signal", {
      score: pts.length, reasons: [`a trendpontszám ${pts.length}/7, legalább ${p.minScore} kell`], trend, indicators,
    });
  }

  // 5. 1H belépési feltétel (visszahúzódás az EMA21-hez, majd visszatérés fölé)
  const n1 = candles1h.length;
  let pulledBack = false;
  for (let i = n1 - p.pullbackLookback; i < n1; i++) {
    if (candles1h[i].l <= h21[i] + 0.25 * atr1[i]) pulledBack = true;
  }
  const reclaimed = lastH.c > last(h21) && lastH.c > lastH.o;
  const turning = last(rsi7) > prev(rsi7) && last(rsi7) < 70;
  const notExtended = lastH.c - last(h21) <= p.maxExtensionAtr * last(atr1);
  const trigger = [];
  if (!pulledBack) trigger.push("nem volt visszahúzódás az 1H EMA21-hez");
  if (!reclaimed) trigger.push("az utolsó 1H gyertya nem zárt az EMA21 felett emelkedő gyertyával");
  if (!turning) trigger.push("az 1H RSI7 nem fordul felfelé");
  if (!notExtended) trigger.push("az ár már túl messze van az EMA21-től (üldözés)");
  if (trigger.length) {
    return base(asset, "no_signal", { score: pts.length, reasons: ["1H belépési feltétel nem teljesül: " + trigger.join("; ")], trend, indicators });
  }

  // 6. Belépő, stop, célok
  const entry = lastH.c;
  const dist = p.atrStopMult * last(atr4);
  const stop = entry - dist;
  const tp1 = entry + p.tp1R * dist;
  const tp2 = entry + p.tp2R * dist;
  const rr = p.tp1R;
  if (!(stop > 0) || rr < p.minRR) {
    return base(asset, "no_signal", { score: pts.length, reasons: ["a stop vagy a kockázat/hozam nem megfelelő"], trend, indicators });
  }

  // 7. Van-e hely a következő ellenállásig?
  const sw = swings(candles4h.slice(-120));
  const levels = sw.highs.map((h) => h.price).filter((x) => x > entry);
  const r1 = pivots(last(candles1d)).r1;
  if (r1 > entry) levels.push(r1);
  const nearest = levels.length ? Math.min(...levels) : null;
  const room = nearest ? (nearest - entry) / dist : null;
  if (nearest && room < p.minRR) {
    return base(asset, "no_signal", {
      score: pts.length,
      reasons: [`a következő ellenállás (${price(nearest)}) túl közel van: ${room.toFixed(2)}R hely, legalább ${p.minRR}R kell`],
      trend, indicators,
    });
  }

  const quality = pts.length >= p.strongScore ? "erős" : "közepes";
  return {
    asset,
    status: "signal",
    direction: "long",
    quality,
    score: pts.length,
    reasons: [
      ...pts,
      "1H: visszahúzódás az EMA21-hez, majd visszatérés fölé, RSI7 fordul felfelé",
    ],
    entry: price(entry),
    entryZone: [price(entry - 0.3 * last(atr1)), price(entry + 0.1 * last(atr1))],
    stop: price(stop),
    tp1: price(tp1),
    tp2: price(tp2),
    rr,
    roomToResistanceR: room === null ? null : Number(room.toFixed(2)),
    timeframe: "1H belépés / 4H trend / napi megerősítés",
    trend,
    indicators,
    // Ugyanarra a 4H gyertyára ugyanaz a kulcs: az értesítésnél ez szűri a duplikátumot.
    signalKey: `${asset}:long:${last(candles4h).t}`,
    candleTime1h: lastH.t,
  };
}
