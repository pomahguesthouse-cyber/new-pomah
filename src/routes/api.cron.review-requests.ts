import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { todayWIB } from "@/lib/date";
import { findNotificationThreadId } from "@/services/notification-thread-resolver";
import { resolveOrCreateNotificationThread } from "@/services/invoice-notification.service";
import { recordThenSendGuest } from "@/services/guest-outreach";
import { guestWhatsAppAvailable } from "@/services/guest-whatsapp.service";
import { toMetaRecipient } from "@/services/whatsapp-meta.service";
import {
  REVIEW_COMPLAINT_LOOKBACK_MS,
  REVIEW_ELIGIBLE_STATUSES,
  REVIEW_REQUEST_AGENT,
  buildReviewRequestText,
  planReviewRequest,
  reviewTemplateConfig,
  reviewTemplateLogBody,
  reviewTemplateParams,
} from "@/services/review-request.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Permintaan ulasan Google di hari check-out (pg_cron `review-requests`,
 * tiap jam 13.00–19.00 WIB). Keputusan di `services/review-request.service.ts`.
 * Satu pesan per booking; teks bebas bila tamu chat dalam 23 jam terakhir,
 * selain itu template `WHATSAPP_REVIEW_TEMPLATE_NAME` (dilewati bila belum diisi).
 * Menggantikan edge function `send-review-request` yang tidak pernah terkirim.
 */

const db = supabaseAdmin as any;

type BookingRow = {
  id: string;
  reference_code: string | null;
  status: string | null;
  check_out: string | null;
  guest_id: string | null;
  guests: { full_name: string | null; real_name: string | null; phone: string | null } | null;
};

function digits(phone: string | null | undefined): string {
  return toMetaRecipient(String(phone ?? ""));
}

async function handle(): Promise<Response> {
  const nowMs = Date.now();
  const todayWib = todayWIB();
  const template = reviewTemplateConfig();
  const summary = { ok: true, candidates: 0, sent: 0, skipped: {} as Record<string, number> };
  const skip = (reason: string) => {
    summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1;
  };

  if (!guestWhatsAppAvailable())
    return Response.json({ ...summary, ok: false, error: "whatsapp_unavailable" });

  const [{ data: bookings, error }, { data: prop }, { data: managers }] = await Promise.all([
    db
      .from("bookings")
      .select(
        "id, reference_code, status, check_out, guest_id, guests(full_name, real_name, phone)",
      )
      .eq("check_out", todayWib)
      .in("status", [...REVIEW_ELIGIBLE_STATUSES])
      .limit(30),
    db.from("properties").select("name").limit(1).maybeSingle(),
    db.from("property_managers").select("phone"),
  ]);
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });

  const propertyName = String(prop?.name ?? "Pomah Guesthouse");
  const staff = new Set(
    ((managers ?? []) as Array<{ phone: string | null }>).map((m) => digits(m.phone)),
  );

  for (const b of (bookings ?? []) as BookingRow[]) {
    summary.candidates += 1;
    const phone = digits(b.guests?.phone);
    if (!/^\d{8,15}$/.test(phone)) {
      skip("no_phone");
      continue;
    }
    const guestName = b.guests?.real_name || b.guests?.full_name || "";

    const existingThreadId = await findNotificationThreadId(
      supabaseAdmin as unknown as SupabaseClient,
      phone,
    );
    let alreadySent = false;
    let lastInboundAt: string | null = null;
    let handoverPaused = false;
    if (existingThreadId) {
      const { data: thread } = await db
        .from("whatsapp_threads")
        .select("ai_auto, ai_paused_until")
        .eq("id", existingThreadId)
        .maybeSingle();
      const pausedUntil = thread?.ai_paused_until ? Date.parse(String(thread.ai_paused_until)) : NaN;
      handoverPaused =
        !!thread && (thread.ai_auto === false || (Number.isFinite(pausedUntil) && pausedUntil > nowMs));
      const [{ data: prior }, { data: lastIn }] = await Promise.all([
        db
          .from("whatsapp_messages")
          .select("id")
          .eq("thread_id", existingThreadId)
          .eq("direction", "out")
          .filter("metadata->>agent", "eq", REVIEW_REQUEST_AGENT)
          .filter("metadata->>booking_id", "eq", b.id)
          .limit(1),
        db
          .from("whatsapp_messages")
          .select("sent_at")
          .eq("thread_id", existingThreadId)
          .eq("direction", "in")
          .order("sent_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      alreadySent = (prior ?? []).length > 0;
      lastInboundAt = (lastIn as { sent_at?: string } | null)?.sent_at ?? null;
    }

    const { data: complaints } = await db
      .from("guest_complaints")
      .select("id")
      .eq("phone", phone)
      .gte("created_at", new Date(nowMs - REVIEW_COMPLAINT_LOOKBACK_MS).toISOString())
      .limit(1);

    const decision = planReviewRequest(
      {
        status: b.status,
        checkOut: b.check_out,
        alreadySent,
        hasRecentComplaint: (complaints ?? []).length > 0,
        lastInboundAt,
        isStaff: staff.has(phone),
        handoverPaused,
      },
      { nowMs, todayWib, templateConfigured: !!template },
    );
    if (!decision.send) {
      skip(decision.reason);
      continue;
    }

    const threadId =
      existingThreadId ??
      (await resolveOrCreateNotificationThread({
        supabase: supabaseAdmin as unknown as SupabaseClient,
        phone,
        displayName: guestName,
        guestId: b.guest_id,
        provider: "meta",
      }));
    if (!threadId) {
      skip("no_thread");
      continue;
    }

    const viaTemplate = decision.channel === "template" && template;
    const ok = await recordThenSendGuest(db, {
      threadId,
      phone,
      label: "review-request",
      body: viaTemplate
        ? reviewTemplateLogBody(guestName)
        : buildReviewRequestText(guestName, propertyName),
      metadata: { agent: REVIEW_REQUEST_AGENT, booking_id: b.id },
      template: viaTemplate
        ? {
            name: template.name,
            language: template.language,
            params: reviewTemplateParams(guestName),
          }
        : null,
    });
    if (ok) summary.sent += 1;
    else skip("send_failed");
  }

  if (summary.sent > 0 || summary.skipped.send_failed)
    console.info("[review-requests]", JSON.stringify(summary));
  return Response.json(summary);
}

export const Route = createFileRoute("/api/cron/review-requests")({
  server: {
    handlers: {
      GET: async () => handle(),
      POST: async () => handle(),
    },
  },
});
