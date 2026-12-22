import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { runWithCfContext } from "./lib/cf-context";
import { isIdleStreamRequest, streamNotOfferedResponse } from "./lib/mcp/stateless-stream-guard";
import { resolveSeoRedirect } from "./public/lib/seo-redirects.server";
import {
  cdnHeaderNames,
  headerRecordForMode,
  publicCacheMode,
  type PublicCacheMode,
} from "./public/lib/public-cache";

type ExecutionContextLike = { waitUntil?: (promise: Promise<unknown>) => void };

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

// Simpan hanya modul yang SUDAH selesai dimuat, bukan Promise-nya. Di
// Cloudflare Workers, Promise milik request pertama tidak boleh ditunggu
// oleh pengunjung berikutnya: bila request pertama berakhir lebih dulu,
// pengunjung lain menggantung sampai runtime membatalkan request-nya.
let serverEntry: ServerEntry | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (serverEntry) return serverEntry;
  // Lokal untuk request ini. Runtime tetap memuat modul hanya satu kali.
  const loaded = await import("@tanstack/react-start/server-entry");
  const resolved = (loaded as { default?: ServerEntry }).default ?? (loaded as unknown as ServerEntry);
  serverEntry = resolved;
  return resolved;
}

function brandedErrorResponse(): Response {
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isCatastrophicSsrErrorBody(body: string, responseStatus: number): boolean {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return false;
  }

  if (!payload || Array.isArray(payload) || typeof payload !== "object") {
    return false;
  }

  const fields = payload as Record<string, unknown>;
  const expectedKeys = new Set(["message", "status", "unhandled"]);
  if (!Object.keys(fields).every((key) => expectedKeys.has(key))) {
    return false;
  }

  return (
    fields.unhandled === true &&
    fields.message === "HTTPError" &&
    (fields.status === undefined || fields.status === responseStatus)
  );
}

// Klien (browser) yang membatalkan request di tengah SSR — misal user refresh
// atau pindah halaman — memunculkan "Error: aborted"/ECONNRESET. Ini bukan bug
// aplikasi, jadi jangan dilaporkan sebagai runtime error.
function isClientAbortError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const fields = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (fields.code === "ECONNRESET" || fields.code === "ECONNABORTED") return true;
    if (typeof fields.message === "string" && /\baborted\b/i.test(fields.message)) return true;
    current = fields.cause;
  }
  return false;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isCatastrophicSsrErrorBody(body, response.status)) {
    return response;
  }

  const captured = consumeLastCapturedError();
  if (isClientAbortError(captured)) {
    // Koneksi sudah tertutup; balas tanpa mencatat error.
    return new Response(null, { status: 499 });
  }
  console.error(captured ?? new Error(`h3 swallowed SSR error: ${body}`));
  return brandedErrorResponse();
}

function responseSetCookie(response: Response): string | null {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") {
    const values = headers.getSetCookie();
    if (values.length > 0) return values.join("\n");
  }
  return response.headers.get("set-cookie");
}

function withPublicCacheHeaders(response: Response, mode: PublicCacheMode): Response {
  const record = headerRecordForMode(mode);
  if (!record) return response;
  const headers = new Headers(response.headers);
  let changed = false;
  if (mode === "private") {
    for (const name of cdnHeaderNames()) {
      if (headers.has(name)) {
        headers.delete(name);
        changed = true;
      }
    }
  }
  for (const [name, value] of Object.entries(record)) {
    if (headers.get(name) !== value) {
      headers.set(name, value);
      changed = true;
    }
  }
  if (!changed) return response;
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function withPublicHtmlCache(request: Request, response: Response): Response {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return response;
  }
  const mode = publicCacheMode({
    method: request.method,
    pathname: url.pathname,
    search: url.search,
    status: response.status,
    contentType: response.headers.get("content-type"),
    setCookie: responseSetCookie(response),
    cookie: request.headers.get("cookie"),
    authorization: request.headers.get("authorization"),
  });
  return withPublicCacheHeaders(response, mode);
}

function seoRedirectResponse(location: string, reason: string): Response {
  return new Response(null, {
    status: 301,
    headers: {
      Location: location,
      "Cache-Control": "public, max-age=86400",
      "X-Redirect-Reason": reason,
    },
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    // Tolak stream GET sebelum masuk ke route generator. Dengan demikian route
    // tetap dikelola SDK dan build bersih tidak menolak file yang ditulis manual.
    if (isIdleStreamRequest(request)) return streamNotOfferedResponse();

    // Host canonicalization (www / http → https://pomahguesthouse.com),
    // trailing-slash 301s, and legacy indexed paths. /api is skipped so
    // webhooks are never redirected. localhost and *.lovable.app are skipped
    // for host changes; a trailing slash on those hosts still drops to the
    // non-slash path. http://www is one hop when this worker sees the request.
    // A platform edge that upgrades http to https://www first is outside this file.
    try {
      const seoRedirect = await resolveSeoRedirect(request);
      if (seoRedirect) return seoRedirectResponse(seoRedirect.location, seoRedirect.reason);
    } catch (error) {
      console.error("[seo-redirect] failed:", error);
    }

    try {
      const handler = await getServerEntry();
      const waitUntil = (ctx as ExecutionContextLike | undefined)?.waitUntil?.bind(ctx);
      const response = await runWithCfContext({ waitUntil }, () =>
        handler.fetch(request, env, ctx),
      );
      return withPublicHtmlCache(request, await normalizeCatastrophicSsrResponse(response));
    } catch (error) {
      if (isClientAbortError(error)) {
        return new Response(null, { status: 499 });
      }
      console.error(error);
      return brandedErrorResponse();
    }

  },

  // ── Cloudflare Cron Trigger (lihat triggers.crons di wrangler.jsonc) ──────
  // Penggerak antrian WA yang tinggal serumah dengan Worker: tiap menit
  // men-dispatch POST internal ke route drain yang sama dengan pg_cron,
  // sehingga recovery + zombie-alarm + drain berjalan lewat SATU jalur kode.
  // Berbeda dari pg_net (fire-and-forget, putus ~5s), di sini `waitUntil`
  // tersedia sehingga pemrosesan AI tidak terpotong saat respons dikirim.
  // CATATAN 7 Des 2026: di hosting Lovable trigger ini TIDAK berjalan
  // (ringkasan 17/17 thread tertunggak). Drain digerakkan pg_cron
  // `drain-wa-queue`, ringkasan oleh pg_cron `wa-summary-refresh`.
  async scheduled(_controller: unknown, env: unknown, ctx: unknown) {
    try {
      const handler = await getServerEntry();
      const waitUntil = (ctx as ExecutionContextLike | undefined)?.waitUntil?.bind(ctx);
      const envOrigin = (env as Record<string, unknown> | undefined)?.["PUBLIC_ORIGIN"];
      const origin =
        typeof envOrigin === "string" && envOrigin ? envOrigin : "https://pomahguesthouse.com";
      const request = new Request(`${origin}/api/cron/process-wa-queue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      try {
        await runWithCfContext({ waitUntil }, () => handler.fetch(request, env, ctx));
      } catch (error) {
        console.error("[scheduled] WA queue drain failed:", error);
      }
      // Ringkasan chat tidak boleh bergantung pada waitUntil yang di-drop.
      // Route ini menunggu pekerjaannya sendiri dan mencakup thread yang
      // belum pernah punya chat_summary_updated_at.
      try {
        const summaryRequest = new Request(`${origin}/api/cron/wa-summary-refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        });
        await runWithCfContext({ waitUntil }, () => handler.fetch(summaryRequest, env, ctx));
      } catch (error) {
        console.error("[scheduled] WA summary refresh failed:", error);
      }
    } catch (error) {
      console.error("[scheduled] WA cron failed:", error);
    }
  },
};

