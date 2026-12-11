// /api/analyze : lekéri az OKX gyertyákat, lefuttatja az elemzést BTC, ETH, SOL-ra.
// Csak megmutatja a jelzéseket (nem ment, nem értesít). USD/HUF: ?fx=360, majd FX_USDHUF, majd ingyenes API.
import { runAsset } from "../../src/lib/pipeline.mjs";
import { fetchLive } from "../../src/lib/live.mjs";

export default async (req) => {
  const url = new URL(req.url);
  const now = Date.now();
  const { fx, source, assets, fetched } = await fetchLive(url.searchParams.get("fx"));
  const results = assets.map(([asset, profile], i) => runAsset({ asset, profile, rows: fetched[i], now, fxHuf: fx }));
  return Response.json({ generatedAt: new Date(now).toISOString(), fx: { usdHuf: fx, source }, results });
};

export const config = { path: "/api/analyze" };
