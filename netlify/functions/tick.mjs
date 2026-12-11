// Óránkénti időzített futás: elemzés + papírkereskedés frissítése. Csak éles (production) telepítésen fut.
import { getStore } from "@netlify/blobs";
import { fetchLive } from "../../src/lib/live.mjs";
import { runTick } from "../../src/lib/tick.mjs";

export default async () => {
  const live = await fetchLive();
  await runTick({ store: getStore("paper"), live });
};

export const config = { schedule: "7 * * * *" };
