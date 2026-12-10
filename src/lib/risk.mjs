// Pozícióméretezés és kockázatkezelés.

// Pozícióméret = vállalt veszteség / (belépő és stop különbsége).
// Az árak USDT-ben vannak, a kockázat forintban, ezért kell az USD/HUF árfolyam
// (az USDT-t 1 USD-nek vesszük).
// Tőkeáttétel nincs: a pozíció értéke nem haladhatja meg a szabad tőkét.
export function sizePosition({ entry, stop, riskHuf, fxHuf, freeCapitalHuf }) {
  if (![entry, stop, riskHuf, fxHuf, freeCapitalHuf].every((v) => Number.isFinite(v) && v > 0)) {
    return { ok: false, reason: "hiányzó vagy érvénytelen bemenet" };
  }
  const distance = Math.abs(entry - stop);
  if (distance === 0) return { ok: false, reason: "a stop megegyezik a belépővel" };

  let qty = riskHuf / (distance * fxHuf);
  let cappedByCapital = false;
  const maxQty = freeCapitalHuf / (entry * fxHuf);
  if (qty > maxQty) {
    qty = maxQty;
    cappedByCapital = true;
  }
  return {
    ok: true,
    qty,
    positionValueHuf: qty * entry * fxHuf,
    lossAtStopHuf: qty * distance * fxHuf, // pontosan ennyit veszítünk, ha a stop teljesül
    cappedByCapital, // ha igaz, a tényleges kockázat kisebb a tervezettnél
  };
}

// Az új jelzés belefér-e a nyitott kockázati keretbe?
//   open:      [{ asset, riskHuf }]  a már nyitott pozíciók
//   candidate: { asset, riskHuf }
export function checkPortfolio({ open = [], candidate, maxTotalRiskHuf, groups, maxPerGroup }) {
  if (open.some((p) => p.asset === candidate.asset)) {
    return { allowed: false, reason: `${candidate.asset}: már van nyitott pozíció` };
  }
  const totalAfter = open.reduce((s, p) => s + p.riskHuf, 0) + candidate.riskHuf;
  if (totalAfter > maxTotalRiskHuf + 1e-9) {
    return { allowed: false, reason: `összes nyitott kockázat ${Math.round(totalAfter)} Ft lenne, a limit ${maxTotalRiskHuf} Ft`, totalAfter };
  }
  for (const [name, members] of Object.entries(groups)) {
    if (!members.includes(candidate.asset)) continue;
    const inGroup = open.filter((p) => members.includes(p.asset)).length;
    if (inGroup >= maxPerGroup) {
      return { allowed: false, reason: `${name} csoportban már ${inGroup} nyitott pozíció van (korrelált eszközök)`, totalAfter };
    }
  }
  return { allowed: true, totalAfter };
}
