/**
 * Admin server functions for the Content Manager dashboard.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { supabasePublic, supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { runMultiAgentOrchestration } from "@/ai/multi-agent-orchestrator";
import { todayWIB } from "@/lib/date";
import { generateExploreImage } from "@/tools/content/generate-explore-image.tool";

async function resolveLlm() {
  const { data: p } = await (supabaseAdmin as any)
    .from("properties").select("*").limit(1).maybeSingle();
  const prop = (p ?? {}) as any;
  const explicitKey = prop.ai_api_key?.trim();
  const lovableKey  = process.env.LOVABLE_API_KEY?.trim();
  const useLovable  = !explicitKey && !!lovableKey;
  const apiKey      = explicitKey || lovableKey;
  if (!apiKey) return { prop, llm: null as any };
  const baseUrl = useLovable
    ? "https://ai.gateway.lovable.dev/v1"
    : (prop.ai_base_url || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  const cfgModel = prop.ai_model?.trim();
  const model = useLovable
    ? cfgModel?.includes("/") ? cfgModel : "google/gemini-2.5-flash"
    : cfgModel || "gpt-4o-mini";
  return { prop, llm: { apiKey, baseUrl, model } };
}

export const runContentDiscovery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({
      category: z.enum(["event", "destinasi", "kuliner", "tips"]),
      extra_keywords: z.string().max(200).optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    // Tool konten (discover_semarang_content, dll.) dibatasi peran super_admin.
    // Tanpa managerRole, semua tool ditolak RBAC dan tidak ada entri yang tersimpan.
    const { data: isAdmin } = await (context.supabase as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: boolean | null }>;
    }).rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (!isAdmin) {
      return { ok: false as const, error: "Hanya admin yang dapat menjalankan Content Discovery." };
    }

    const { prop, llm } = await resolveLlm();
    if (!llm) return { ok: false as const, error: "AI API key belum dikonfigurasi." };

    const instruction =
      `Cari ${data.category === "event" ? "event terbaru" :
              data.category === "destinasi" ? "destinasi wisata" :
              data.category === "kuliner" ? "kuliner khas" : "tips wisata"} di Semarang` +
      (data.extra_keywords ? ` dengan fokus: ${data.extra_keywords}` : "") +
      `. Tambahkan 2-5 entri baru ke City Guide (default draft, publish=false). Ringkas hasilnya.`;

    const result = await runMultiAgentOrchestration({
      phone:     "admin:content-discovery",
      isManager: true,
      managerRole: "super_admin",
      messages:  [
        { direction: "in", body: `Tolong delegasikan ke Content Manager: ${instruction}` },
      ],
      agentCtx: {
        property: prop,
        rooms:    [],
        sopText:  "",
        today:    todayWIB(),
      },
      toolCtx: {
        supabasePublic: supabasePublic as any,
        supabaseAdmin:  supabaseAdmin  as any,
        rooms:          [],
        property:       prop,
        today:          todayWIB(),
      },
      llmConfig: llm,
    });

    return {
      ok: !!result.reply,
      reply: result.reply ?? null,
      error: result.error ?? null,
      toolsUsed: result.toolsUsed,
    };
  });

const ID_MONTHS: Record<string, number> = {
  januari: 1, februari: 2, maret: 3, april: 4, mei: 5, juni: 6,
  juli: 7, agustus: 8, september: 9, oktober: 10, november: 11, desember: 12,
};

/**
 * Ambil tanggal akhir (paling akhir) dari string date_text bahasa Indonesia.
 * Return null jika tidak bisa diparse (biarkan entri tetap ada agar aman).
 */
function parseIndoEndDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const s = raw.toLowerCase();
  const monthNames = Object.keys(ID_MONTHS).join("|");
  const yearMatch = s.match(/(20\d{2})/g);
  if (!yearMatch) return null;
  const year = parseInt(yearMatch[yearMatch.length - 1], 10);

  const dayMonthRe = new RegExp(`(\\d{1,2})\\s+(${monthNames})`, "g");
  let last: { day: number; month: number } | null = null;
  let m: RegExpExecArray | null;
  while ((m = dayMonthRe.exec(s)) !== null) {
    last = { day: parseInt(m[1], 10), month: ID_MONTHS[m[2]] };
  }
  if (last) return new Date(Date.UTC(year, last.month - 1, last.day));

  const monthOnlyRe = new RegExp(`(${monthNames})`, "g");
  let lastMonth: number | null = null;
  while ((m = monthOnlyRe.exec(s)) !== null) lastMonth = ID_MONTHS[m[1]];
  if (lastMonth) return new Date(Date.UTC(year, lastMonth, 0));

  return null;
}

async function purgePastExploreEvents(): Promise<number> {
  const { data, error } = await (supabaseAdmin as any)
    .from("explore_items")
    .select("id, date_text")
    .eq("category", "event");
  if (error || !data) return 0;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const expiredIds = (data as Array<{ id: string; date_text: string | null }>)
    .map((row) => ({ id: row.id, end: parseIndoEndDate(row.date_text) }))
    .filter((r): r is { id: string; end: Date } => r.end !== null && r.end < today)
    .map((r) => r.id);
  if (expiredIds.length === 0) return 0;
  const { error: delErr } = await (supabaseAdmin as any)
    .from("explore_items")
    .delete()
    .in("id", expiredIds);
  if (delErr) return 0;
  return expiredIds.length;
}

const EXPLORE_ITEM_ADMIN_COLUMNS =
  "id, title, category, description, date_text, location_text, image_url, badge, is_published, sort_order, updated_at";

export const listExploreItemsForAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const purgedCount = await purgePastExploreEvents();
    const withMeta = await (supabaseAdmin as any)
      .from("explore_items")
      .select(`${EXPLORE_ITEM_ADMIN_COLUMNS}, meta_description`)
      .order("updated_at", { ascending: false })
      .limit(200);
    if (!withMeta.error) return { items: withMeta.data ?? [], purgedCount };
    const message = String(withMeta.error.message ?? withMeta.error);
    if (!/meta_description/i.test(message)) throw new Error(message);
    const { data, error } = await (supabaseAdmin as any)
      .from("explore_items")
      .select(EXPLORE_ITEM_ADMIN_COLUMNS)
      .order("updated_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return { items: data ?? [], purgedCount };
  });

export const updateExploreItemMeta = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ id: z.string().uuid(), meta_description: z.string().max(155) }).parse(d),
  )
  .handler(async ({ data }) => {
    const value = data.meta_description.trim().slice(0, 155);
    const { error } = await (supabaseAdmin as any)
      .from("explore_items")
      .update({ meta_description: value || null })
      .eq("id", data.id);
    if (error) {
      const message = String(error.message ?? error);
      if (/meta_description/i.test(message)) {
        throw new Error(
          "Kolom meta_description belum ada. Jalankan SQL di supabase/migrations/20260927150000_explore_items_meta_description.sql.",
        );
      }
      throw new Error(message);
    }
    return { ok: true as const };
  });

export const toggleExplorePublish = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid(), publish: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    const { error } = await (supabaseAdmin as any)
      .from("explore_items")
      .update({ is_published: data.publish })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const deleteExploreItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { error } = await (supabaseAdmin as any)
      .from("explore_items")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const generateExploreImageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const result = await generateExploreImage(
      { id: data.id },
      {
        supabasePublic: supabasePublic as any,
        supabaseAdmin: supabaseAdmin as any,
        rooms: [],
        property: {} as any,
        today: todayWIB(),
      }
    );
    const parsed = JSON.parse(result);
    if (!parsed.ok) throw new Error(parsed.error ?? "Gagal generate gambar");
    return { ok: true as const, image_url: parsed.item?.image_url ?? null };
  });
