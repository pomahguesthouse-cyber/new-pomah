/**
 * Generated-article CRUD and public City Guide events.
 *
 * Scheduled article generation was removed on 7 Dec 2026 (disabled since July);
 * articles are now generated manually from Admin → SEO.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

function db(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

/* ─── Display-time date label recovery ────────────────────────────────────── */
/**
 * Scans Bahasa-Indonesia text for a date phrase. Used at read-time so
 * existing rows whose event_date_label is NULL still display a usable
 * date in the slider — without needing to regenerate or backfill.
 */
const INDO_MONTHS_RE =
  "(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)";
const DATE_RANGE = new RegExp(
  `\\b(\\d{1,2})\\s*[-–]\\s*(\\d{1,2})\\s+${INDO_MONTHS_RE}(?:\\s+(\\d{4}))?`,
  "i",
);
const SINGLE_DATE = new RegExp(`\\b(\\d{1,2})\\s+${INDO_MONTHS_RE}(?:\\s+(\\d{4}))?`, "i");
const RECURRING =
  /\b(Setiap|Tiap)\s+(Hari|Minggu|Bulan|Akhir Pekan|Weekend|Senin|Selasa|Rabu|Kamis|Jumat|Sabtu|Minggu|Jum'?at(?:[\s-]*(?:Minggu|Sabtu))?)\b[^.,;\n]*/i;
const HINGGA = new RegExp(`Hingga\\s+(\\d{1,2}\\s+${INDO_MONTHS_RE}(?:\\s+\\d{4})?)`, "i");
const SEPANJANG = new RegExp(`Sepanjang\\s+${INDO_MONTHS_RE}(?:\\s+\\d{4})?`, "i");

export function extractDateFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const cleaned = String(text).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const m1 = cleaned.match(DATE_RANGE);
  if (m1) return `${m1[1]}–${m1[2]} ${m1[3]}${m1[4] ? " " + m1[4] : ""}`;
  const m2 = cleaned.match(HINGGA);
  if (m2) return `Hingga ${m2[1]}`;
  const m3 = cleaned.match(SEPANJANG);
  if (m3) return m3[0];
  const m4 = cleaned.match(RECURRING);
  if (m4) return m4[0].trim().slice(0, 60);
  const m5 = cleaned.match(SINGLE_DATE);
  if (m5) return `${m5[1]} ${m5[2]}${m5[3] ? " " + m5[3] : ""}`;
  return null;
}

/** Pick the best date label for display — works for both fresh and legacy rows. */
export function resolveEventDateLabel(row: {
  event_date_label?: string | null;
  event_start_date?: string | null;
  event_end_date?: string | null;
  meta_description?: string | null;
  description?: string | null;
  paragraphs?: string[] | null;
}): string {
  if (row.event_date_label && row.event_date_label.trim()) return row.event_date_label.trim();

  const fmt = (iso: string) =>
    new Date(iso + "T00:00:00").toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  if (row.event_start_date && row.event_end_date && row.event_start_date !== row.event_end_date) {
    return `${fmt(row.event_start_date)} – ${fmt(row.event_end_date)}`;
  }
  if (row.event_start_date) return fmt(row.event_start_date);
  if (row.event_end_date) return fmt(row.event_end_date);

  const haystack = [
    row.meta_description,
    row.description,
    ...(Array.isArray(row.paragraphs) ? row.paragraphs : []),
  ]
    .filter(Boolean)
    .join(" ");
  return extractDateFromText(haystack) ?? "Tanggal menyusul";
}

export type ArticleCategory = "pariwisata" | "event" | "destinasi";

export type GeneratedArticleRow = {
  id: string;
  created_at: string;
  schedule_id: string | null;
  category: ArticleCategory;
  title: string;
  topic: string | null;
  meta_description: string | null;
  paragraphs: string[];
  tags: string[];
  sources: Array<{ title: string; url: string }>;
  event_start_date: string | null;
  event_end_date: string | null;
  event_date_label: string | null;
  event_location: string | null;
  image_url: string | null;
  status: "active" | "expired" | "archived";
};

/* ─── Generated articles ──────────────────────────────────────────────────── */

export const listGeneratedArticles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        limit: z.number().int().min(1).max(100).optional(),
        include_expired: z.boolean().optional(),
      })
      .partial()
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const base = db(context.supabase)
      .from("seo_generated_articles")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit ?? 24);
    const q: any = data.include_expired ? base : base.eq("status", "active");
    const { data: rows, error } = await q;
    const result: { articles: GeneratedArticleRow[]; migration_missing: boolean } = {
      articles: [],
      migration_missing: false,
    };
    if (error) {
      result.migration_missing = true;
      return result;
    }
    // Backfill event_date_label at read-time for legacy rows that have null.
    result.articles = ((rows ?? []) as GeneratedArticleRow[]).map((r) => {
      if (r.category !== "event") return r;
      if (r.event_date_label && r.event_date_label.trim()) return r;
      return { ...r, event_date_label: resolveEventDateLabel(r) };
    });
    return result;
  });

export const deleteGeneratedArticle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await db(context.supabase)
      .from("seo_generated_articles")
      .delete()
      .eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

/* ─── Manual event creation (admin) ───────────────────────────────────────── */

export const createManualEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        title: z.string().min(1).max(255),
        description: z.string().max(2000).optional(),
        event_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        event_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        event_date_label: z.string().max(100).optional(),
        event_location: z.string().max(300).optional(),
        image_url: z.string().max(2000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const start = data.event_start_date || null;
    const end = data.event_end_date || start || null;

    let dateLabel = (data.event_date_label || "").trim();
    if (!dateLabel) {
      const fmt = (iso: string) =>
        new Date(iso + "T00:00:00").toLocaleDateString("id-ID", {
          day: "numeric",
          month: "long",
          year: "numeric",
        });
      if (start && end && start !== end) dateLabel = `${fmt(start)} – ${fmt(end)}`;
      else if (start) dateLabel = fmt(start);
      else dateLabel = "Tanggal menyusul";
    }

    const row = {
      category: "event" as const,
      title: data.title.trim(),
      topic: "manual",
      meta_description: data.description?.trim() || null,
      paragraphs: data.description?.trim() ? [data.description.trim()] : [],
      tags: [] as string[],
      sources: [] as unknown[],
      event_start_date: start,
      event_end_date: end,
      event_date_label: dateLabel,
      event_location: data.event_location?.trim() || null,
      image_url: data.image_url?.trim() || null,
      status: "active" as const,
    };

    const { data: inserted, error } = await db(context.supabase)
      .from("seo_generated_articles")
      .insert(row)
      .select("id, title, meta_description, event_start_date, event_end_date, event_date_label, event_location, image_url, tags")
      .single();
    if (error) throw error;

    const insertedRow = inserted as Record<string, unknown> | null;
    return {
      ok: true,
      id: (insertedRow?.id as string | undefined) ?? null,
      event: insertedRow
        ? toPublicEvent({
            ...insertedRow,
            description: insertedRow.meta_description,
          })
        : null,
    };
  });

/* ─── Public getter for the city-guide event slider ───────────────────────── */

export type PublicEvent = {
  id: string;
  title: string;
  description: string | null;
  event_start_date: string | null;
  event_end_date: string | null;
  event_date_label: string | null;
  event_location: string | null;
  image_url: string | null;
  tags: string[];
};

type PublicEventSourceRow = {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  meta_description?: unknown;
  paragraphs?: unknown;
  event_start_date?: unknown;
  event_end_date?: unknown;
  event_date_label?: unknown;
  event_location?: unknown;
  image_url?: unknown;
  tags?: unknown;
};

function toPublicEvent(row: PublicEventSourceRow): PublicEvent {
  const paragraphs = Array.isArray(row.paragraphs) ? row.paragraphs.map(String) : [];
  const description =
    typeof row.description === "string"
      ? row.description
      : typeof row.meta_description === "string"
        ? row.meta_description
        : paragraphs.length > 0
          ? paragraphs.join("\n\n")
          : null;
  const event: PublicEvent = {
    id: String(row.id ?? ""),
    title: String(row.title ?? ""),
    description,
    event_start_date: typeof row.event_start_date === "string" ? row.event_start_date : null,
    event_end_date: typeof row.event_end_date === "string" ? row.event_end_date : null,
    event_date_label: typeof row.event_date_label === "string" ? row.event_date_label : null,
    event_location: typeof row.event_location === "string" ? row.event_location : null,
    image_url: typeof row.image_url === "string" ? row.image_url : null,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
  };
  if (!event.event_date_label || !event.event_date_label.trim()) {
    event.event_date_label = resolveEventDateLabel({
      event_start_date: event.event_start_date,
      event_end_date: event.event_end_date,
      event_date_label: event.event_date_label,
      description: event.description,
      paragraphs,
    });
  }
  return event;
}

function sortPublicEvents(events: PublicEvent[]): PublicEvent[] {
  const sortKey = (e: PublicEvent) => e.event_start_date ?? e.event_end_date ?? "9999-12-31";
  return [...events].sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.title.localeCompare(b.title));
}

/**
 * Public, no-auth getter for active (non-expired) event articles.
 *
 * IMPORTANT: Do not silently return [] just because the helper view is stale.
 * Some deployed databases may still have an old `active_public_events` view
 * without `event_date_label`, making the SELECT fail and causing newly-created
 * manual events to disappear from Admin City Guide / public Explore. This
 * function now reads the canonical table with the service-role client first
 * and falls back to the public view only when the service role is unavailable.
 */
export const listActivePublicEvents = createServerFn({ method: "GET" })
  .handler(async () => {
    const { supabaseAdmin, supabasePublic } = await import("@/integrations/supabase/client.server");
    // WIB calendar date, so an event is not expired too early around midnight UTC.
    const todayWib = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

    try {
      const { data, error } = await (supabaseAdmin as any)
        .from("seo_generated_articles")
        .select(
          "id, title, meta_description, paragraphs, event_start_date, event_end_date, event_date_label, event_location, image_url, tags",
        )
        .eq("category", "event")
        .eq("status", "active")
        .or(`event_end_date.is.null,event_end_date.gte.${todayWib}`)
        .limit(50);

      if (!error) {
        const events = sortPublicEvents(((data ?? []) as PublicEventSourceRow[]).map(toPublicEvent));
        return { events: events.slice(0, 20) };
      }
      console.warn("[listActivePublicEvents] table read failed, fallback to view:", error);
    } catch (e) {
      console.warn("[listActivePublicEvents] service-role read unavailable, fallback to view:", e);
    }

    const { data, error } = await (supabasePublic as any)
      .from("active_public_events")
      .select(
        "id, title, description, event_start_date, event_end_date, event_date_label, event_location, image_url, tags",
      )
      .limit(50);

    if (error) {
      console.warn("[listActivePublicEvents] public view read failed:", error);
      return { events: [] as PublicEvent[] };
    }

    const events = sortPublicEvents(((data ?? []) as PublicEventSourceRow[]).map(toPublicEvent));
    return { events: events.slice(0, 20) };
  });
