// Egy "tick": élő adat -> elemzés -> papírkereskedés frissítése -> mentés.
import { runAsset } from "./pipeline.mjs";
import { normalizeOkx } from "./data.mjs";
import { emptyState, updatePaper } from "./paper.mjs";

export async function runTick({ store, live, now = Date.now() }) {
  const { fx, source, assets, fetched } = live;
  const prev = (await store.get("state", { type: "json" }).catch(() => null)) || emptyState();
  const base = { ...emptyState(), ...prev };

  const results = assets.map(([asset, profile], i) =>
    // a jelzéskereséskor nincs nyitott pozíció-szűrés: a kockázati korlátot a belépéskor alkalmazza a papírkereskedés
    runAsset({ asset, profile, rows: fetched[i], now, fxHuf: fx, open: [] }),
  );

  const candles1h = {};
  const problems = [];
  assets.forEach(([asset], i) => {
    const n = normalizeOkx(fetched[i]["1H"], "1H", now);
    if (n.ok) candles1h[asset] = n.candles;
    else problems.push(`${asset}: ${n.problem}`);
  });

  const next = updatePaper(base, { results, candles1h, fxHuf: fx, now });
  next.note = problems.length ? "adatprobléma: " + problems.join("; ") : null;
  next.fx = { usdHuf: fx, source };
  next.last = results.map((r) => ({ asset: r.asset, status: r.status, score: r.score ?? null }));
  await store.setJSON("state", next);
  return next;
}
