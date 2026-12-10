// 1. szakasz: OKX publikus API szerveroldali tesztje
const BASE = "https://eea.okx.com/api/v5/market/candles";
const SYMBOLS = ["BTC-USDT", "ETH-USDT", "SOL-USDT"];
const HOUR = 3600000;
// 1Dutc: UTC éjfélkor záró napi gyertya (a sima 1D UTC+8 szerint zár)
const BARS = { "1H": HOUR, "4H": 4 * HOUR, "1Dutc": 24 * HOUR };

async function check(instId, bar) {
  const step = BARS[bar];
  try {
    const res = await fetch(`${BASE}?instId=${instId}&bar=${bar}&limit=300`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.code !== "0") throw new Error(`OKX ${json.code}: ${json.msg}`);

    // csak lezárt gyertyák, időrendben (az OKX a legújabbat adja elsőnek)
    const closed = json.data
      .filter((c) => c[8] === "1")
      .map((c) => ({ t: +c[0], o: +c[1], h: +c[2], l: +c[3], c: +c[4], v: +c[5] }))
      .reverse();

    let gaps = 0;
    let invalid = 0;
    closed.forEach((k, i) => {
      if (i && k.t - closed[i - 1].t !== step) gaps++;
      const ok = [k.o, k.h, k.l, k.c, k.v].every(Number.isFinite) &&
        k.l > 0 && k.h >= Math.max(k.o, k.c) && k.l <= Math.min(k.o, k.c);
      if (!ok) invalid++;
    });

    const last = closed.at(-1);
    const stale = !last || Date.now() - (last.t + step) > step + 60000;

    return {
      instId,
      bar,
      ok: closed.length >= 200 && !gaps && !invalid && !stale,
      count: closed.length,
      gaps,
      invalid,
      stale,
      lastCloseTime: last ? new Date(last.t + step).toISOString() : null,
      lastClose: last?.c ?? null,
    };
  } catch (e) {
    return { instId, bar, ok: false, error: String(e.message || e) };
  }
}

export default async () => {
  const results = [];
  for (const s of SYMBOLS) {
    results.push(...(await Promise.all(Object.keys(BARS).map((b) => check(s, b)))));
  }
  return Response.json({
    allOk: results.every((r) => r.ok),
    checkedAt: new Date().toISOString(),
    results,
  });
};

export const config = { path: "/api/okx-test" };
