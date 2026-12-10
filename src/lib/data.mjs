// Adatok normalizálása és ellenőrzése.
// Alapelv: hiányos, hibás vagy elavult adatból soha nem lehet jelzés.

export const STEP = { "1H": 3600000, "4H": 4 * 3600000, "1Dutc": 24 * 3600000 };

// OKX sor: [ts, open, high, low, close, vol, volCcy, volCcyQuote, confirm]
// Az OKX a legújabb gyertyát adja elsőnek; mi időrendbe tesszük, és csak a lezártakat tartjuk meg.
export function normalizeOkx(rows, bar, now = Date.now()) {
  const step = STEP[bar];
  if (!step) throw new Error(`Ismeretlen idősík: ${bar}`);
  if (!Array.isArray(rows)) {
    return { ok: false, candles: [], gaps: 0, invalid: 0, stale: true, count: 0, problem: "nincs adat" };
  }

  const candles = rows
    .filter((r) => r[8] === "1")
    .map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }))
    .sort((a, b) => a.t - b.t);

  let gaps = 0;
  let invalid = 0;
  candles.forEach((k, i) => {
    if (i && k.t - candles[i - 1].t !== step) gaps++;
    const fine =
      [k.o, k.h, k.l, k.c, k.v].every(Number.isFinite) &&
      k.l > 0 &&
      k.h >= Math.max(k.o, k.c) &&
      k.l <= Math.min(k.o, k.c);
    if (!fine) invalid++;
  });

  const last = candles.at(-1);
  // Az utolsó lezárt gyertya záródása legfeljebb egy gyertyahossznyi + 1 perc késésű lehet.
  const stale = !last || now - (last.t + step) > step + 60000;

  const problems = [];
  if (!candles.length) problems.push("nincs lezárt gyertya");
  if (gaps) problems.push(`${gaps} hiányzó gyertya`);
  if (invalid) problems.push(`${invalid} hibás gyertya`);
  if (stale) problems.push("elavult adat");

  return {
    ok: problems.length === 0,
    candles,
    count: candles.length,
    gaps,
    invalid,
    stale,
    problem: problems.join(", ") || null,
  };
}
