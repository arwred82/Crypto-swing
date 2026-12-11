// /api/paper : a papírkereskedés állapota. POST /api/paper?run=1 : azonnali frissítés.
import { getStore } from "@netlify/blobs";
import { fetchLive } from "../../src/lib/live.mjs";
import { runTick } from "../../src/lib/tick.mjs";
import { emptyState, paperSummary } from "../../src/lib/paper.mjs";

export default async (req) => {
  const store = getStore("paper");
  const url = new URL(req.url);
  let state;
  if (req.method === "POST" && url.searchParams.get("run")) {
    state = await runTick({ store, live: await fetchLive() });
  } else {
    state = { ...emptyState(), ...((await store.get("state", { type: "json" }).catch(() => null)) || {}) };
  }
  const { seen, lastSigT, ...pub } = state;
  return new Response(JSON.stringify({ ...pub, summary: paperSummary(state) }), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
};

export const config = { path: "/api/paper" };
