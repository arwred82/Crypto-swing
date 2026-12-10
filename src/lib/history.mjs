// Hosszú 1H előzmény letöltése az OKX history-candles végpontról (lapozva).
// Csak 1H-t töltünk le; a 4H és napi gyertyát ebből rakjuk össze (backtest.mjs).

const BASE = "https://eea.okx.com";
const HOUR = 3600000;

export async function fetchHistory1h({
  instId,
  fromTs,
  toTs = Date.now(),
  fetchFn = fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  pauseMs = 150,
  maxRetries = 5,
  onPage = () => {},
  deadline = Infinity,
}) {
  const byTs = new Map();
  let after = toTs; // az OKX "after": ennél RÉGEBBI gyertyákat ad
  let guard = 0;
  let truncated = false;
  while (guard++ < 5000) {
    if (Date.now() > deadline) { truncated = true; break; }
    const url = `${BASE}/api/v5/market/history-candles?instId=${instId}&bar=1H&limit=100&after=${after}`;
    let rows = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetchFn(url);
        if (res.ok) {
          const j = await res.json();
          if (j.code === "0" && Array.isArray(j.data)) {
            rows = j.data;
            break;
          }
        }
      } catch {
        /* újrapróbáljuk */
      }
      await sleep(400 * 2 ** attempt);
    }
    if (rows === null) throw new Error(`${instId}: az OKX előzmény lekérése többszöri próbára sem sikerült`);
    if (!rows.length) break;
    let oldest = Infinity;
    for (const r of rows) {
      const t = +r[0];
      if (t < oldest) oldest = t;
      if (r[8] === "1" && t >= fromTs) {
        byTs.set(t, { t, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] });
      }
    }
    onPage({ instId, oldest, count: byTs.size });
    if (oldest <= fromTs || oldest >= after) break;
    after = oldest;
    await sleep(pauseMs);
  }
  const out = [...byTs.values()].sort((a, b) => a.t - b.t);
  out.truncated = truncated;
  return out;
}

export { HOUR };
