import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { guestWhatsAppAvailable } from "@/services/guest-whatsapp.service";
import { recordThenSendGuest } from "@/services/guest-outreach";
import { notifyStaffAction } from "@/services/manager-notifier.service";
import { fmtDateID, todayWIB } from "@/lib/date";
import { formatStayEcho } from "@/lib/id-date";
import {
  LEAD_FOLLOWUP_AGENT,
  LEAD_FOLLOWUP_AFTER_MS,
  LEAD_FOLLOWUP_WINDOW_MS,
  PAYMENT_REMINDER_AGENT,
  PAYMENT_REMINDER_BEFORE_MS,
  PAYMENT_REMINDER_MIN_REMAINING_MS,
  DEMAND_LOOKBACK_MS,
  DEMAND_MIN_GUESTS,
  WAITLIST_TAG_PREFIX,
  buildDemandAlertMessage,
  buildLeadFollowupMessage,
  buildPaymentReminderMessage,
  buildUnrecordedPaymentStaffAlert,
  buildWaitlistOpenMessage,
  countDemandByNight,
  isQuietHourWIB,
  markWaitlistNotified,
  parseWaitlistTag,
  planDemandAlerts,
  planLeadFollowup,
  planWaitlist,
  guestSignalledPayment,
  planPaymentReminder,
  type AskedStay,
  type PaymentSignalMessage,
  type ReminderBooking,
  type RetentionMessage,
  type RoomTypeAvailability,
  type WaitlistCheck,
} from "@/services/guest-retention.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Cron retensi calon tamu, tiap 5 menit (pg_cron `guest-retention`):
 *   1. Pengingat pembayaran ~25 menit sebelum booking transfer kedaluwarsa.
 *   2. Satu tindak lanjut 2+ jam setelah bot memberi harga dan tamu diam.
 *   3. Daftar tunggu: kabari tamu bila tanggal yang penuh kini ada kamar.
 *   4. Permintaan tinggi: push staf bila banyak tamu menanyakan malam yang
 *      stoknya tinggal sedikit (dasar menaikkan tarif puncak).
 *
 * Keputusan ada di `services/guest-retention.service.ts` (murni, teruji lewat
 * `scripts/test-guest-retention.ts`). Route ini hanya IO. Tiap fase berdiri
 * sendiri: gagal di satu fase tidak menghentikan fase lain.
 *
 * Akses: tanpa secret, sama seperti cron lain di project ini — tidak ada input
 * dari luar, semua keputusan dari data DB.
 */

const db = supabaseAdmin as any;
const ACTIVE_QUEUE_STATUSES = ["pending", "waiting", "processing", "retrying"];

type ThreadRow = {
  id: string;
  phone: string | null;
  canonical_phone: string | null;
  guest_id: string | null;
  tags: string[] | null;
  ai_paused_until: string | null;
  ai_auto: boolean | null;
  last_message_at: string | null;
};

const THREAD_COLUMNS =
  "id, phone, canonical_phone, guest_id, tags, ai_paused_until, ai_auto, last_message_at";

function threadPhone(t: ThreadRow): string {
  return String(t.canonical_phone || t.phone || "");
}

/** Lihat `recordThenSendGuest`: simpan outbound dulu, lalu kirim; gagal tidak diulang. */
function recordThenSend(params: {
  threadId: string;
  phone: string;
  body: string;
  metadata: Record<string, unknown>;
}): Promise<boolean> {
  return recordThenSendGuest(db, { ...params, label: "guest-retention" });
}

async function blockedPhones(phones: string[]): Promise<Set<string>> {
  const blocked = new Set<string>();
  if (phones.length === 0) return blocked;
  const [handoff, queue] = await Promise.all([
    db.from("handoff_tickets").select("phone").in("phone", phones).eq("status", "open"),
    db
      .from("wa_conversation_queue")
      .select("phone")
      .in("phone", phones)
      .in("status", ACTIVE_QUEUE_STATUSES),
  ]);
  for (const r of (handoff.data ?? []) as Array<{ phone: string }>) blocked.add(r.phone);
  for (const r of (queue.data ?? []) as Array<{ phone: string }>) blocked.add(r.phone);
  return blocked;
}

async function threadForGuest(
  guestId: string | null,
  phone: string | null,
): Promise<ThreadRow | null> {
  if (guestId) {
    const { data } = await db
      .from("whatsapp_threads")
      .select(THREAD_COLUMNS)
      .eq("guest_id", guestId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) return data as ThreadRow;
  }
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (!digits) return null;
  const { data } = await db
    .from("whatsapp_threads")
    .select(THREAD_COLUMNS)
    .or(`phone.eq.${digits},canonical_phone.eq.${digits}`)
    .order("last_message_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as ThreadRow | null) ?? null;
}

/* ------------------------------------------------------------------ */
/* 1. Pengingat pembayaran                                            */
/* ------------------------------------------------------------------ */

async function runPaymentReminders(nowMs: number): Promise<number> {
  const from = new Date(nowMs + PAYMENT_REMINDER_MIN_REMAINING_MS).toISOString();
  const to = new Date(nowMs + PAYMENT_REMINDER_BEFORE_MS).toISOString();
  const { data, error } = await db
    .from("bookings")
    .select(
      "id, reference_code, status, payment_status, payment_method, expires_at, check_in, check_out, total_amount, guest_id, created_at",
    )
    .eq("status", "pending")
    .eq("payment_status", "unpaid")
    .gte("expires_at", from)
    .lte("expires_at", to)
    .limit(20);
  if (error) throw new Error(`bookings: ${error.message}`);

  let sent = 0;
  for (const b of (data ?? []) as Array<
    ReminderBooking & { guest_id: string | null; created_at: string | null }
  >) {
    const { data: guest } = b.guest_id
      ? await db.from("guests").select("phone, full_name").eq("id", b.guest_id).maybeSingle()
      : { data: null };
    const thread = await threadForGuest(b.guest_id, guest?.phone ?? null);
    // Tanpa thread berarti tamu belum pernah chat: pesan bebas pasti ditolak Meta.
    if (!thread) continue;

    const { data: prior } = await db
      .from("whatsapp_messages")
      .select("id")
      .eq("thread_id", thread.id)
      .eq("direction", "out")
      .filter("metadata->>agent", "eq", PAYMENT_REMINDER_AGENT)
      .filter("metadata->>booking_id", "eq", b.id)
      .limit(1);
    // Bukti transfer / pernyataan "sudah transfer" sejak booking dibuat:
    // jangan tagih tamu lagi, kabari staf lewat push agar pembayarannya dicatat.
    let inbound = db
      .from("whatsapp_messages")
      .select("body, metadata")
      .eq("thread_id", thread.id)
      .eq("direction", "in")
      .order("sent_at", { ascending: false })
      .limit(40);
    if (b.created_at) inbound = inbound.gte("sent_at", b.created_at);
    const { data: since } = await inbound;
    const signalled = guestSignalledPayment((since ?? []) as PaymentSignalMessage[]);

    const plan = planPaymentReminder(b, nowMs, (prior ?? []).length > 0, signalled);
    if (plan === "skip") continue;
    if (plan === "staff_check") {
      await notifyStaffAction(db, {
        dedupeKey: `payment-unrecorded:${b.id}`,
        message: buildUnrecordedPaymentStaffAlert(b, guest?.full_name ?? null),
        url: `/admin/whatsapp?thread=${thread.id}`,
        relatedId: b.id,
      });
      continue;
    }

    const ok = await recordThenSend({
      threadId: thread.id,
      phone: threadPhone(thread),
      body: buildPaymentReminderMessage(b),
      metadata: { agent: PAYMENT_REMINDER_AGENT, booking_id: b.id },
    });
    if (ok) sent += 1;
  }
  return sent;
}

/* ------------------------------------------------------------------ */
/* 2. Tindak lanjut setelah harga                                     */
/* ------------------------------------------------------------------ */

async function runLeadFollowups(nowMs: number): Promise<number> {
  if (isQuietHourWIB(nowMs)) return 0;
  const { data: threads, error } = await db
    .from("whatsapp_threads")
    .select(THREAD_COLUMNS)
    .gte("last_message_at", new Date(nowMs - LEAD_FOLLOWUP_WINDOW_MS).toISOString())
    .lte("last_message_at", new Date(nowMs - LEAD_FOLLOWUP_AFTER_MS).toISOString())
    .limit(100);
  if (error) throw new Error(`threads: ${error.message}`);
  const rows = ((threads ?? []) as ThreadRow[]).filter(
    (t) => t.ai_auto !== false && threadPhone(t),
  );
  if (rows.length === 0) return 0;

  const phones = rows.map(threadPhone);
  const [blocked, statesRes, msgsRes] = await Promise.all([
    blockedPhones(phones),
    db.from("wa_booking_states").select("phone, state, slots").in("phone", phones),
    db
      .from("whatsapp_messages")
      .select("thread_id, direction, body, sent_at, metadata")
      .in(
        "thread_id",
        rows.map((t) => t.id),
      )
      .gte("sent_at", new Date(nowMs - 26 * 60 * 60_000).toISOString())
      .order("sent_at", { ascending: true })
      .limit(2000),
  ]);
  const stateByPhone = new Map<
    string,
    { state: string | null; slots: Record<string, unknown> | null }
  >();
  for (const r of (statesRes.data ?? []) as Array<{
    phone: string;
    state: string | null;
    slots: any;
  }>) {
    stateByPhone.set(r.phone, { state: r.state, slots: r.slots ?? null });
  }
  const msgsByThread = new Map<string, RetentionMessage[]>();
  for (const m of (msgsRes.data ?? []) as Array<RetentionMessage & { thread_id: string }>) {
    const list = msgsByThread.get(m.thread_id) ?? [];
    list.push({ direction: m.direction, body: m.body, sent_at: m.sent_at, metadata: m.metadata });
    msgsByThread.set(m.thread_id, list);
  }

  let sent = 0;
  for (const t of rows) {
    const phone = threadPhone(t);
    const messages = msgsByThread.get(t.id) ?? [];
    const state = stateByPhone.get(phone);
    const preliminary = planLeadFollowup({
      messages,
      nowMs,
      bookedSinceQuote: false,
      blocked: blocked.has(phone),
      aiPausedUntil: t.ai_paused_until,
      bookingState: state?.state ?? null,
    });
    if (!preliminary.send) continue;

    // Booking setelah harga (lewat web/admin, tidak terlihat di chat).
    if (t.guest_id) {
      const { data: booked } = await db
        .from("bookings")
        .select("id")
        .eq("guest_id", t.guest_id)
        .gte("created_at", preliminary.quoteAt)
        .limit(1);
      if ((booked ?? []).length > 0) continue;
    }

    const slots = state?.slots ?? {};
    const ok = await recordThenSend({
      threadId: t.id,
      phone,
      body: buildLeadFollowupMessage({
        checkIn: typeof slots.checkIn === "string" ? slots.checkIn : null,
        checkOut: typeof slots.checkOut === "string" ? slots.checkOut : null,
      }),
      metadata: { agent: LEAD_FOLLOWUP_AGENT },
    });
    if (ok) sent += 1;
  }
  return sent;
}

/* ------------------------------------------------------------------ */
/* 3 & 4. Ketersediaan (daftar tunggu, permintaan tinggi)             */
/* ------------------------------------------------------------------ */

type RoomTypeRow = {
  id: string;
  name: string;
  max_occupancy: number | null;
  capacity: number | null;
  extrabed_capacity: number | null;
};

async function loadRoomTypes(): Promise<Map<string, RoomTypeRow>> {
  const { data } = await db
    .from("room_types")
    .select("id, name, max_occupancy, capacity, extrabed_capacity")
    .eq("is_active", true);
  return new Map(((data ?? []) as RoomTypeRow[]).map((r) => [r.id, r]));
}

async function availabilityFor(
  checkIn: string,
  checkOut: string,
  types: Map<string, RoomTypeRow>,
): Promise<RoomTypeAvailability[]> {
  return (await availabilityWithTotal(checkIn, checkOut, types)).rooms;
}

/** RPC yang sama dengan bot (menghormati stop sell), plus total unit per malam. */
async function availabilityWithTotal(
  checkIn: string,
  checkOut: string,
  types: Map<string, RoomTypeRow>,
): Promise<{ rooms: RoomTypeAvailability[]; total: number }> {
  const { data, error } = await db.rpc("room_type_availability_detail", {
    p_check_in: checkIn,
    p_check_out: checkOut,
  });
  if (error) throw new Error(`availability ${checkIn}: ${error.message}`);
  const raw = (data ?? []) as Array<{ room_type_id: string; available: number; total: number }>;
  const total = raw.reduce((sum, r) => sum + Number(r.total ?? 0), 0);
  const rooms = raw.flatMap((r) => {
    const t = types.get(r.room_type_id);
    if (!t) return [];
    const base = Number(t.max_occupancy ?? t.capacity ?? 1) || 1;
    return [
      {
        name: t.name,
        available: Math.max(0, Number(r.available ?? 0)),
        maxGuestsPerRoom: base + Math.max(0, Number(t.extrabed_capacity ?? 0)),
      },
    ];
  });
  return { rooms, total };
}

function nextDayIso(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function runWaitlist(
  nowMs: number,
  types: Map<string, RoomTypeRow>,
): Promise<{ notified: number; dropped: number }> {
  const { data: threads, error } = await db
    .from("whatsapp_threads")
    .select(THREAD_COLUMNS)
    .neq("tags", "{}")
    .not("tags", "is", null)
    .limit(500);
  if (error) throw new Error(`waitlist threads: ${error.message}`);
  const today = todayWIB();
  const quiet = isQuietHourWIB(nowMs);
  const cache = new Map<string, RoomTypeAvailability[]>();
  let notified = 0;
  let dropped = 0;

  for (const t of (threads ?? []) as ThreadRow[]) {
    const checks: WaitlistCheck[] = [];
    for (const tag of t.tags ?? []) {
      if (!tag.startsWith(`${WAITLIST_TAG_PREFIX} `)) continue;
      const entry = parseWaitlistTag(tag);
      if (!entry) continue;
      const key = `${entry.checkIn}|${entry.checkOut}`;
      if (!cache.has(key))
        cache.set(key, await availabilityFor(entry.checkIn, entry.checkOut, types));
      checks.push({ tag, entry, availability: cache.get(key) ?? [] });
    }
    if (checks.length === 0) continue;

    let tags = [...(t.tags ?? [])];
    for (const action of planWaitlist(checks, today)) {
      if (action.kind === "drop") {
        tags = tags.filter((x) => x !== action.tag);
        dropped += 1;
        continue;
      }
      // Kabar kamar kosong menunggu pagi; kamar tetap dicek ulang saat itu.
      if (quiet) continue;

      const phone = threadPhone(t);
      const withinWindow =
        !!t.last_message_at && nowMs - Date.parse(t.last_message_at) < LEAD_FOLLOWUP_WINDOW_MS;
      const ok =
        withinWindow &&
        guestWhatsAppAvailable() &&
        (await recordThenSend({
          threadId: t.id,
          phone,
          body: buildWaitlistOpenMessage(action.entry, action.open),
          metadata: { agent: "waitlist-open" },
        }));
      if (!ok) {
        // Di luar jendela 24 jam Meta: staf yang menghubungi tamu.
        const rooms = action.open.map((r) => `${r.name} ${r.available}`).join(", ");
        await notifyStaffAction(db, {
          dedupeKey: `waitlist:${t.id}:${action.entry.checkIn}:${action.entry.checkOut}`,
          message:
            `🔔 DAFTAR TUNGGU — kamar kosong\n` +
            `Tanggal: ${formatStayEcho(action.entry.checkIn, action.entry.checkOut)}\n` +
            `Kamar: ${rooms}\n` +
            `Tamu: ${phone}${action.entry.guests > 0 ? ` (${action.entry.guests} tamu)` : ""}\n` +
            "Tamu belum chat dalam 24 jam, jadi bot tidak bisa mengabari. Mohon hubungi tamu.",
          url: `/admin/whatsapp?thread=${t.id}`,
          relatedId: t.id,
        });
      }
      tags = markWaitlistNotified(tags, action.tag);
      notified += 1;
    }
    if (tags.join("\n") !== (t.tags ?? []).join("\n")) {
      await db.from("whatsapp_threads").update({ tags }).eq("id", t.id);
    }
  }
  return { notified, dropped };
}

async function runDemandAlerts(nowMs: number, types: Map<string, RoomTypeRow>): Promise<number> {
  const since = new Date(nowMs - DEMAND_LOOKBACK_MS).toISOString();
  const [{ data: states }, { data: managers }] = await Promise.all([
    db
      .from("wa_booking_states")
      .select("phone, slots, topic_updated_at")
      .gte("topic_updated_at", since)
      .limit(1000),
    db.from("property_managers").select("phone"),
  ]);
  const staff = new Set(
    ((managers ?? []) as Array<{ phone: string | null }>).map((m) =>
      String(m.phone ?? "").replace(/\D/g, ""),
    ),
  );
  const stays: AskedStay[] = [];
  for (const s of (states ?? []) as Array<{
    phone: string;
    slots: any;
    topic_updated_at: string;
  }>) {
    if (staff.has(String(s.phone).replace(/\D/g, ""))) continue;
    const ci = s.slots?.checkIn;
    const co = s.slots?.checkOut;
    if (typeof ci !== "string" || typeof co !== "string") continue;
    stays.push({ phone: s.phone, checkIn: ci, checkOut: co, askedAt: s.topic_updated_at });
  }
  const today = todayWIB();
  const demand = countDemandByNight(stays, nowMs, today);
  const availabilityByNight = new Map<string, { available: number; total: number }>();
  for (const [night, guests] of demand) {
    if (guests < DEMAND_MIN_GUESTS) continue;
    const { rooms, total } = await availabilityWithTotal(night, nextDayIso(night), types);
    availabilityByNight.set(night, {
      available: rooms.reduce((sum, r) => sum + r.available, 0),
      total,
    });
  }

  let pushed = 0;
  for (const alert of planDemandAlerts(demand, availabilityByNight)) {
    const ok = await notifyStaffAction(db, {
      dedupeKey: `high_demand:${alert.night}`,
      message: buildDemandAlertMessage(alert, fmtDateID),
      url: "/admin/pricing-calendar",
    });
    if (ok) pushed += 1;
  }
  return pushed;
}

/* ------------------------------------------------------------------ */

async function phase<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.error(`[guest-retention] ${label} gagal:`, e instanceof Error ? e.message : e);
    return fallback;
  }
}

async function handle(): Promise<Response> {
  const nowMs = Date.now();
  const reminders = await phase("payment", () => runPaymentReminders(nowMs), 0);
  const followups = await phase("followup", () => runLeadFollowups(nowMs), 0);
  const types = await phase("room_types", loadRoomTypes, new Map<string, RoomTypeRow>());
  const waitlist = await phase("waitlist", () => runWaitlist(nowMs, types), {
    notified: 0,
    dropped: 0,
  });
  const demand = await phase("demand", () => runDemandAlerts(nowMs, types), 0);

  const summary = { ok: true, reminders, followups, waitlist, demand };
  if (reminders || followups || waitlist.notified || waitlist.dropped || demand) {
    console.info("[guest-retention]", JSON.stringify(summary));
  }
  return Response.json(summary);
}

export const Route = createFileRoute("/api/cron/guest-retention")({
  server: {
    handlers: {
      GET: async () => handle(),
      POST: async () => handle(),
    },
  },
});
