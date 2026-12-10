import test from "node:test";
import assert from "node:assert/strict";
import handler from "../netlify/functions/analyze.mjs";
import { alignTo, bullScenario, toOkxRows } from "./helpers.mjs";

const H4 = 4 * 3600000;
const D1 = 86400000;
const H1 = 3600000;

function mockFetch(okxOk = true) {
  const scn = bullScenario();
  const now = Date.now();
  const data = {
    "1Dutc": toOkxRows(alignTo(scn.c1d, D1, now)),
    "4H": toOkxRows(alignTo(scn.c4, H4, now)),
    "1H": toOkxRows(alignTo(scn.c1, H1, now)),
  };
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (!u.hostname.includes("okx.com")) throw new Error("hálózat letiltva a tesztben");
    if (!okxOk) return new Response("hiba", { status: 503 });
    return Response.json({ code: "0", msg: "", data: data[u.searchParams.get("bar")] });
  };
}

test("függvény: három eszközre fut, az árfolyam kézi paraméterből jön", async () => {
  mockFetch();
  const res = await handler(new Request("https://x.test/api/analyze?fx=360"));
  const j = await res.json();
  assert.equal(j.fx.usdHuf, 360);
  assert.deepEqual(j.results.map((r) => r.asset), ["BTC", "ETH", "SOL"]);
  assert.ok(j.results.every((r) => r.status === "signal"));
  assert.ok(j.results.every((r) => r.sizing.riskHuf === 10000));
});

test("függvény: ha az OKX nem válaszol, adathiba van és nincs jelzés", async () => {
  mockFetch(false);
  const res = await handler(new Request("https://x.test/api/analyze?fx=360"));
  const j = await res.json();
  assert.ok(j.results.every((r) => r.status === "data_error"));
});

test("függvény: árfolyam nélkül nincs jelzés", async () => {
  mockFetch();
  delete process.env.FX_USDHUF;
  const res = await handler(new Request("https://x.test/api/analyze"));
  const j = await res.json();
  assert.equal(j.fx.usdHuf, null);
  assert.ok(j.results.every((r) => r.status === "data_error"));
});
