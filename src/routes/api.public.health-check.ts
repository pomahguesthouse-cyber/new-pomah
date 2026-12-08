import { createFileRoute } from "@tanstack/react-router";


// Endpoint health check ringan: verifikasi koneksi Supabase, ekstensi pgvector,
// dan model embedding via Lovable AI Gateway. Tidak menulis data, tidak
// mengembalikan PII.
//
// Hemat kredit: endpoint ini publik, jadi pemanggilan embedding (berbayar) TIDAK
// dijalankan secara default — hanya dengan `?deep=1`, dan hasilnya di-cache
// EMBEDDING_CHECK_TTL_MS per isolate. Uptime monitor / bot yang memukul URL ini
// berkali-kali tidak lagi menghabiskan kredit AI.

type CheckStatus = "ok" | "fail" | "skipped";

interface CheckResult {
  status: CheckStatus;
  latencyMs: number;
  detail?: string;
}

interface HealthResponse {
  ok: boolean;
  checkedAt: string;
  checks: {
    supabase: CheckResult;
    pgvector: CheckResult;
    embedding: CheckResult;
  };
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - start };
}

async function checkSupabase(): Promise<CheckResult> {
  try {
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const { ms } = await timed(async () => {
      // Query sangat ringan; hanya verifikasi konektivitas Data API.
      const { error } = await supabaseAdmin
        .from("whatsapp_conversations")
        .select("id", { count: "exact", head: true })
        .limit(1);
      if (error) throw new Error(error.message);
    });
    return { status: "ok", latencyMs: ms };
  } catch (e) {
    return {
      status: "fail",
      latencyMs: 0,
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}


function pgvectorRpcMissing(message: string): boolean {
  return /has_pgvector_extension|PGRST202|could not find the function|schema cache/i.test(message);
}

async function checkPgvector(): Promise<CheckResult> {
  const started = Date.now();
  try {
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const rpc = await supabaseAdmin.rpc("has_pgvector_extension");
    const latencyMs = Date.now() - started;
    if (!rpc.error) {
      if (rpc.data === true) return { status: "ok", latencyMs };
      return { status: "fail", latencyMs, detail: "pgvector extension not installed" };
    }

    const rpcMessage = rpc.error.message ?? "";
    if (!pgvectorRpcMissing(rpcMessage)) {
      return { status: "fail", latencyMs, detail: rpcMessage };
    }

    // Fungsi belum terpasang (migrasi belum dijalankan). Kolom vector hanya
    // terbaca kalau ekstensi pgvector ada, jadi health check tidak berhenti di status skipped.
    const probe = await supabaseAdmin
      .from("sop_chunks")
      .select("embedding", { head: true, count: "exact" })
      .limit(1);
    const probedMs = Date.now() - started;
    if (!probe.error) {
      return { status: "ok", latencyMs: probedMs, detail: "pgvector column readable" };
    }
    return { status: "fail", latencyMs: probedMs, detail: probe.error.message };
  } catch (e) {
    return {
      status: "fail",
      latencyMs: Date.now() - started,
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}

export const EMBEDDING_CHECK_TTL_MS = 10 * 60 * 1000;
let embeddingCache: { at: number; result: CheckResult } | null = null;

async function checkEmbeddingCached(deep: boolean): Promise<CheckResult> {
  if (!deep) {
    return { status: "skipped", latencyMs: 0, detail: "pakai ?deep=1 untuk cek embedding" };
  }
  if (embeddingCache && Date.now() - embeddingCache.at < EMBEDDING_CHECK_TTL_MS) {
    return { ...embeddingCache.result, detail: `${embeddingCache.result.detail ?? ""} (cached)`.trim() };
  }
  const result = await checkEmbedding();
  embeddingCache = { at: Date.now(), result };
  return result;
}

async function checkEmbedding(): Promise<CheckResult> {
  const apiKey = process.env.LOVABLE_API_KEY?.trim();
  if (!apiKey) {
    return { status: "fail", latencyMs: 0, detail: "missing LOVABLE_API_KEY" };
  }
  try {
    const { value, ms } = await timed(async () => {
      const res = await fetch("https://ai.gateway.lovable.dev/v1/embeddings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: "openai/text-embedding-3-small",
          input: "health-check",
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      const json = (await res.json()) as {
        data?: Array<{ embedding?: number[] }>;
      };
      const dims = json.data?.[0]?.embedding?.length ?? 0;
      if (dims === 0) throw new Error("empty embedding vector");
      return dims;
    });
    return { status: "ok", latencyMs: ms, detail: `dims=${value}` };
  } catch (e) {
    return {
      status: "fail",
      latencyMs: 0,
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}

export const Route = createFileRoute("/api/public/health-check")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const deep = new URL(request.url).searchParams.get("deep") === "1";
        const [supabase, pgvector, embedding] = await Promise.all([
          checkSupabase(),
          checkPgvector(),
          checkEmbeddingCached(deep),
        ]);

        const ok =
          supabase.status === "ok" &&
          embedding.status !== "fail" &&
          pgvector.status !== "fail";

        const body: HealthResponse = {
          ok,
          checkedAt: new Date().toISOString(),
          checks: { supabase, pgvector, embedding },
        };

        return new Response(JSON.stringify(body), {
          status: ok ? 200 : 503,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});
