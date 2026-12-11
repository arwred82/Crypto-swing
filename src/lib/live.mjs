// Élő adatok lekérése (OKX gyertyák + USD/HUF) az elemzéshez és a papírkereskedéshez.
import { PROFILES } from "./config.mjs";

const OKX = "https://eea.okx.com/api/v5/market/candles";
export const BARS = ["1Dutc", "4H", "1H"];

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

// Sorrend: kézi érték, környezeti változó, ingyenes árfolyam-API.
export async function usdHuf(manual) {
  if (Number(manual) > 0) return { fx: Number(manual), source: "kézi (?fx=)" };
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

export async function fetchLive(manualFx) {
  const assets = Object.entries(PROFILES);
  const [{ fx, source }, ...fetched] = await Promise.all([
    usdHuf(manualFx),
    ...assets.map(async ([, profile]) => {
      const entries = await Promise.all(BARS.map(async (b) => [b, await candles(profile.symbol, b)]));
      return Object.fromEntries(entries);
    }),
  ]);
  return { fx, source, assets, fetched };
}
