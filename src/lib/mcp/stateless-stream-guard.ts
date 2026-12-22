/**
 * Endpoint MCP ini stateless: server tidak pernah mengirim pesan lewat
 * stream GET. Stream kosong itu membuat Cloudflare Workers membatalkan
 * request ("code had hung") dan klien terus mencoba ulang. Spesifikasi MCP
 * mengizinkan 405 untuk GET bila server tidak menyediakan stream.
 */

type McpRouteCtx = { request: Request };
type McpRouteHandler = (ctx: McpRouteCtx) => Promise<Response>;

const ALLOWED_METHODS = "POST, DELETE, OPTIONS";

export function isIdleStreamRequest(request: Request): boolean {
  if (request.method !== "GET") return false;
  if (new URL(request.url).pathname !== "/mcp") return false;
  // Tanpa token, biarkan handler asli membalas 401 agar klien tetap bisa
  // menemukan alur login.
  return Boolean(request.headers.get("authorization"));
}

export function streamNotOfferedResponse(): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32000, message: "Method not allowed: this server does not offer a GET stream." },
    }),
    {
      status: 405,
      headers: {
        "Content-Type": "application/json",
        Allow: ALLOWED_METHODS,
        "Access-Control-Allow-Origin": "*",
      },
    },
  );
}

export function withoutIdleStream(handler: McpRouteHandler): McpRouteHandler {
  return async (ctx) => {
    if (isIdleStreamRequest(ctx.request)) return streamNotOfferedResponse();
    return handler(ctx);
  };
}
