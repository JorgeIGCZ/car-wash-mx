import test from "node:test";
import assert from "node:assert/strict";
import { authorizeReporting } from "../src/lib/reporting/access";
import { financeDateRange, financeInputSchema } from "../src/lib/reporting/finance";
import { handleReportingMcp } from "../src/lib/reporting/mcp";

const key = "fixture-reporting-key-only-for-tests-2026";
const request = (headers: Record<string, string> = {}) => new Request("https://example.test/api/mcp", { headers });

test("dedicated bearer access fails closed; cookies and query keys cannot authorize it", async () => {
  const previous = process.env.REPORTING_API_KEY;
  try {
    delete process.env.REPORTING_API_KEY;
    assert.equal(authorizeReporting(request())?.status, 503);
    process.env.REPORTING_API_KEY = "short";
    assert.equal(authorizeReporting(request({ authorization: "Bearer short" }))?.status, 503);
    process.env.REPORTING_API_KEY = key;
    assert.equal(authorizeReporting(request())?.status, 401);
    assert.equal(authorizeReporting(request({ cookie: "turbo_wash_session=admin" }))?.status, 401);
    assert.equal(authorizeReporting(new Request(`https://example.test/api/mcp?key=${key}`))?.status, 401);
    assert.equal(authorizeReporting(request({ authorization: "Bearer incorrect" }))?.status, 401);
    assert.equal(authorizeReporting(request({ authorization: `Bearer ${key}`, origin: "https://other.test" }))?.status, 403);
    assert.equal(authorizeReporting(request({ authorization: `Bearer ${key}` })), null);
    assert.equal(authorizeReporting(request({ authorization: `bearer ${key}`, origin: "https://example.test" })), null);
    const denied = authorizeReporting(request())!;
    assert.match(denied.headers.get("cache-control")!, /no-store/);
    assert.equal((await denied.text()).includes(key), false);
  } finally {
    if (previous === undefined) delete process.env.REPORTING_API_KEY;
    else process.env.REPORTING_API_KEY = previous;
  }
});

test("finance inputs reject impossible, reversed, unbounded dates and arbitrary query fields", () => {
  const valid = { from: "2026-12-01", to: "2026-12-17" };
  assert.equal(financeInputSchema.parse(valid).report, "summary");
  for (const invalid of [
    { ...valid, from: "2026-02-30" }, { ...valid, from: "2026-02-29" },
    { ...valid, from: "2026-12-18" }, { ...valid, to: "2028-01-01" },
    { ...valid, from: "2026-1-01" }, { ...valid, from: "1800-01-01" },
    { ...valid, limit: 101 }, { ...valid, offset: -1 },
    { ...valid, report: "sql" }, { ...valid, sql: "SELECT * FROM User" },
    { ...valid, report: "summary", search: "publicidad" },
    { ...valid, report: "income", createdById: 1 },
    { ...valid, report: "expense_details", userId: 1 },
    { ...valid, report: "commission_details", search: "texto" },
    { ...valid, report: "wash_details", partnerId: 1 },
    { ...valid, report: "expense_details", createdById: 0 },
    { ...valid, report: "expense_details", takenFromCash: "false" },
  ]) assert.equal(financeInputSchema.safeParse(invalid).success, false, JSON.stringify(invalid));
  assert.equal(financeInputSchema.safeParse({ from: "2024-01-01", to: "2024-12-31" }).success, true);
  assert.equal(financeInputSchema.safeParse({ from: "2024-01-01", to: "2025-01-01" }).success, false);
  assert.equal(financeInputSchema.safeParse({ ...valid, report: "expense_details", search: "publicidad", takenFromCash: false }).success, true);
});

test("Mexico City inclusive boundaries work independently of server TZ and across former DST", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "UTC";
    const range = financeDateRange("2026-12-01", "2026-12-17");
    assert.equal(range.gte.toISOString(), "2026-12-01T06:00:00.000Z");
    assert.equal(range.lt.toISOString(), "2026-12-18T06:00:00.000Z");
    const leap = financeDateRange("2024-02-29", "2024-02-29");
    assert.equal(leap.lt.toISOString(), "2024-03-01T06:00:00.000Z");
    const summer = financeDateRange("2022-07-01", "2022-07-01");
    assert.equal(summer.gte.toISOString(), "2022-07-01T05:00:00.000Z");
    const dst = financeDateRange("2022-10-30", "2022-10-30");
    assert.equal(dst.lt.valueOf() - dst.gte.valueOf(), 25 * 3600000);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("MCP initializes and discovers only read tools without querying the database", async () => {
  const previous = process.env.REPORTING_API_KEY;
  process.env.REPORTING_API_KEY = key;
  const call = async (body: unknown, method = "POST") => handleReportingMcp(new Request("https://example.test/api/mcp", {
    method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  }));
  try {
    const init = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "reporting-test", version: "1" } } });
    assert.equal(init.status, 200);
    assert.equal((await init.json()).result.serverInfo.name, "turbo-wash-finanzas");
    const listed = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const { result } = await listed.json();
    assert.equal(result.tools.length, 2);
    assert(result.tools[0].inputSchema.properties.report.enum.includes("expense_details"));
    assert(result.tools[0].inputSchema.properties.report.enum.includes("commission_details"));
    for (const tool of result.tools) {
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.annotations.destructiveHint, false);
    }
    const notification = await call({ jsonrpc: "2.0", method: "notifications/initialized" });
    assert.equal(notification.status, 202);
    assert.equal((await call(null, "DELETE")).status, 405);
    assert.equal((await call(null, "GET")).status, 405);
    const invalid = await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "consultar_finanzas", arguments: { from: "2026-12-17", to: "2026-01-01" } } });
    assert.equal((await invalid.json()).result.isError, true);
    const unknown = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "eliminar_egreso", arguments: {} } });
    assert.equal((await unknown.json()).result.isError, true);
    assert.match(listed.headers.get("cache-control")!, /no-store/);
  } finally {
    if (previous === undefined) delete process.env.REPORTING_API_KEY;
    else process.env.REPORTING_API_KEY = previous;
  }
});
