import { getStore } from "@netlify/blobs";

export default async () => {
  const store = getStore("backtest");
  const [status, result] = await Promise.all([
    store.get("status", { type: "json" }).catch(() => null),
    store.get("result", { type: "json" }).catch(() => null),
  ]);
  // elakadt futás (nincs frissítés 4 perce): hibaként jelezzük
  if (status && status.state === "running" && Date.now() - status.updatedAt > 4 * 60000) {
    status.state = "error";
    status.error = "a futás elakadt vagy megszakadt";
  }
  return new Response(JSON.stringify({ status, result }), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
};
export const config = { path: "/api/backtest-status" };
