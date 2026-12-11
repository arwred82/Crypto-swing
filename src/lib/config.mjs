// Alapbeállítások és eszközönkénti profilok.
// FIGYELEM: az itt szereplő küszöbök KEZDŐ értékek, visszatesztelés nélkül.
// Éles pénzzel való használat előtt tesztelni és hangolni kell őket.

export const ACCOUNT = {
  capitalHuf: 1_000_000,
  riskPct: 0.01, // pozíciónként 1% = 10 000 Ft
  maxTotalRiskPct: 0.03, // összes nyitott kockázat: 3% = 30 000 Ft (jóváhagyva)
  maxPerGroup: 2, // egy korrelált csoportból egyszerre legfeljebb ennyi pozíció
};

export const GROUPS = {
  crypto: ["BTC", "ETH", "SOL"],
};

// Közös alapprofil. Minden eszköz ezt örökli, és felülírhatja.
export const DEFAULT_PROFILE = {
  // Short belépés nincs: tőkeáttétel nélkül nem használható. Csökkenő trendnél a motor kilépési figyelmeztetést ad.
  emaPeriods: [21, 50, 200],
  rsiPeriods: [7, 14],
  macd: [12, 26, 9],
  adxPeriod: 14,
  adxMin: 20, // ennél gyengébb trendben nincs jelzés
  atrPeriod: 14,
  atrStopMult: 2.0, // stop távolság = ennyiszeres 4H ATR (visszateszt: 1,5-tel gyenge, 2,0-val pozitív)
  tp1R: 1.5, // TP1 = 1,5 × kockázat
  tp2R: 3, // TP2 = 3 × kockázat
  minRR: 1.5, // minimális kockázat/hozam, és a következő ellenállásig is ennyi hely kell
  minScore: 5, // a 7 pontból legalább ennyi kell (jelzésérzékenység)
  strongScore: 6,
  maxRiskPct: 0.01,
  minCandles1h: 60,
  minCandles4h: 200, // EMA200-hoz
  minCandles1d: 60,
  pullbackLookback: 6, // 1H gyertyák száma, amelyben vissza kellett húzódnia az EMA21-hez
  maxExtensionAtr: 1.2, // a záróár legfeljebb ennyi 1H ATR-rel lehet az EMA21 felett
};

// Eszközönkénti felülírások. Egyelőre azonosak: a hangolás a visszateszt után jön.
export const PROFILES = {
  BTC: { ...DEFAULT_PROFILE, symbol: "BTC-USDT" },
  ETH: { ...DEFAULT_PROFILE, symbol: "ETH-USDT" },
  SOL: { ...DEFAULT_PROFILE, symbol: "SOL-USDT" },
};
