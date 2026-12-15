/**
 * Keyword briefs, landmark CRUD, and the grounded landing-page generator.
 * Queries for the new tables fail soft when the migration has not been applied.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireFullStaff } from "@/admin/lib/role-guard";
import { isMissingSchemaError } from "@/public/lib/lp-slug-redirects";
import { generateFromApprovedBrief, qualityReportForPage } from "@/admin/modules/seo/landing-briefs.server";

function db(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

export type LandingBrief = {
  id: string;
  primary_keyword: string;
  secondary_keywords: string[];
  intent: string;
  slug: string;
  target_audience: string;
  unique_angle: string;
  landmark_ids: string[];
  faq_seeds: string[];
  review_keywords: string[];
  explore_slugs: string[];
  room_type_ids: string[];
  min_capacity: number | null;
  status: "draft" | "approved" | "generated";
  landing_page_id: string | null;
  created_at?: string;
  updated_at?: string;
};

export type LandmarkRow = {
  id: string;
  name: string;
  category: string;
  lat: number | null;
  lng: number | null;
  road_distance_km: number | null;
  travel_minutes: number | null;
  verified: boolean;
  notes: string | null;
  sort_order: number;
};

const briefShape = z.object({
  primary_keyword: z.string().min(1).max(200),
  secondary_keywords: z.array(z.string().max(120)).max(20).default([]),
  intent: z.string().max(200).default(""),
  slug: z.string().min(1).max(200).regex(/^[a-z0-9-]+$/),
  target_audience: z.string().max(300).default(""),
  unique_angle: z.string().max(500).default(""),
  landmark_ids: z.array(z.string().uuid()).max(30).default([]),
  faq_seeds: z.array(z.string().max(300)).max(20).default([]),
  review_keywords: z.array(z.string().max(80)).max(12).default([]),
  explore_slugs: z.array(z.string().max(160)).max(12).default([]),
  room_type_ids: z.array(z.string().uuid()).max(20).default([]),
  min_capacity: z.number().int().min(1).max(20).nullable().default(null),
  status: z.enum(["draft", "approved", "generated"]).default("draft"),
});

function missing(error: { code?: string; message?: string } | null): boolean {
  return isMissingSchemaError(error);
}

export const listLandingBriefs = createServerFn({ method: "GET" })
  .middleware([requireFullStaff])
  .handler(async ({ context }) => {
    const { data, error } = await db(context.supabase)
      .from("seo_landing_briefs")
      .select("*")
      .order("updated_at", { ascending: false });
    if (error) {
      if (missing(error)) return { briefs: [] as LandingBrief[], missing: true };
      throw error;
    }
    return { briefs: (data ?? []) as LandingBrief[], missing: false };
  });

export const saveLandingBrief = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ id: z.string().uuid().optional() }).merge(briefShape).parse(d))
  .handler(async ({ data, context }) => {
    const sb = db(context.supabase);
    const { id, ...fields } = data;
    if (id) {
      const { error } = await sb.from("seo_landing_briefs").update(fields).eq("id", id);
      if (error) {
        if (missing(error)) throw new Error("Tabel seo_landing_briefs belum ada. Jalankan migrasi SQL setelah deploy.");
        throw error;
      }
      return { id };
    }
    const { data: row, error } = await sb.from("seo_landing_briefs").insert(fields).select("id").single();
    if (error) {
      if (missing(error)) throw new Error("Tabel seo_landing_briefs belum ada. Jalankan migrasi SQL setelah deploy.");
      throw error;
    }
    return { id: (row as { id: string }).id };
  });

export const deleteLandingBrief = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await db(context.supabase).from("seo_landing_briefs").delete().eq("id", data.id);
    if (error && !missing(error)) throw error;
    return { ok: true };
  });

export const listSeoLandmarks = createServerFn({ method: "GET" })
  .middleware([requireFullStaff])
  .handler(async ({ context }) => {
    const { data, error } = await db(context.supabase)
      .from("seo_landmarks")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) {
      if (missing(error)) return { landmarks: [] as LandmarkRow[], missing: true };
      throw error;
    }
    return { landmarks: (data ?? []) as LandmarkRow[], missing: false };
  });

const landmarkShape = z.object({
  name: z.string().min(1).max(160),
  category: z.string().max(80).default("lainnya"),
  lat: z.number().nullable().default(null),
  lng: z.number().nullable().default(null),
  road_distance_km: z.number().nullable().default(null),
  travel_minutes: z.number().int().nullable().default(null),
  verified: z.boolean().default(false),
  notes: z.string().max(500).nullable().default(null),
  sort_order: z.number().int().default(0),
});

export const saveSeoLandmark = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ id: z.string().uuid().optional() }).merge(landmarkShape).parse(d))
  .handler(async ({ data, context }) => {
    const sb = db(context.supabase);
    const { id, ...fields } = data;
    if (id) {
      const { error } = await sb.from("seo_landmarks").update(fields).eq("id", id);
      if (error) {
        if (missing(error)) throw new Error("Tabel seo_landmarks belum ada. Jalankan migrasi SQL setelah deploy.");
        throw error;
      }
      return { id };
    }
    const { data: row, error } = await sb.from("seo_landmarks").insert(fields).select("id").single();
    if (error) {
      if (missing(error)) throw new Error("Tabel seo_landmarks belum ada. Jalankan migrasi SQL setelah deploy.");
      throw error;
    }
    return { id: (row as { id: string }).id };
  });

export const deleteSeoLandmark = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await db(context.supabase).from("seo_landmarks").delete().eq("id", data.id);
    if (error && !missing(error)) throw error;
    return { ok: true };
  });

export const getLandingQuality = createServerFn({ method: "GET" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ pageId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => qualityReportForPage(db(context.supabase), data.pageId));

export const generateLandingFromBrief = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ briefId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => generateFromApprovedBrief({ briefId: data.briefId, client: db(context.supabase) }));
