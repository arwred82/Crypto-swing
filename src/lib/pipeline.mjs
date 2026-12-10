// Egy eszköz teljes feldolgozása: adat-ellenőrzés -> elemzés -> kockázat -> méretezés.
// Szabály: hiányos, hibás vagy elavult adatból (vagy hiányzó árfolyamból) nincs belépési jelzés.

import { ACCOUNT, DEFAULT_PROFILE, GROUPS } from "./config.mjs";
import { normalizeOkx } from "./data.mjs";
import { analyze } from "./engine.mjs";
import { checkPortfolio, sizePosition } from "./risk.mjs";

export function runAsset({
  asset,
  profile = DEFAULT_PROFILE,
  rows, // { "1Dutc": [...], "4H": [...], "1H": [...] } nyers OKX sorok
  now = Date.now(),
  fxHuf, // USD/HUF
  open = [], // nyitott pozíciók: [{ asset, riskHuf, valueHuf }]
  account = ACCOUNT,
  groups = GROUPS,
}) {
  const p = { ...DEFAULT_PROFILE, ...profile };

  const d1 = normalizeOkx(rows["1Dutc"], "1Dutc", now);
  const h4 = normalizeOkx(rows["4H"], "4H", now);
  const h1 = normalizeOkx(rows["1H"], "1H", now);
  const bad = [["napi", d1], ["4H", h4], ["1H", h1]].filter(([, x]) => !x.ok);
  if (bad.length) {
    return { asset, status: "data_error", reasons: bad.map(([name, x]) => `${name}: ${x.problem}`) };
  }

  const sig = analyze({ asset, profile: p, candles1d: d1.candles, candles4h: h4.candles, candles1h: h1.candles });
  if (sig.status !== "signal") return sig;

  if (!(fxHuf > 0)) {
    return { asset, status: "data_error", reasons: ["az USD/HUF árfolyam hiányzik, ezért a pozícióméret nem számolható"] };
  }

  const riskHuf = account.capitalHuf * Math.min(p.maxRiskPct, account.riskPct);
  const gate = checkPortfolio({
    open,
    candidate: { asset, riskHuf },
    maxTotalRiskHuf: account.capitalHuf * account.maxTotalRiskPct,
    groups,
    maxPerGroup: account.maxPerGroup,
  });
  if (!gate.allowed) {
    return { ...sig, status: "blocked", reasons: [...sig.reasons, `kockázati korlát: ${gate.reason}`] };
  }

  const used = open.reduce((s, x) => s + (x.valueHuf || 0), 0);
  const size = sizePosition({
    entry: sig.entry,
    stop: sig.stop,
    riskHuf,
    fxHuf,
    freeCapitalHuf: account.capitalHuf - used,
  });
  if (!size.ok) return { asset, status: "data_error", reasons: [`pozícióméret: ${size.reason}`] };

  return {
    ...sig,
    sizing: {
      riskHuf: Math.round(riskHuf),
      lossAtStopHuf: Math.round(size.lossAtStopHuf),
      qty: Number(size.qty.toPrecision(6)),
      positionValueHuf: Math.round(size.positionValueHuf),
      cappedByCapital: size.cappedByCapital,
      fxHuf,
      totalOpenRiskAfterHuf: Math.round(gate.totalAfter),
    },
  };
}
