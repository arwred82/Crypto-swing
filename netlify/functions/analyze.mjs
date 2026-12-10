// /api/analyze : lekéri az OKX gyertyákat, lefuttatja az elemzést BTC, ETH, SOL-ra.
// Még NEM ment adatbázisba és NEM küld értesítést (4. és 6. szakasz). Csak megmutatja a jelzéseket.
//
// USD/HUF árfolyam sorrendje: ?fx=360 paraméter, majd FX_USDHUF környezeti változó,
// végül egy ingyenes árfolyam-API. Ha egyik sincs, nincs belépési jelzés (nincs pozícióméret).

import { PROFILES } from "../../src/lib/config.mjs";
import { runAsset } from "../../src/lib/pipeline.mjs";

const OKX = "https://eea.okx.com/api/v5/market/candles";
const BARS = ["1Dutc", "4H", "1H"];

async function candles(instId, bar) {
  try {
    const res = await fetch(`${OKX}?instId=${instId}&bar=${bar}&limit=300`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const json = await res.json();
    return json.code === "0" ? json.data : null;
  } catch {
    return null;
  }
}

async function usdHuf(url) {
  const q = Number(url.searchParams.get("fx"));
  if (q > 0) return { fx: q, source: "kézi (?fx=)" };
  const env = Number(process.env.FX_USDHUF);
  if (env > 0) return { fx: env, source: "környezeti változó" };
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(5000) });
    const j = await res.json();
    if (j?.rates?.HUF > 0) return { fx: j.rates.HUF, source: "open.er-api.com" };
  } catch {
    /* tovább */
  }
  return { fx: null, source: "nincs" };
}

export default async (req) => {
  const url = new URL(req.url);
  const now = Date.now();
  const assets = Object.entries(PROFILES);

  // Az árfolyam és mind a 9 gyertyalekérés egyszerre fut (a függvénynek rövid az időkerete).
  const [{ fx, source }, ...fetched] = await Promise.all([
    usdHuf(url),
    ...assets.map(async ([, profile]) => {
      const entries = await Promise.all(BARS.map(async (b) => [b, await candles(profile.symbol, b)]));
      return Object.fromEntries(entries);
    }),
  ]);

  const results = assets.map(([asset, profile], i) => runAsset({ asset, profile, rows: fetched[i], now, fxHuf: fx }));

  return Response.json({
    generatedAt: new Date(now).toISOString(),
    fx: { usdHuf: fx, source },
    results,
  });
};

export const config = { path: "/api/analyze" };
