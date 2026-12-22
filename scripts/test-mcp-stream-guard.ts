/**
 * GET /mcp dengan token tidak boleh membuka stream kosong: di Cloudflare
 * Workers stream itu dibatalkan sebagai request yang menggantung.
 */
import assert from "node:assert/strict";

import { isIdleStreamRequest, withoutIdleStream } from "../src/lib/mcp/stateless-stream-guard";

let delegated = 0;
const handler = withoutIdleStream(async () => {
  delegated += 1;
  return new Response("delegated", { status: 200 });
});
const url = "https://example.test/mcp";

const stream = await handler({
  request: new Request(url, { method: "GET", headers: { authorization: "Bearer token" } }),
});
assert.equal(stream.status, 405);
assert.equal(stream.headers.get("allow"), "POST, DELETE, OPTIONS");
assert.equal(delegated, 0);

// Hanya endpoint MCP yang dicegat; request berauth ke halaman/API lain tetap delegasi.
assert.equal(
  isIdleStreamRequest(
    new Request("https://example.test/mcp?check=1", {
      method: "GET",
      headers: { authorization: "Bearer token" },
    }),
  ),
  true,
);
assert.equal(
  isIdleStreamRequest(
    new Request("https://example.test/api/health", {
      method: "GET",
      headers: { authorization: "Bearer token" },
    }),
  ),
  false,
);

// Tanpa token: handler asli tetap membalas (401 + petunjuk login).
await handler({ request: new Request(url, { method: "GET" }) });
assert.equal(delegated, 1);

// POST dan DELETE tetap diteruskan apa adanya.
for (const method of ["POST", "DELETE", "OPTIONS"]) {
  const res = await handler({
    request: new Request(url, { method, headers: { authorization: "Bearer token" } }),
  });
  assert.equal(res.status, 200, method);
}
assert.equal(delegated, 4);

console.log("test-mcp-stream-guard: OK");
