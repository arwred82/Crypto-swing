// Háttérfüggvény (max. 15 perc): letölti az OKX 1H előzményt, majd lefuttatja a visszatesztet.
// Állapot és eredmény a Netlify Blobs-ban; a felület a /api/backtest-status végpontot kérdezi.
import { getStore } from "@netlify/blobs";
import { PROFILES } from "../../src/lib/config.mjs";
import { fetchHistory1h } from "../../src/lib/history.mjs";
import { prepare, runBacktest, summarize, VARIANTS } from "../../src/lib/backtest.mjs";

const DAY = 86400000;
const ASSETS = ["BTC", "ETH", "SOL"];

export default async (req) => {
  const store = getStore("backtest");
  const url = new URL(req.url);
  const months = Math.min(36, Math.max(6, Number(url.searchParams.get("months")) || 36));
  const now = Date.now();

  const prev = await store.get("status", { type: "json" }).catch(() => null);
  if (prev && prev.state === "running" && now - prev.updatedAt < 3 * 60000) return; // már fut

  const startedAt = now;
  const status = { state: "running", phase: "indul", months, startedAt, updatedAt: now };
  const save = async (patch = {}) => {
    Object.assign(status, patch, { updatedAt: Date.now() });
    await store.setJSON("status", status);
  };
  await save();
  const deadline = startedAt + 13 * 60000;

  try {
    const evalFromTs = Math.floor((now - months * 30.44 * DAY) / DAY) * DAY;
    const fromTs = evalFromTs - 260 * DAY; // előzmény az indikátorok bemelegítéséhez
    const progress = {};
    let lastSave = 0;
    const raw = await Promise.all(
      ASSETS.map((a) =>
        fetchHistory1h({
          instId: PROFILES[a].symbol, fromTs, toTs: now, pauseMs: 350, deadline: startedAt + 9 * 60000,
          onPage: ({ oldest }) => {
            progress[a] = Math.min(100, Math.round(((now - oldest) / (now - fromTs)) * 100));
            if (Date.now() - lastSave > 10000) {
              lastSave = Date.now();
              save({ phase: `letöltés: ${ASSETS.map((x) => `${x} ${progress[x] ?? 0}%`).join(", ")}` }).catch(() => {});
            }
          },
        }),
      ),
    );
    const data = {};
    const notes = [];
    ASSETS.forEach((a, i) => {
      if (raw[i].length < 2000) throw new Error(`${a}: túl kevés előzmény (${raw[i].length} gyertya)`);
      if (raw[i].truncated) notes.push(`${a}: az előzmény időkorlát miatt csonka`);
      data[a] = prepare(raw[i]);
    });
    const firstEval = Math.max(evalFromTs, ...ASSETS.map((a) => data[a].h1[0].t + 260 * DAY));

    const result = {
      generatedAt: Date.now(), months, evalFromTs: firstEval, evalToTs: Math.max(...ASSETS.map((a) => data[a].h1.at(-1).t)),
      candles: Object.fromEntries(ASSETS.map((a) => [a, data[a].h1.length])), notes, variants: [],
      assumptions: [
        "belépés a jelzést követő 1H gyertya nyitásán, 0,05% csúszással",
        "díj: 0,1% oldalanként",
        "TP1-nél a pozíció fele záródik, a stop break-even-re kerül",
        "ha egy gyertyában stop és cél is elérhető, a stop számít (óvatos)",
        "időkorlát: 14 nap",
        "kockázat: 1%/pozíció, összesen max. 3%, kriptóból max. 2 egyszerre",
        "USD/HUF fix 340",
        "short nincs; csökkenő piacon a rendszer nem lép be",
        "költség-oszlop: ugyanaz a szimuláció díj és csúszás nélkül, a különbség a költség",
      ],
    };
    for (const v of VARIANTS) {
      await save({ phase: `szimuláció: ${v.label}` });
      const r = runBacktest({ data, overrides: v.overrides, evalFromTs: firstEval, deadline });
      // ugyanez díj és csúszás nélkül: a különbség a költség
      const g = runBacktest({ data, overrides: v.overrides, evalFromTs: firstEval, deadline, cost: { fee: 0, slip: 0, maxHoldBars: 336 } });
      const sum = summarize(r.trades, data, firstEval);
      const gross = summarize(g.trades, data, firstEval).overall;
      sum.gross = { trades: gross.trades || 0, totalR: gross.totalR ?? 0, pnlHuf: gross.pnlHuf ?? 0 };
      sum.feesHuf = Math.round(r.trades.reduce((x, t) => x + (t.feeHuf || 0), 0));
      result.variants.push({ key: v.key, label: v.label, overrides: v.overrides, partial: r.partial || g.partial, ...sum });
      await store.setJSON("result", result);
    }
    await save({ state: "done", phase: "kész", finishedAt: Date.now() });
  } catch (e) {
    await save({ state: "error", error: String(e && e.message ? e.message : e) });
  }
};
