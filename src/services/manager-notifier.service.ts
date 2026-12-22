/**
 * Manager Notifier Service.
 *
 * Bertugas mengirim notifikasi WhatsApp ke manager/super admin untuk
 * tiga jenis event operasional:
 *   1. Booking baru     → semua manager aktif
 *   2. Bukti transfer   → super admin saja
 *   3. Komplain tamu    → semua manager aktif
 *
 * Semua pengiriman dicatat ke `notification_logs` (status, attempts, error)
 * dengan `dedupe_key` unik untuk mencegah pengiriman ganda.
 *
 * Booking baru ditunggu pemanggil lewat `awaitNotifyNewBooking` (batas waktu)
 * supaya Worker tidak memutus kirim. Event lain boleh tetap fire-and-forget.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fmtDateID } from "@/lib/date";
import { formatPaymentProofSummary } from "./payment-proof-match";
import type { PaymentProofResult } from "./payment-proof.service";
import { findNotificationThreadId } from "./notification-thread-resolver";
import { metaCustomerWindowClosed } from "./wa-outbound-attachment";
import { isMetaConfigured, sendMetaTemplateMessage } from "./whatsapp-meta.service";
import { sendWhatsAppMessage } from "./whatsapp.service";
import {
  STAFF_ALERT_MAX_ATTEMPTS,
  STAFF_BOOKING_ALERT_TIMEOUT_MS,
  buildGenericStaffTemplateParams,
  buildStaffBookingAlert,
  buildStaffPushFromMessage,
  deliverStaffAlertWithTemplateFallback,
  deliverStaffBookingMessage,
  isCutOffPendingLog,
  resolveStaffAlertTemplate,
  resolveStaffBookingTemplate,
  staffAlertDedupeKey,
  staffAlertWhatsAppEnabled,
  type StaffAlertAttemptNote,
} from "./staff-booking-alert";

type Db = SupabaseClient<any, any, any>;

interface ManagerContact {
  id: string;
  name: string;
  phone: string;
  role: string;
}

type Channel = "wa";

/** A notification_logs row left `pending` longer than this is treated as failed and retried. */
export const PENDING_STALE_MS = 10 * 60 * 1000;

/** Backoff before attempts 1..3. Tests may replace entries to avoid sleeping. */
export const STAFF_NOTIFY_RETRY_DELAYS_MS = [0, 1000, 2000, 4000];

export function isRetryablePendingLog(
  row: { status?: string | null; created_at?: string | null } | null | undefined,
  now = Date.now(),
): boolean {
  if (!row || row.status !== "pending") return false;
  const created = Date.parse(row.created_at ?? "");
  if (!Number.isFinite(created)) return true;
  return now - created > PENDING_STALE_MS;
}

async function getWaToken(db: Db): Promise<string | null> {
  const { data } = await db
    .from("properties")
    .select("wpp_token")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data?.wpp_token as string | null) ?? null;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

async function getActiveManagers(db: Db, role?: string): Promise<ManagerContact[]> {
  // TODO: Jangan mulai menghormati property_managers.is_muted. Pengelola yang
  // di-mute (mis. Bu Titik, booking_manager) tetap harus menerima alert
  // operasional, termasuk booking baru.
  let query = db.from("property_managers").select("id, name, phone, role, is_active");

  if (role) query = query.eq("role", role);
  let { data, error } = await query;

  if (error && (error.code === "PGRST106" || String(error.message).includes("is_active"))) {
    console.warn("[ManagerNotifier] Failed with is_active, falling back");
    let fallbackQuery = db.from("property_managers").select("id, name, phone, role");
    if (role) fallbackQuery = fallbackQuery.eq("role", role);
    const fallback = await fallbackQuery;
    data = fallback.data as any;
    error = fallback.error;
  }

  if (error) {
    console.error("[ManagerNotifier] Gagal memuat manager:", error.message);
    return [];
  }

  // Filter active managers in JS
  return (data ?? []).filter((m: any) => m.is_active !== false) as ManagerContact[];
}

interface SendOptions {
  eventType:
    | "new_booking"
    | "booking_expired"
    | "booking_updated"
    | "payment_proof"
    | "complaint"
    | "new_session"
    | "new_message"
    | "bot_loop"
    | "zombie_timeout"
    | "booking_stuck"
    | "rpc_failure"
    | "ai_credit_low"
    | "booking_write_failed"
    | "booking_change_request"
    | "admin_handoff";
  recipient: ManagerContact;
  message: string;
  fileUrl?: string;
  dedupeKey: string;
  relatedId?: string | null;
  /** Channel this delivery targets — affects log row + dedupe scoping. */
  channel: Channel;
  /**
   * Bila diisi, alert booking baru dikirim sebagai template Utility,
   * bukan teks bebas. `message` tetap disimpan di notification_logs.
   */
  staffTemplate?: {
    name: string;
    languageCode: string;
    bodyParams: string[];
  };
  /**
   * Dipanggil setelah tiap kiriman Meta (teks bebas, lalu template bila ada)
   * supaya `notification_logs` mencatat kedua percobaan.
   */
  onAttempt?: (note: StaffAlertAttemptNote) => Promise<void> | void;
}

type WaDeliverResult = {
  ok: boolean;
  error?: string;
  messageId?: string | null;
  /** Jumlah kiriman Meta di dalam panggilan ini (teks dan/atau template). */
  attempts?: number;
  /** Fallback template sudah selesai; jangan ulangi pasangan yang sama. */
  stopRetry?: boolean;
};

type WaDeliver = (opts: SendOptions, waToken: string | null) => Promise<WaDeliverResult>;

/**
 * Kirim pesan WhatsApp ke satu manager, dengan retry 3x backoff.
 * `notification_logs` di-dedupe per (channel, dedupe_key).
 * Baris `pending` yang lebih tua dari 10 menit dianggap gagal dan dicoba lagi.
 * Mengembalikan true hanya jika pengiriman kali ini benar-benar sukses.
 */
export async function sendWithRetry(
  db: Db,
  waToken: string | null,
  opts: SendOptions,
  deliver: WaDeliver = dispatchByChannel,
): Promise<boolean> {
  const { data: existing } = await db
    .from("notification_logs")
    .select("id, status, created_at, attempts")
    .eq("dedupe_key", opts.dedupeKey)
    .eq("channel", opts.channel)
    .maybeSingle();

  if (existing) {
    const status = (existing as any).status as string;
    if (status === "sent" || status === "delivered" || status === "read") {
      console.info(`[ManagerNotifier] Skip — sudah terkirim: ${opts.dedupeKey}`);
      return false;
    }
    if (status === "pending") {
      const cutOff = isCutOffPendingLog(existing as any);
      const stale = isRetryablePendingLog(existing as any);
      if (!cutOff && !stale) {
        console.info(`[ManagerNotifier] Skip — sedang pending: ${opts.dedupeKey}`);
        return false;
      }
      console.info(
        `[ManagerNotifier] ${cutOff ? "Pending 0 attempt terputus" : "Pending >10 menit"}, dicoba ulang: ${opts.dedupeKey}`,
      );
    }
    if (status === "failed") {
      // Sudah dicoba 3x dan gagal dalam window ini (WhatsApp gateway down?).
      // Biarkan window berikutnya yang retry agar tidak spam tiap menit.
      console.info(`[ManagerNotifier] Skip — gagal di window ini, tunggu window berikutnya: ${opts.dedupeKey}`);
      return false;
    }
  }

  let logId: string | null = (existing as any)?.id ?? null;
  if (!logId) {
    const { data: inserted, error: insErr } = await db
      .from("notification_logs")
      .insert({
        event_type: opts.eventType,
        recipient_phone: opts.recipient.phone,
        recipient_role: opts.recipient.role,
        message: opts.message,
        attachment_url: opts.fileUrl ?? null,
        status: "pending",
        attempts: 0,
        dedupe_key: opts.dedupeKey,
        related_id: opts.relatedId ?? null,
        channel: opts.channel,
      })
      .select("id")
      .single();
    if (insErr || !inserted) {
      const { data: again } = await db
        .from("notification_logs")
        .select("id")
        .eq("dedupe_key", opts.dedupeKey)
        .eq("channel", opts.channel)
        .maybeSingle();
      logId = (again as any)?.id ?? null;
      if (!logId) {
        console.error("[ManagerNotifier] Gagal insert log:", insErr?.message);
        return false;
      }
    } else {
      logId = inserted.id as string;
    }
  }

  let lastError = "";
  let totalAttempts = 0;

  const recordAttempt = async (note: StaffAlertAttemptNote) => {
    await db
      .from("notification_logs")
      .update({
        attempts: note.attempt,
        error: note.ok ? null : note.error,
        ...(note.ok && note.messageId
          ? {
              status: "sent",
              sent_at: new Date().toISOString(),
              provider_message_id: note.messageId,
              error: null,
            }
          : {}),
      })
      .eq("id", logId);
  };

  for (let attempt = 1; attempt <= STAFF_ALERT_MAX_ATTEMPTS; attempt++) {
    const delay = STAFF_NOTIFY_RETRY_DELAYS_MS[attempt - 1] ?? 0;
    if (delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
    const result = await deliver({ ...opts, onAttempt: recordAttempt }, waToken);
    const step = result.attempts && result.attempts > 0 ? result.attempts : 1;
    totalAttempts += step;
    const wamid = result.messageId?.trim() ?? "";

    if (result.ok && wamid) {
      await db
        .from("notification_logs")
        .update({
          status: "sent",
          attempts: totalAttempts,
          sent_at: new Date().toISOString(),
          error: null,
          provider_message_id: wamid,
        })
        .eq("id", logId);
      console.info(
        `[ManagerNotifier] Terkirim ke ${opts.recipient.name} via ${opts.channel} (attempt ${totalAttempts})`,
      );
      return true;
    }
    lastError = result.ok
      ? result.error?.trim() || "Meta tidak mengembalikan id pesan"
      : result.error ?? "unknown error";
    console.warn(
      `[ManagerNotifier] Gagal kirim ke ${opts.recipient.name} via ${opts.channel} (attempt ${totalAttempts}): ${lastError}`,
    );
    if (result.stopRetry) break;
  }

  await db
    .from("notification_logs")
    .update({
      status: "failed",
      attempts: totalAttempts || STAFF_ALERT_MAX_ATTEMPTS,
      error: lastError,
    })
    .eq("id", logId);
  return false;
}

function acceptedMetaResult(result: {
  ok: boolean;
  error?: string | null;
  messageId?: string | null;
  attempts?: number;
  stopRetry?: boolean;
}): WaDeliverResult {
  const extra = { attempts: result.attempts, stopRetry: result.stopRetry };
  if (!result.ok) return { ok: false, error: result.error ?? undefined, messageId: result.messageId ?? null, ...extra };
  const messageId = result.messageId?.trim() ?? "";
  if (!messageId) return { ok: false, error: "Meta tidak mengembalikan id pesan", ...extra };
  return { ok: true, messageId, ...extra };
}

/**
 * Jendela 24 jam diketahui tertutup hanya bila ada pesan masuk staf dan
 * usianya sudah lewat. Tidak ada thread atau lookup gagal → belum diketahui,
 * jadi teks bebas tetap dicoba dulu.
 */
async function isStaffCustomerWindowClosed(phone: string): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const threadId = await findNotificationThreadId(supabaseAdmin as never, phone);
    if (!threadId) return false;
    const { data, error } = await supabaseAdmin
      .from("whatsapp_messages")
      .select("sent_at")
      .eq("thread_id", threadId)
      .eq("direction", "in")
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.sent_at) return false;
    return metaCustomerWindowClosed(String(data.sent_at));
  } catch (error) {
    console.warn(
      "[ManagerNotifier] cek jendela 24 jam gagal:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

/**
 * Template untuk satu kiriman staf: template khusus event bila ada, kalau
 * tidak template handoff generik (`WHATSAPP_STAFF_HANDOFF_TEMPLATE_NAME`).
 * Teks bebas ke staf ditolak Meta di luar jendela 24 jam (131047/131026):
 * 32 dari 32 alert WA staf gagal karena itu (Nov–Des 2026).
 */
export function resolveDeliveryTemplate(
  opts: Pick<SendOptions, "message" | "staffTemplate">,
  env: Record<string, string | undefined> = process.env,
): { name: string; lang: string; bodyParams: string[] } | null {
  if (opts.staffTemplate) {
    return {
      name: opts.staffTemplate.name,
      lang: opts.staffTemplate.languageCode,
      bodyParams: opts.staffTemplate.bodyParams,
    };
  }
  const generic = resolveStaffHandoffTemplate(env);
  if (!generic) return null;
  return { name: generic.name, lang: generic.lang, bodyParams: buildGenericStaffTemplateParams(opts.message) };
}

async function dispatchByChannel(opts: SendOptions, _waToken: string | null): Promise<WaDeliverResult> {
  if (!isMetaConfigured()) return { ok: false, error: "WhatsApp Business belum terhubung" };

  // Template booking terstruktur: kedua sisi mengirim lewat deliverStaffBookingMessage.
  if (opts.staffTemplate) {
    const sent = await deliverStaffBookingMessage(
      {
        phone: opts.recipient.phone,
        message: opts.message,
        fileUrl: opts.fileUrl,
        template: {
          name: opts.staffTemplate.name,
          lang: opts.staffTemplate.languageCode,
          bodyParams: opts.staffTemplate.bodyParams,
        },
      },
      {
        sendTemplate: sendMetaTemplateMessage,
        sendText: (phone, message, fileUrl) => sendWhatsAppMessage("", phone, message, fileUrl),
      },
    );
    return acceptedMetaResult(sent);
  }

  // Template handoff main (template dulu) bila env itu di-set.
  const handoff = resolveDeliveryTemplate(opts);
  if (handoff) {
    const sent = await deliverStaffBookingMessage(
      {
        phone: opts.recipient.phone,
        message: opts.message,
        fileUrl: undefined,
        template: handoff,
      },
      {
        sendTemplate: sendMetaTemplateMessage,
        sendText: (phone, message, fileUrl) => sendWhatsAppMessage("", phone, message, fileUrl),
      },
    );
    return acceptedMetaResult(sent);
  }

  // Tanpa template handoff: teks bebas dulu, lalu sekali template staff_alert (PR).
  const template = resolveStaffAlertTemplate();
  const windowClosed = await isStaffCustomerWindowClosed(opts.recipient.phone);
  const sent = await deliverStaffAlertWithTemplateFallback(
    {
      phone: opts.recipient.phone,
      message: opts.message,
      fileUrl: opts.fileUrl,
      windowClosed,
      template,
    },
    {
      sendTemplate: sendMetaTemplateMessage,
      sendText: (phone, message, fileUrl) => sendWhatsAppMessage("", phone, message, fileUrl),
      onAttempt: opts.onAttempt,
    },
  );
  return acceptedMetaResult(sent);
}

export { staffAlertWhatsAppEnabled };

/**
 * Alert kesehatan bot ke super admin: push sekali per `dedupeBase` saat WA
 * mati, atau WA per admin (dedupe `waKeyFor`) saat WA hidup.
 * True bila ada yang benar-benar dikirim kali ini.
 */
async function alertSuperAdmins(
  db: Db,
  waToken: string | null,
  superAdmins: ManagerContact[],
  opts: {
    eventType: SendOptions["eventType"];
    message: string;
    relatedId?: string | null;
    dedupeBase: string;
    waKeyFor: (admin: ManagerContact) => string;
    url?: string | null;
  },
): Promise<boolean> {
  if (!staffAlertWhatsAppEnabled()) {
    return enqueueStaffPushOnce(db, {
      eventType: opts.eventType,
      dedupeKey: opts.dedupeBase,
      message: opts.message,
      url: opts.url ?? null,
      relatedId: opts.relatedId ?? null,
    });
  }
  const results = await Promise.all(
    superAdmins
      .filter((admin) => !!admin.phone)
      .map((admin) =>
        sendWithRetry(db, waToken, {
          eventType: opts.eventType,
          message: opts.message,
          relatedId: opts.relatedId ?? null,
          recipient: admin,
          channel: "wa",
          dedupeKey: opts.waKeyFor(admin),
        }),
      ),
  );
  return results.some(Boolean);
}

/**
 * Fan-out WhatsApp ke setiap manager yang punya nomor.
 * `dedupeKey` unik per (event, manager).
 */
async function fanOut(
  db: Db,
  waToken: string | null,
  managers: ManagerContact[],
  base: Omit<SendOptions, "channel" | "recipient" | "dedupeKey"> & {
    dedupeKeyFor: (m: ManagerContact) => string;
    /**
     * Push aplikasi staf, sekali per event (bukan per manager). Push tidak
     * terikat jendela 24 jam Meta — saluran yang tetap sampai saat WA gagal.
     * Kosongkan untuk event yang sudah mengirim push sendiri.
     */
    push?: { dedupeKey: string; url?: string | null };
  },
): Promise<void> {
  if (base.push) {
    await enqueueStaffPushOnce(db, {
      eventType: base.eventType,
      dedupeKey: base.push.dedupeKey,
      message: base.message,
      url: base.push.url ?? null,
      relatedId: base.relatedId ?? null,
    });
  }
  // Alert WA staf mati: push di atas (atau push milik pemanggil) satu-satunya saluran.
  if (!staffAlertWhatsAppEnabled()) return;

  const tasks: Promise<boolean>[] = [];
  for (const m of managers) {
    if (!m.phone) continue;
    tasks.push(
      sendWithRetry(db, waToken, {
        eventType: base.eventType,
        message: base.message,
        fileUrl: base.fileUrl,
        relatedId: base.relatedId,
        staffTemplate: base.staffTemplate,
        recipient: m,
        channel: "wa",
        dedupeKey: base.dedupeKeyFor(m),
      }),
    );
  }
  await Promise.all(tasks);
}

/**
 * Push staf "perlu tindakan" dari fitur lain (daftar tunggu, permintaan tinggi).
 * Sekali per `dedupeKey`. Memakai event `admin_handoff` karena kolom
 * `notification_logs.event_type` dibatasi CHECK constraint.
 */
export async function notifyStaffAction(
  db: Db,
  input: { dedupeKey: string; message: string; url?: string | null; relatedId?: string | null },
): Promise<boolean> {
  return enqueueStaffPushOnce(db, {
    eventType: "admin_handoff",
    dedupeKey: input.dedupeKey,
    message: input.message,
    url: input.url ?? "/admin/notifications",
    relatedId: input.relatedId ?? null,
  });
}

const RELATED_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Push staf sekali per `dedupeKey` (klaim lewat indeks unik
 * notification_logs(channel, dedupe_key)). Tidak pernah throw.
 */
async function enqueueStaffPushOnce(
  db: Db,
  input: {
    eventType: SendOptions["eventType"];
    dedupeKey: string;
    message: string;
    url: string | null;
    relatedId: string | null;
  },
): Promise<boolean> {
  try {
    const dedupeKey = `push:${input.dedupeKey}`;
    const claim = await db
      .from("notification_logs")
      .insert({
        event_type: input.eventType,
        recipient_phone: "staff-push",
        recipient_role: "staff",
        message: input.message,
        status: "sent",
        attempts: 1,
        dedupe_key: dedupeKey,
        related_id: input.relatedId && RELATED_UUID_RE.test(input.relatedId) ? input.relatedId : null,
        channel: "push",
        sent_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (claim.error) {
      const msg = String((claim.error as { message?: string }).message ?? claim.error);
      if (/duplicate|unique|23505/i.test(msg)) return false; // sudah dipush
      console.warn("[ManagerNotifier] log push staf gagal (push tetap dicoba):", msg);
    }
    const push = buildStaffPushFromMessage(input.message);
    const { error } = await db.rpc("enqueue_staff_push", {
      p_payload: {
        kind: input.eventType,
        title: push.title,
        body: push.body,
        url: input.url ?? "/admin/notifications",
      },
    });
    if (error) {
      console.warn(`[ManagerNotifier] enqueue_staff_push ${input.eventType}:`, error.message ?? error);
      return false;
    }
    return true;
  } catch (e) {
    console.warn("[ManagerNotifier] push staf error (non-fatal):", e);
    return false;
  }
}

function formatRupiah(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "Rp 0";
  return "Rp " + num.toLocaleString("id-ID");
}

function sourceLabel(source: string | null | undefined): string {
  switch (source) {
    case "direct":
      return "Direct booking";
    case "whatsapp":
      return "WhatsApp";
    case "website":
      return "Website";
    case "walk_in":
      return "Walk-in";
    case "ota":
      return "OTA import";
    case "manual":
      return "Admin booking";
    default:
      return source || "Direct booking";
  }
}

function summarizeBookingRooms(bookingRooms: any[] | null | undefined): string {
  const counts = new Map<string, number>();

  for (const br of bookingRooms ?? []) {
    const roomType = Array.isArray(br?.room_types) ? br.room_types[0] : br?.room_types;
    const name = String(roomType?.name ?? "Kamar").trim() || "Kamar";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  if (counts.size === 0) return "Kamar belum ditentukan";

  return Array.from(counts.entries())
    .map(([name, count]) => `${name} × ${count} kamar`)
    .join(", ");
}

/* ------------------------------------------------------------------ */
/* 1. New Booking                                                     */
/* ------------------------------------------------------------------ */

export async function notifyNewBooking(db: Db, bookingId: string): Promise<void> {
  try {
    const { data: booking, error } = await db
      .from("bookings")
      .select(
        "id, reference_code, check_in, check_out, nights, total_amount, paid_amount, payment_status, payment_method, guest_id, guests(full_name), booking_rooms(room_type_id, room_types(name))",
      )
      .eq("id", bookingId)
      .maybeSingle();

    if (error || !booking) {
      console.error("[ManagerNotifier] Booking tidak ditemukan:", bookingId, error?.message);
      return;
    }

    const b = booking as any;
    const guest = Array.isArray(b.guests) ? b.guests[0] : b.guests;
    const alert = buildStaffBookingAlert({
      referenceCode: b.reference_code,
      bookingId: b.id,
      guestName: guest?.full_name,
      rooms: b.booking_rooms,
      checkIn: b.check_in,
      checkOut: b.check_out,
      nights: b.nights,
      totalAmount: b.total_amount,
      paidAmount: b.paid_amount,
      paymentStatus: b.payment_status,
      paymentMethod: b.payment_method,
    });
    const template = resolveStaffBookingTemplate();

    const waToken = await getWaToken(db);
    const managers = (await getActiveManagers(db)).filter((m) => !!m.phone);
    if (managers.length === 0 && staffAlertWhatsAppEnabled()) {
      console.info("[ManagerNotifier] Belum ada nomor WA pengelola aktif untuk notifikasi booking baru");
      return;
    }

    await fanOut(db, waToken, managers, {
      eventType: "new_booking",
      message: alert.message,
      relatedId: b.id,
      staffTemplate: template
        ? { name: template.name, languageCode: template.lang, bodyParams: alert.params }
        : undefined,
      dedupeKeyFor: (m) => staffAlertDedupeKey(b.id, m.id),
      push: { dedupeKey: `new_booking:${b.id}`, url: "/admin/bookings" },
    });
  } catch (e) {
    console.error("[ManagerNotifier] notifyNewBooking error:", e);
  }
}

/**
 * Tunggu alert booking baru. Timeout dan error tidak melempar, supaya
 * simpan booking tetap berhasil. Dedupe tetap di `notifyNewBooking`.
 */
export async function awaitNotifyNewBooking(
  db: Db,
  bookingId: string,
  opts?: { timeoutMs?: number; notify?: (db: Db, bookingId: string) => Promise<void> },
): Promise<void> {
  const timeoutMs = opts?.timeoutMs ?? STAFF_BOOKING_ALERT_TIMEOUT_MS;
  const notify = opts?.notify ?? notifyNewBooking;
  const work = Promise.resolve()
    .then(() => notify(db, bookingId))
    .catch((err) => {
      console.error(
        `[ManagerNotifier] notifyNewBooking gagal booking=${bookingId.slice(0, 8)}:`,
        err instanceof Error ? err.message : err,
      );
    });

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      work.then(() => "done" as const),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
      }),
    ]);
    if (result === "timeout") {
      console.warn(`[ManagerNotifier] notifyNewBooking timeout ${timeoutMs}ms booking=${bookingId.slice(0, 8)}`);
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* 1a. Booking Expired                                                */
/* ------------------------------------------------------------------ */

/**
 * Notifikasi ke manajemen ketika booking kedaluwarsa (batas bayar 1 jam
 * terlewat). Dipanggil fire-and-forget oleh cron `expire-bookings`.
 * Dedupe per booking id sehingga satu booking hanya memicu satu notif.
 */
/** Penutup notifikasi booking kedaluwarsa. Tamu yang sudah transfer tidak boleh disebut "tanpa pembayaran". */
export function expiredBookingClosingNote(paymentSignalled: boolean): string {
  return paymentSignalled
    ? "⚠️ Tamu sudah mengirim bukti / menyatakan sudah transfer sebelum batas waktu, tetapi pembayarannya belum dicatat. " +
        "Cek mutasi rekening dulu. Bila dana masuk, aktifkan kembali booking ini dan jangan menagih tamu lagi."
    : "Batas waktu pembayaran (1 jam) terlewat tanpa pembayaran. Kamar otomatis kembali tersedia. " +
        "Follow up tamu bila masih berminat.";
}

/**
 * Baca saja: adakah lampiran bukti / pernyataan transfer dari tamu sejak
 * booking dibuat. `unknown` membuat cron menahan booking (fail closed).
 */
export async function checkGuestPaymentSignalSince(
  db: Db,
  guestId: string | null,
  phone: string | null,
  since: string | null,
): Promise<"none" | "signalled" | "unknown"> {
  try {
    const digits = String(phone ?? "").replace(/\D/g, "");
    if (!guestId && !digits) return "none";
    const { guestSignalledPayment } = await import("./guest-retention.service");
    let threads = (db as any).from("whatsapp_threads").select("id").limit(3);
    if (guestId && digits) threads = threads.or(`guest_id.eq.${guestId},phone.eq.${digits},canonical_phone.eq.${digits}`);
    else if (guestId) threads = threads.eq("guest_id", guestId);
    else threads = threads.or(`phone.eq.${digits},canonical_phone.eq.${digits}`);
    const { data: rows, error: threadError } = await threads;
    if (threadError) throw new Error(threadError.message);
    const ids = ((rows ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (ids.length === 0) return "none";
    let inbound = (db as any)
      .from("whatsapp_messages")
      .select("body, metadata")
      .in("thread_id", ids)
      .eq("direction", "in")
      .order("sent_at", { ascending: false })
      .limit(40);
    if (since) inbound = inbound.gte("sent_at", since);
    const { data: msgs, error: messageError } = await inbound;
    if (messageError) throw new Error(messageError.message);
    return guestSignalledPayment((msgs ?? []) as Array<{ body: string | null; metadata: Record<string, unknown> | null }>)
      ? "signalled"
      : "none";
  } catch (e) {
    console.warn("[ManagerNotifier] cek sinyal pembayaran gagal:", e instanceof Error ? e.message : e);
    return "unknown";
  }
}

export async function notifyBookingExpired(db: Db, bookingId: string): Promise<void> {
  try {
    const { data: booking, error } = await db
      .from("bookings")
      .select(
        "id, reference_code, check_in, check_out, nights, total_amount, source, created_at, guest_id, guests(full_name, phone), booking_rooms(room_type_id, room_types(name))",
      )
      .eq("id", bookingId)
      .maybeSingle();

    if (error || !booking) {
      console.warn("[ManagerNotifier] booking expired tidak ditemukan:", bookingId, error?.message);
      return;
    }

    const b = booking as any;
    const guestName = b.guests?.full_name ?? "Tamu";
    const guestPhone = b.guests?.phone ? ` (${b.guests.phone})` : "";
    const roomName = summarizeBookingRooms(b.booking_rooms);
    const paymentSignal = await checkGuestPaymentSignalSince(
      db,
      b.guest_id ?? null,
      b.guests?.phone ?? null,
      b.created_at ?? null,
    );
    const message =
      "⌛ BOOKING EXPIRED\n\n" +
      `Tamu: ${guestName}${guestPhone}\n` +
      `Kamar: ${roomName}\n` +
      `Check-in: ${fmtDateID(b.check_in)}\n` +
      `Check-out: ${fmtDateID(b.check_out)}\n` +
      `Total: ${formatRupiah(b.total_amount)}\n` +
      `Sumber: ${sourceLabel(b.source)}\n\n` +
      `Kode Booking:\n${b.reference_code ?? b.id}\n\n` +
      expiredBookingClosingNote(paymentSignal === "signalled");

    const waToken = await getWaToken(db);
    const managers = (await getActiveManagers(db)).filter((m) => !!m.phone);
    if (managers.length > 0 || !staffAlertWhatsAppEnabled()) {
      await fanOut(db, waToken, managers, {
        eventType: "booking_expired",
        message,
        relatedId: b.id,
        dedupeKeyFor: (m) => `booking_expired:${b.id}:${m.id}`,
        push: { dedupeKey: `booking_expired:${b.id}`, url: "/admin/bookings" },
      });
    }
  } catch (e) {
    console.warn("[ManagerNotifier] notifyBookingExpired error (non-fatal):", e);
  }
}



/* ------------------------------------------------------------------ */
/* 1b. Booking Updated                                                */
/* ------------------------------------------------------------------ */

export interface BookingSnapshot {
  checkIn: string | null;
  checkOut: string | null;
  adults: number | null;
  children: number | null;
  /** Daftar label kamar (mis. "Deluxe 101") atau room type bila nomor kosong. */
  rooms: string[];
}

/**
 * Ambil snapshot field yang dipantau untuk diff alert booking_updated.
 * Caller dipanggil 2x: sebelum & sesudah mutasi.
 */
export async function snapshotBookingForDiff(db: Db, bookingId: string): Promise<BookingSnapshot | null> {
  const { data, error } = await db
    .from("bookings")
    .select("check_in, check_out, adults, children, booking_rooms(rooms(number), room_types(name))")
    .eq("id", bookingId)
    .maybeSingle();
  if (error || !data) return null;
  const b = data as any;
  const rooms: string[] = (b.booking_rooms ?? []).map((br: any) => {
    const room = Array.isArray(br.rooms) ? br.rooms[0] : br.rooms;
    const rt = Array.isArray(br.room_types) ? br.room_types[0] : br.room_types;
    const number = room?.number ?? null;
    const typeName = rt?.name ?? null;
    if (number && typeName) return `${typeName} ${number}`;
    return number ?? typeName ?? "Kamar";
  });
  rooms.sort();
  return {
    checkIn: b.check_in ?? null,
    checkOut: b.check_out ?? null,
    adults: typeof b.adults === "number" ? b.adults : null,
    children: typeof b.children === "number" ? b.children : null,
    rooms,
  };
}

function diffArrays(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true;
  return false;
}

function shortHash(s: string): string {
  // FNV-1a 32-bit, cukup untuk dedupe.
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(36);
}

export async function notifyBookingUpdated(
  db: Db,
  bookingId: string,
  before: BookingSnapshot | null,
  after: BookingSnapshot | null,
  actor: string,
): Promise<void> {
  try {
    if (!before || !after) return;

    const lines: string[] = [];
    if (before.checkIn !== after.checkIn || before.checkOut !== after.checkOut) {
      lines.push(
        `• Check-in: ${before.checkIn ? fmtDateID(before.checkIn) : "-"} → ${after.checkIn ? fmtDateID(after.checkIn) : "-"}`,
      );
      lines.push(
        `• Check-out: ${before.checkOut ? fmtDateID(before.checkOut) : "-"} → ${after.checkOut ? fmtDateID(after.checkOut) : "-"}`,
      );
    }
    if (before.adults !== after.adults || before.children !== after.children) {
      lines.push(
        `• Tamu: ${before.adults ?? "-"} dewasa / ${before.children ?? 0} anak → ${after.adults ?? "-"} dewasa / ${after.children ?? 0} anak`,
      );
    }
    if (diffArrays(before.rooms, after.rooms)) {
      lines.push(`• Kamar: ${before.rooms.join(", ") || "-"} → ${after.rooms.join(", ") || "-"}`);
    }

    if (lines.length === 0) return; // tidak ada perubahan tracked

    const { data: booking, error } = await db
      .from("bookings")
      .select("id, reference_code, source, guest_id, guests(full_name)")
      .eq("id", bookingId)
      .maybeSingle();
    if (error || !booking) return;
    const b = booking as any;
    const guestName = b.guests?.full_name ?? "Tamu";

    const message =
      "✏️ BOOKING UPDATED\n\n" +
      `Guest: ${guestName}\n` +
      `Booking: ${b.reference_code ?? b.id}\n` +
      `Source: ${sourceLabel(b.source)}\n\n` +
      "Perubahan:\n" +
      lines.join("\n") +
      `\n\nDiubah oleh: ${actor}`;

    const waToken = await getWaToken(db);
    const managers = await getActiveManagers(db);
    if (managers.length === 0 && staffAlertWhatsAppEnabled()) return;

    const changeHash = shortHash(lines.join("|"));

    await fanOut(db, waToken, managers, {
      eventType: "booking_updated",
      message,
      relatedId: b.id,
      dedupeKeyFor: (m) => `booking_updated:${b.id}:${changeHash}:${m.id}`,
      push: { dedupeKey: `booking_updated:${b.id}:${changeHash}`, url: "/admin/bookings" },
    });
  } catch (e) {
    console.error("[ManagerNotifier] notifyBookingUpdated error:", e);
  }
}

export interface PaymentProofInput {
  threadId: string | null;
  phone: string;
  guestName: string | null;
  /** URL publik gambar bukti transfer. Opsional: bila tidak ada URL http(s),
   *  notif dikirim teks saja (tanpa forward gambar), dan hasil OCR tetap disertakan. */
  imageUrl?: string;
  messageId: string;
  /** Hasil analisis Vision OCR (opsional — jika undefined, kirim notif sederhana) */
  ocrResult?: PaymentProofResult;
  /** Tautan inbox admin, mis. /admin/whatsapp?thread=… */
  chatUrl?: string | null;
}

function matchStatusEmoji(status: string): string {
  switch (status) {
    case "matched":
      return "✅ COCOK";
    case "matched_dp":
      return "✅ COCOK DP 50%";
    case "matched_full":
      return "✅ COCOK LUNAS";
    case "matched_remaining":
      return "✅ COCOK SISA";
    case "partial":
      return "⚠️ KURANG DARI TAGIHAN";
    case "overpaid":
      return "⚠️ LEBIH BAYAR";
    case "unmatched":
      return "❌ BELUM COCOK";
    case "ambiguous":
      return "⚠️ PERLU DICEK";
    case "no_pending_booking":
      return "ℹ️ TIDAK ADA BOOKING TERBUKA";
    default:
      return "❓ " + status;
  }
}

function fmtRp(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return "Rp " + value.toLocaleString("id-ID");
}

export async function notifyPaymentProof(db: Db, input: PaymentProofInput): Promise<void> {
  try {
    // Cari booking aktif terbaru untuk phone tsb (best effort) jika belum ada dari OCR
    let bookingCode: string | null = input.ocrResult?.match.booking_code ?? null;
    let bookingId: string | null = null;
    if (input.phone) {
      const { data: guest } = await db
        .from("guests")
        .select("id")
        .eq("phone", input.phone)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (guest?.id) {
        const { data: bk } = await db
          .from("bookings")
          .select("id, reference_code")
          .eq("guest_id", (guest as any).id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (bk) {
          bookingCode = bookingCode ?? (bk as any).reference_code ?? null;
          bookingId = (bk as any).id ?? null;
        }
      }
    }

    // ── Build notification message ──
    const ocr = input.ocrResult?.ocr;
    const match = input.ocrResult?.match;

    // Hanya URL http(s) yang bisa diteruskan sebagai lampiran WhatsApp.
    // Data URI atau undefined → notif teks saja.
    const publicImageUrl =
      input.imageUrl && /^https?:\/\//i.test(input.imageUrl) ? input.imageUrl : undefined;

    let message: string;

    if (ocr && input.ocrResult?.ok) {
      // Enriched notification with OCR data
      const ocrLines = [
        ocr.bank_pengirim ? `  Bank Pengirim: ${ocr.bank_pengirim}` : null,
        ocr.bank_tujuan ? `  Bank Tujuan: ${ocr.bank_tujuan}` : null,
        ocr.nominal != null ? `  Nominal: ${fmtRp(ocr.nominal)}` : null,
        ocr.tanggal ? `  Tanggal: ${ocr.tanggal}` : null,
        ocr.nama_pengirim ? `  Nama Pengirim: ${ocr.nama_pengirim}` : null,
        ocr.nomor_referensi ? `  No. Referensi: ${ocr.nomor_referensi}` : null,
      ]
        .filter(Boolean)
        .join("\n");

      const summary = match ? (match.summary || formatPaymentProofSummary(match)) : null;
      const matchLines = match
        ? [
            summary ? `  ${summary}` : null,
            `  Status: ${matchStatusEmoji(match.status)}`,
            match.booking_code ? `  Kode Booking: ${match.booking_code}` : null,
            match.expected_amount != null ? `  Patokan: ${fmtRp(match.expected_amount)}` : null,
            match.booking_amount != null ? `  Total Tagihan: ${fmtRp(match.booking_amount)}` : null,
            match.amount_diff != null ? `  Selisih: ${fmtRp(match.amount_diff)}` : null,
            match.destination_ok === false
              ? "  ⚠️ Rekening tujuan perlu dicek staf (bukan BCA 0095584379 a.n. Faizal Abdurachman)."
              : null,
            "  Pembayaran tidak diubah otomatis — staf yang mengonfirmasi.",
          ]
            .filter(Boolean)
            .join("\n")
        : "  Status: ℹ️ Belum dicocokkan";

      message =
        "💳 BUKTI TRANSFER DITERIMA\n\n" +
        `Tamu: ${input.guestName ?? input.phone}\n` +
        `Telepon: ${input.phone}\n\n` +
        `📋 Hasil OCR:\n${ocrLines || "  (tidak ada data terekstrak)"}\n\n` +
        `🔍 Pencocokan Booking:\n${matchLines}\n\n` +
        "Silakan verifikasi dan konfirmasi di Dashboard." +
        (input.chatUrl ? `\n\nChat: ${input.chatUrl}` : "");
    } else {
      // Fallback: simple notification (OCR gagal atau tidak tersedia)
      message =
        "💳 BUKTI TRANSFER DITERIMA\n\n" +
        `Tamu: ${input.guestName ?? input.phone}\n` +
        `Kode Booking: ${bookingCode ?? "-"}\n\n` +
        "Bukti transfer telah dikirim dan memerlukan verifikasi manual.\n" +
        (input.ocrResult?.error ? `\n⚠️ OCR gagal: ${input.ocrResult.error}\n` : "") +
        (publicImageUrl ? `\nLampiran:\n${publicImageUrl}` : "") +
        (input.chatUrl ? `\n\nChat: ${input.chatUrl}` : "");
    }

    // Jalur inbound sudah push sendiri (`payment_proof:<id>:inbound`). Jalur
    // lain (tool CC bukti transfer) belum — push di sini, sekali per pesan.
    const { data: inboundPush } = await db
      .from("notification_logs")
      .select("id")
      .eq("dedupe_key", `payment_proof:${input.messageId}:inbound`)
      .eq("channel", "push")
      .maybeSingle();
    if (!(inboundPush as { id?: string } | null)?.id) {
      await enqueueStaffPushOnce(db, {
        eventType: "payment_proof",
        dedupeKey: `payment_proof:${input.messageId}`,
        message,
        url: input.chatUrl ?? "/admin/notifications",
        relatedId: bookingId,
      });
    }

    const waToken = await getWaToken(db);
    const superAdmins = await getActiveManagers(db, "super_admin");
    if (superAdmins.length === 0) {
      console.info("[ManagerNotifier] Tidak ada super admin aktif untuk payment proof");
      return;
    }

    // Teks bebas gagal di luar jendela 24 jam (Meta 131047) → pakai template
    // Utility handoff bila sudah diset.
    const handoffTemplate = resolveStaffHandoffTemplate();
    await fanOut(db, waToken, superAdmins, {
      eventType: "payment_proof",
      message,
      fileUrl: handoffTemplate ? undefined : publicImageUrl,
      staffTemplate: handoffTemplate
        ? {
            name: handoffTemplate.name,
            languageCode: handoffTemplate.lang,
            bodyParams: [
              "Bukti transfer diterima — perlu verifikasi staf",
              input.guestName ?? "Tamu",
              String(input.phone ?? "-"),
              (input.ocrResult?.match?.summary || `Kode booking ${bookingCode ?? "-"}`).slice(0, 200),
            ],
          }
        : undefined,
      relatedId: bookingId,
      dedupeKeyFor: (m) => `payment_proof:${input.messageId}:${m.id}`,
    });
  } catch (e) {
    console.error("[ManagerNotifier] notifyPaymentProof error:", e);
  }
}

/* ------------------------------------------------------------------ */
/* 3. Complaint                                                       */
/* ------------------------------------------------------------------ */

export async function notifyComplaint(db: Db, complaintId: string): Promise<void> {
  try {
    const { data: comp, error } = await db
      .from("guest_complaints")
      .select("id, guest_name, phone, category, message, created_at")
      .eq("id", complaintId)
      .maybeSingle();

    if (error || !comp) {
      console.error("[ManagerNotifier] Complaint tidak ditemukan:", complaintId);
      return;
    }

    const c = comp as any;
    const message =
      "🚨 GUEST COMPLAINT DETECTED\n\n" +
      `Guest:\n${c.guest_name ?? "Tamu"}\n\n` +
      `Phone:\n${c.phone}\n\n` +
      `Category:\n${c.category}\n\n` +
      `Message:\n"${c.message}"\n\n` +
      `Time:\n${new Date(c.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}\n\n` +
      "Please follow up immediately.";

    const waToken = await getWaToken(db);
    const managers = await getActiveManagers(db);
    if (managers.length === 0 && staffAlertWhatsAppEnabled()) return;

    await fanOut(db, waToken, managers, {
      eventType: "complaint",
      message,
      relatedId: c.id,
      dedupeKeyFor: (m) => `complaint:${c.id}:${m.id}`,
      push: { dedupeKey: `complaint:${c.id}`, url: "/admin/complaints" },
    });
  } catch (e) {
    console.error("[ManagerNotifier] notifyComplaint error:", e);
  }
}

/* ------------------------------------------------------------------ */
/* 5. Bot Health Alerts — loop & zombie                                */
/* ------------------------------------------------------------------ */

/**
 * Alert ketika tool agen "stuck" (mis. check_room_availability terus
 * mengembalikan need_dates di turn berulang dalam 1 percakapan).
 * Dikirim ke super admin WA agar bisa intervensi manual.
 */
export async function notifyBotLoop(
  db: Db,
  opts: {
    phone: string;
    threadId: string | null;
    toolName: string;
    repeatCount: number;
    lastArgs?: string;
    sampleOutput?: string;
  },
): Promise<void> {
  try {
    const waToken = await getWaToken(db);
    const superAdmins = await getActiveManagers(db, "super_admin");

    const wibTime = new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "short",
      timeStyle: "short",
    });

    const message =
      `⚠️ BOT STUCK — Tool Loop Terdeteksi\n\n` +
      `📱 Tamu: ${opts.phone}\n` +
      `🛠️ Tool: ${opts.toolName}\n` +
      `🔁 Diulang: ${opts.repeatCount}× dalam 1 turn\n` +
      `⏱️ Waktu: ${wibTime}\n\n` +
      (opts.lastArgs ? `📥 Args terakhir:\n${opts.lastArgs.slice(0, 240)}\n\n` : "") +
      (opts.sampleOutput ? `📤 Output:\n${opts.sampleOutput.slice(0, 240)}\n\n` : "") +
      `Bot mungkin tidak bisa menyelesaikan percakapan otomatis — silakan cek log/percakapan & bantu balas manual bila perlu.`;

    // Dedupe per thread per 10 menit
    const window = Math.floor(Date.now() / (10 * 60 * 1000));
    const dedupeKey = `bot_loop:${opts.threadId ?? opts.phone}:${opts.toolName}:${window}`;

    await alertSuperAdmins(db, waToken, superAdmins, {
      eventType: "bot_loop",
      message,
      relatedId: opts.threadId,
      dedupeBase: dedupeKey,
      waKeyFor: (admin) => `${dedupeKey}:${admin.id}`,
      url: opts.threadId ? `/admin/whatsapp?thread=${opts.threadId}` : "/admin/whatsapp",
    });
  } catch (e) {
    console.warn("[ManagerNotifier] notifyBotLoop error (non-fatal):", e);
  }
}

/**
 * Alert ketika queue worker mendeteksi zombie (lock_expires_at lewat).
 * Tidak per-entry — digabung jadi 1 pesan ringkas dengan sample, dedupe
 * per episode/sampel agar tidak flooding bila cleanup yang sama berulang.
 */
export async function notifyZombieTimeout(
  db: Db,
  opts: {
    count: number;
    samples: Array<{ phone: string | null; entryId: string; lastError: string | null }>;
  },
): Promise<void> {
  try {
    if (opts.count <= 0) return;
    const waToken = await getWaToken(db);
    const superAdmins = await getActiveManagers(db, "super_admin");

    const wibTime = new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "short",
      timeStyle: "short",
    });

    const previewError = (value: string | null): string => {
      const cleaned = (value ?? "zombie_timeout")
        .replace(/\s*\[fallback_sent(?::[^\]]+)?\]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      return (cleaned || "zombie_timeout").slice(0, 120);
    };

    const sampleLines = opts.samples
      .slice(0, 5)
      .map((s) => `• ${s.phone ?? "?"} — entry ${s.entryId.slice(0, 8)} (${previewError(s.lastError)})`)
      .join("\n");

    const message =
      `🧟 ZOMBIE WORKER — Queue Reset\n\n` +
      `Jumlah job yang lock-nya expired & di-reset: ${opts.count}\n` +
      `⏱️ Waktu: ${wibTime}\n\n` +
      (sampleLines ? `Contoh:\n${sampleLines}\n\n` : "") +
      `Job akan dicoba ulang otomatis. Bila berulang, cek beban LLM / koneksi WhatsApp gateway.`;

    const sampleKey = opts.samples
      .map((s) => s.entryId)
      .filter(Boolean)
      .sort()
      .join(",");
    const fallbackWindow = Math.floor(Date.now() / (6 * 60 * 60 * 1000));
    const dedupeKey = sampleKey
      ? `zombie_timeout:entries:${shortHash(sampleKey)}`
      : `zombie_timeout:aggregate:${fallbackWindow}`;

    await alertSuperAdmins(db, waToken, superAdmins, {
      eventType: "zombie_timeout",
      message,
      relatedId: null,
      dedupeBase: dedupeKey,
      waKeyFor: (admin) => `${dedupeKey}:${admin.id}`,
      url: "/admin/whatsapp",
    });
  } catch (e) {
    console.warn("[ManagerNotifier] notifyZombieTimeout error (non-fatal):", e);
  }
}

/* ------------------------------------------------------------------ */
/* Booking-flow stuck alert                                           */
/* ------------------------------------------------------------------ */

/**
 * Alert ke super admin ketika alur booking di state machine (CONFIRMING_PHONE,
 * AWAITING_EMAIL, dst.) macet — tamu sudah mengirim pesan tetapi tidak ada
 * balasan bot >90 detik.
 *
 * Dedupe per kombinasi (phone, state, inbound message timestamp) sehingga
 * tiap kejadian macet hanya menghasilkan satu pesan, tetapi kejadian baru
 * berikutnya tetap dialarmkan.
 */
export async function notifyBookingStuck(
  db: Db,
  opts: {
    phone: string;
    state: string;
    requiredField?: string | null;
    stuckSeconds: number;
    lastInboundBody: string | null;
    lastInboundAt: string;
    /** Timestamp inbound PERTAMA sejak outbound terakhir — anchor episode.
     *  Selama belum ada balasan baru, key ini tidak berubah → notif sekali.
     *  Begitu bot/human balas, monitor berhenti sendiri (direction check). */
    episodeStartAt: string;
    threadId: string | null;
    guestName?: string | null;
  },
): Promise<boolean> {
  try {
    const waToken = await getWaToken(db);
    const superAdmins = await getActiveManagers(db, "super_admin");
    const targets = superAdmins.filter((m) => !!m.phone);

    const wibTime = new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "short",
      timeStyle: "short",
    });

    const inboundPreview = (opts.lastInboundBody ?? "").slice(0, 200);

    const message =
      `🛑 BOOKING FLOW MACET\n\n` +
      `📱 Tamu: ${opts.phone}${opts.guestName ? ` (${opts.guestName})` : ""}\n` +
      `📍 State: ${opts.state}\n` +
      (opts.requiredField ? `🔖 Field ditunggu: ${opts.requiredField}\n` : "") +
      `⏱️ Macet: ~${opts.stuckSeconds}s\n` +
      `🕒 Waktu: ${wibTime}\n\n` +
      (inboundPreview ? `📥 Pesan terakhir tamu:\n"${inboundPreview}"\n\n` : "") +
      `Bot belum membalas pesan tamu. Mohon cek log percakapan & bantu balas manual jika perlu.`;

    // DedupeKey berbasis EPISODE — bukan window waktu.
    // episodeStartAt = inbound pertama sejak outbound terakhir. Selama
    // bot/human belum membalas, key ini tidak berubah → notif hanya sekali.
    // Begitu ada balasan (outbound baru), monitor tidak menemukan kondisi
    // macet sama sekali karena direction check di cron gagal → berhenti
    // otomatis tanpa perlu timer atau window. Episode baru = key baru.
    const episodeKey = Date.parse(opts.episodeStartAt) || 0;
    const dedupeBase = `booking_stuck:${opts.phone}:${opts.state}:${episodeKey}`;

    const pushed = await enqueueStaffPushOnce(db, {
      eventType: "booking_stuck",
      dedupeKey: dedupeBase,
      message,
      url: opts.threadId ? `/admin/whatsapp?thread=${opts.threadId}` : "/admin/whatsapp",
      relatedId: opts.threadId,
    });
    if (!staffAlertWhatsAppEnabled()) return pushed;

    const results = await Promise.all(
      targets.map((admin) =>
        sendWithRetry(db, waToken, {
          eventType: "booking_stuck",
          message,
          relatedId: opts.threadId,
          recipient: admin,
          channel: "wa",
          dedupeKey: `${dedupeBase}:wa:${admin.id}`,
        }),
      ),
    );
    return results.some(Boolean);
  } catch (e) {
    console.warn("[ManagerNotifier] notifyBookingStuck error (non-fatal):", e);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* 6. Notifikasi setiap pesan WhatsApp masuk                           */
/* ------------------------------------------------------------------ */

/**
 * Kirim notifikasi WhatsApp ke super admin SETIAP kali ada pesan baru
 * masuk dari tamu.
 *
 * Dedupe per `messageId` sehingga walau dipanggil berulang untuk pesan
 * yang sama (mis. retry webhook) tetap hanya 1 notif terkirim.
 *
 * Fire-and-forget-safe: tidak pernah throw.
 */
export async function notifyIncomingMessage(
  db: Db,
  opts: {
    phone: string;
    guestName: string | null;
    body: string;
    messageId: string;
    threadId: string | null;
    hasAttachment?: boolean;
  },
): Promise<void> {
  try {
    const waToken = await getWaToken(db);
    const superAdmins = await getActiveManagers(db, "super_admin");

    const wibTime = new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "short",
      timeStyle: "short",
    });

    const preview = opts.body.length > 300 ? opts.body.slice(0, 297) + "…" : opts.body;

    const message =
      `📩 Pesan WhatsApp Baru\n\n` +
      `👤 Tamu: ${opts.guestName ?? "Tidak dikenal"}\n` +
      `📱 No HP: ${opts.phone}\n` +
      `🕒 Waktu: ${wibTime}\n\n` +
      `💬 Pesan:\n"${preview}"` +
      (opts.hasAttachment ? `\n\n📎 Pesan ini berisi lampiran.` : ``);

    const dedupeKey = `new_message:${opts.messageId}`;

    await alertSuperAdmins(db, waToken, superAdmins, {
      eventType: "new_message",
      message,
      relatedId: opts.threadId,
      dedupeBase: dedupeKey,
      waKeyFor: (admin) => `${dedupeKey}:${admin.id}`,
      url: opts.threadId ? `/admin/whatsapp?thread=${opts.threadId}` : "/admin/whatsapp",
    });
  } catch (e) {
    console.warn("[ManagerNotifier] notifyIncomingMessage error (non-fatal):", e);
  }
}

/* ------------------------------------------------------------------ */
/* 6. RPC Failure Alerts                                              */
/* ------------------------------------------------------------------ */

/**
 * Catat kegagalan RPC dan kirim notifikasi ke super_admin (WhatsApp)
 * dengan jumlah kejadian per jam terakhir.
 *
 * - Setiap kegagalan dicatat ke tabel `rpc_failure_events` (untuk audit).
 * - Notifikasi di-dedupe per (rpc_name, window 1 jam) supaya tidak
 *   banjir — hanya 1 alert per jam per RPC, tapi pesannya menyertakan
 *   total kejadian dalam 1 jam terakhir.
 *
 * Fire-and-forget-safe: tidak pernah throw.
 */
export async function notifyRpcFailure(
  db: Db,
  opts: {
    rpcName: string;
    errorMessage: string | null;
    context?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    // 1. Catat event kegagalan (selalu).
    await db.from("rpc_failure_events").insert({
      rpc_name: opts.rpcName,
      error_message: opts.errorMessage ?? null,
      context: opts.context ?? null,
    });

    // 2. Hitung kejadian dalam 1 jam terakhir.
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: hourlyCount } = await db
      .from("rpc_failure_events")
      .select("id", { count: "exact", head: true })
      .eq("rpc_name", opts.rpcName)
      .gte("created_at", oneHourAgo);

    const total = hourlyCount ?? 1;

    // 3. Resolve target super_admin.
    const waToken = await getWaToken(db);
    const superAdmins = await getActiveManagers(db, "super_admin");
    if (superAdmins.length === 0 && staffAlertWhatsAppEnabled()) {
      console.info("[ManagerNotifier] notifyRpcFailure: no super_admin configured");
      return;
    }

    const wibTime = new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "short",
      timeStyle: "short",
    });

    const errPreview = (opts.errorMessage ?? "(no error message)").slice(0, 280);
    const ctxPreview = opts.context ? JSON.stringify(opts.context).slice(0, 280) : "";

    const message =
      `🛑 RPC FAILURE — Database Error\n\n` +
      `🔧 RPC: ${opts.rpcName}\n` +
      `📊 Kejadian 1 jam terakhir: ${total}×\n` +
      `⏱️ Waktu: ${wibTime}\n\n` +
      `❌ Error:\n${errPreview}\n` +
      (ctxPreview ? `\n📥 Konteks:\n${ctxPreview}\n` : "") +
      `\nSilakan cek log/database — bot mungkin tidak bisa merespon tamu.`;

    // Dedupe per jam supaya max 1 notif / jam / rpc.
    const hourWindow = Math.floor(Date.now() / (60 * 60 * 1000));
    const dedupeBase = `rpc_failure:${opts.rpcName}:${hourWindow}`;

    await alertSuperAdmins(db, waToken, superAdmins, {
      eventType: "rpc_failure",
      message,
      dedupeBase,
      waKeyFor: (admin) => `${dedupeBase}:wa:${admin.id}`,
      url: "/admin/notifications",
    });

    console.warn(`[ManagerNotifier] RPC failure logged: ${opts.rpcName} (${total}× / 1h)`);
  } catch (e) {
    console.warn("[ManagerNotifier] notifyRpcFailure error (non-fatal):", e);
  }
}

/* ------------------------------------------------------------------ */
/* 7. AI Credit / Cloud AI Quota Alerts                               */
/* ------------------------------------------------------------------ */

const AI_ALERT_TITLE: Record<string, string> = {
  credit_exhausted: "⚠️ KREDIT CLOUD AI HAMPIR HABIS",
  policy_blocked: "🚫 CLOUD AI DIBLOKIR KEBIJAKAN WORKSPACE",
  rate_limited: "🐢 CLOUD AI KENA RATE LIMIT BERULANG",
};

const AI_ALERT_ACTION: Record<string, string> = {
  credit_exhausted:
    "Segera top up kredit AI di Lovable. Jika kredit habis, chatbot WhatsApp berhenti membalas tamu.",
  policy_blocked:
    "Cek pengaturan Lovable AI workspace (fitur AI dimatikan atau limit kredit admin tercapai).",
  rate_limited:
    "Permintaan AI dibatasi sementara. Balasan bot bisa melambat — pantau beberapa menit ke depan.",
};

/**
 * Notifikasi ke super admin saat kredit cloud AI hampir habis / diblokir.
 * Dedupe per (jenis, window 6 jam) supaya tidak banjir.
 * Fire-and-forget-safe: tidak pernah throw.
 */
export async function notifyAiCreditLow(
  db: Db,
  opts: { kind: string; status: number; errorMessage: string | null; source: string },
): Promise<void> {
  try {
    const waToken = await getWaToken(db);
    const superAdmins = await getActiveManagers(db, "super_admin");
    if (superAdmins.length === 0 && staffAlertWhatsAppEnabled()) {
      console.info("[ManagerNotifier] notifyAiCreditLow: no super_admin configured");
      return;
    }

    const wibTime = new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "short",
      timeStyle: "short",
    });
    const title = AI_ALERT_TITLE[opts.kind] ?? "⚠️ MASALAH CLOUD AI";
    const action = AI_ALERT_ACTION[opts.kind] ?? "Silakan cek konfigurasi AI.";
    const errPreview = (opts.errorMessage ?? "(tanpa detail error)").slice(0, 280);

    const message =
      `${title}\n\n` +
      `📡 Sumber: ${opts.source}\n` +
      `🔢 Status gateway: ${opts.status}\n` +
      `⏱️ Waktu: ${wibTime}\n\n` +
      `❌ Detail:\n${errPreview}\n\n` +
      `➡️ ${action}`;

    // 1 alert per jenis per 6 jam.
    const window6h = Math.floor(Date.now() / (6 * 60 * 60 * 1000));
    const dedupeBase = `ai_credit:${opts.kind}:${window6h}`;

    await alertSuperAdmins(db, waToken, superAdmins, {
      eventType: "ai_credit_low",
      message,
      dedupeBase,
      waKeyFor: (admin) => `${dedupeBase}:wa:${admin.id}`,
      url: "/admin/notifications",
    });
    console.warn(`[ManagerNotifier] AI credit alert terkirim: ${opts.kind} (status ${opts.status})`);
  } catch (e) {
    console.warn("[ManagerNotifier] notifyAiCreditLow error (non-fatal):", e);
  }
}

/* ------------------------------------------------------------------ */
/* Booking bot gagal tercatat                                         */
/* ------------------------------------------------------------------ */

const THREAD_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BookingWriteFailedNotice {
  phone: string;
  guestName?: string | null;
  roomType?: string | null;
  checkIn?: string | null;
  checkOut?: string | null;
  /** Integer rupiah yang ditampilkan ke staf. */
  total?: number | null;
  threadId?: string | null;
  /** Satu kegagalan = satu kunci (draft atau konfirmasi). */
  dedupeKey: string;
  /** Catatan singkat untuk log internal, bukan pesan ke tamu. */
  reason?: string | null;
}

function phoneDigits(phone: string): string {
  return String(phone ?? "").replace(/\D/g, "");
}

/** Empat digit akhir untuk push. Nomor lengkap hanya di log internal. */
export function maskPhoneTail(phone: string): string {
  const digits = phoneDigits(phone);
  if (digits.length <= 4) return digits || "----";
  return `···${digits.slice(-4)}`;
}

export function buildBookingWriteFailedNotice(
  input: BookingWriteFailedNotice & { threadId: string | null },
): { logMessage: string; pushTitle: string; pushBody: string; url: string } {
  const name = (input.guestName || "").trim() || "Tamu";
  const room = (input.roomType || "").trim() || "Kamar";
  const dates =
    input.checkIn && input.checkOut ? `${fmtDateID(input.checkIn)} – ${fmtDateID(input.checkOut)}` : "-";
  const total = formatRupiah(input.total);
  const fullPhone = phoneDigits(input.phone) || String(input.phone ?? "").trim() || "-";
  const url = input.threadId ? `/admin/whatsapp?thread=${input.threadId}` : "/admin/whatsapp";
  const pushTitle = "Booking via bot GAGAL tercatat";
  const reason = (input.reason || "").trim();
  const logMessage =
    `${pushTitle}\n\n` +
    `Tamu: ${name}\n` +
    `Nomor: ${fullPhone}\n` +
    `Kamar: ${room}\n` +
    `Tanggal: ${dates}\n` +
    `Total: ${total}\n` +
    (reason ? `Penyebab: ${reason}\n` : "") +
    `Thread: ${url}`;
  // Push sengaja tanpa nomor lengkap — hanya 4 digit akhir.
  const pushBody = `${name} · ${maskPhoneTail(input.phone)}\n${room} · ${dates}\nTotal ${total}`;
  return { logMessage, pushTitle, pushBody, url };
}

/**
 * Beri tahu staf bahwa booking WhatsApp bot tidak tercatat.
 * Mengikuti pola NEW BOOKING / BOOKING EXPIRED (notification_logs + fan-out
 * ke pengelola) dan push aplikasi lewat `enqueue_staff_push`.
 * Tidak pernah mengirim ke nomor tamu. Tidak pernah throw.
 * Dedupe satu baris per `dedupeKey` (draft/konfirmasi).
 */
export async function notifyBookingWriteFailed(db: Db, input: BookingWriteFailedNotice): Promise<void> {
  try {
    const dedupeKey = `booking_write_failed:${input.dedupeKey}`;
    const { data: existing } = await db
      .from("notification_logs")
      .select("id")
      .eq("dedupe_key", dedupeKey)
      .eq("channel", "push")
      .maybeSingle();
    if ((existing as { id?: string } | null)?.id) {
      console.info(`[ManagerNotifier] Skip booking gagal — sudah dinotifikasi: ${dedupeKey}`);
      return;
    }

    let threadId = input.threadId?.trim() || null;
    if (!threadId) {
      threadId = await findNotificationThreadId(db as any, input.phone);
    }
    const notice = buildBookingWriteFailedNotice({ ...input, threadId });

    const claim = await db
      .from("notification_logs")
      .insert({
        event_type: "booking_write_failed",
        // Penerima baris ini adalah saluran push staf, bukan nomor tamu.
        // Nomor lengkap tamu ada di `message` (log internal).
        recipient_phone: "staff-push",
        recipient_role: "staff",
        message: notice.logMessage,
        status: "sent",
        attempts: 1,
        dedupe_key: dedupeKey,
        related_id: threadId && THREAD_UUID_RE.test(threadId) ? threadId : null,
        channel: "push",
        sent_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    if (claim.error) {
      const message = String((claim.error as { message?: string }).message ?? claim.error);
      if (/duplicate|unique|23505/i.test(message)) {
        console.info(`[ManagerNotifier] Skip booking gagal — dedupe: ${dedupeKey}`);
        return;
      }
      console.warn("[ManagerNotifier] log booking gagal tidak tersimpan (push tetap dicoba):", message);
    }

    const { error: pushError } = await db.rpc("enqueue_staff_push", {
      p_payload: {
        kind: "booking_write_failed",
        title: notice.pushTitle,
        body: notice.pushBody,
        url: notice.url,
        thread_id: threadId,
      },
    });
    if (pushError) {
      console.warn("[ManagerNotifier] enqueue_staff_push booking gagal:", pushError.message ?? pushError);
    }

    // Saluran staf yang sama dengan booking baru / kedaluwarsa. Bukan ke tamu.
    const waToken = await getWaToken(db);
    const managers = (await getActiveManagers(db)).filter((m) => !!m.phone);
    if (managers.length > 0) {
      await fanOut(db, waToken, managers, {
        eventType: "booking_write_failed",
        message: notice.logMessage,
        relatedId: threadId && THREAD_UUID_RE.test(threadId) ? threadId : null,
        dedupeKeyFor: (m) => `${dedupeKey}:mgr:${m.id}`,
      });
    }
  } catch (e) {
    console.warn("[ManagerNotifier] notifyBookingWriteFailed error (non-fatal):", e);
  }
}

export interface BookingChangeRequestNotice {
  phone: string;
  bookingCode: string;
  guestName?: string | null;
  recordedCheckIn?: string | null;
  recordedCheckOut?: string | null;
  /** Permintaan tamu, apa adanya. Bukan klaim bahwa sistem sudah mengubah booking. */
  requestedChange: string;
  threadId?: string | null;
  dedupeKey: string;
}

/**
 * Tamu minta ubah booking yang SUDAH tercatat, dan bot tidak punya tool ubah
 * tanggal yang aman. Beri tahu staf. Tidak menulis booking. Tidak melempar.
 */
export async function notifyBookingChangeRequest(db: Db, input: BookingChangeRequestNotice): Promise<void> {
  try {
    const dedupeKey = `booking_change_request:${input.dedupeKey}`;
    const { data: existing } = await db
      .from("notification_logs")
      .select("id")
      .eq("dedupe_key", dedupeKey)
      .eq("channel", "push")
      .maybeSingle();
    if ((existing as { id?: string } | null)?.id) return;

    let threadId = input.threadId?.trim() || null;
    if (!threadId) threadId = await findNotificationThreadId(db as any, input.phone);
    const dates =
      input.recordedCheckIn && input.recordedCheckOut
        ? `${fmtDateID(input.recordedCheckIn)} – ${fmtDateID(input.recordedCheckOut)}`
        : "-";
    const logMessage =
      `Tamu minta ubah booking ${input.bookingCode} — BELUM diubah bot\n\n` +
      `Tamu: ${(input.guestName || "").trim() || "Tamu"}\n` +
      `Nomor: ${phoneDigits(input.phone) || "-"}\n` +
      `Tanggal tercatat: ${dates}\n` +
      `Permintaan: ${input.requestedChange.trim()}\n` +
      `Thread: ${threadId ? `/admin/whatsapp?thread=${threadId}` : "/admin/whatsapp"}`;

    const claim = await db
      .from("notification_logs")
      .insert({
        event_type: "booking_change_request",
        recipient_phone: "staff-push",
        recipient_role: "staff",
        message: logMessage,
        status: "sent",
        attempts: 1,
        dedupe_key: dedupeKey,
        related_id: threadId && THREAD_UUID_RE.test(threadId) ? threadId : null,
        channel: "push",
        sent_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (claim.error) {
      const message = String((claim.error as { message?: string }).message ?? claim.error);
      if (!/duplicate|unique|23505/i.test(message)) {
        console.warn("[ManagerNotifier] log ubah booking tidak tersimpan:", message);
      }
    }

    const { error: pushError } = await db.rpc("enqueue_staff_push", {
      p_payload: {
        kind: "booking_change_request",
        title: `Ubah booking ${input.bookingCode}`,
        body: `${input.bookingCode} belum diubah\n${input.requestedChange.trim().slice(0, 140)}`,
        url: threadId ? `/admin/whatsapp?thread=${threadId}` : "/admin/whatsapp",
        thread_id: threadId,
      },
    });
    if (pushError) {
      console.warn("[ManagerNotifier] enqueue_staff_push ubah booking:", pushError.message ?? pushError);
    }

    const waToken = await getWaToken(db);
    const managers = (await getActiveManagers(db)).filter((m) => !!m.phone);
    if (managers.length > 0) {
      await fanOut(db, waToken, managers, {
        eventType: "booking_change_request",
        message: logMessage,
        relatedId: threadId && THREAD_UUID_RE.test(threadId) ? threadId : null,
        dedupeKeyFor: (m) => `${dedupeKey}:mgr:${m.id}`,
      });
    }
  } catch (e) {
    console.warn("[ManagerNotifier] notifyBookingChangeRequest error (non-fatal):", e);
  }
}

/* ------------------------------------------------------------------ */
/* Handoff ke admin (tamu minta admin, bukti TF, cancel, komplain)     */
/* ------------------------------------------------------------------ */

/**
 * Template Utility opsional untuk alert handoff. Teks bebas ke admin gagal
 * di luar jendela 24 jam (Meta 131047), jadi set
 * `WHATSAPP_STAFF_HANDOFF_TEMPLATE_NAME` setelah template disetujui Meta.
 * Body template: {{1}} alasan, {{2}} nama tamu, {{3}} nomor, {{4}} pesan.
 */
export function resolveStaffHandoffTemplate(
  env: Record<string, string | undefined> = process.env,
): { name: string; lang: string } | null {
  const name = (env.WHATSAPP_STAFF_HANDOFF_TEMPLATE_NAME ?? "").trim();
  if (!name) return null;
  const lang = (env.WHATSAPP_STAFF_HANDOFF_TEMPLATE_LANG ?? "").trim() || "id";
  return { name, lang };
}

export async function notifyAdminHandoff(
  db: Db,
  input: import("./wa-autoreply/admin-handoff").AdminHandoffNoticeInput & { ticketId: string | null },
): Promise<void> {
  try {
    const { buildAdminHandoffNotice } = await import("./wa-autoreply/admin-handoff");
    let threadId = input.threadId?.trim() || null;
    if (!threadId) threadId = await findNotificationThreadId(db as any, input.phone);
    const notice = buildAdminHandoffNotice({ ...input, threadId });
    // Satu alert per tiket per 30 menit supaya tidak banjir.
    const window = Math.floor(Date.now() / (30 * 60 * 1000));
    const dedupeKey = `admin_handoff:${input.ticketId ?? threadId ?? input.phone}:${input.kind}:${window}`;

    const { error: pushError } = await db.rpc("enqueue_staff_push", {
      p_payload: {
        kind: "admin_handoff",
        title: notice.pushTitle,
        body: notice.pushBody,
        url: notice.url,
        thread_id: threadId,
      },
    });
    if (pushError) {
      console.warn("[ManagerNotifier] enqueue_staff_push handoff:", pushError.message ?? pushError);
    }

    const template = resolveStaffHandoffTemplate();
    const waToken = await getWaToken(db);
    const managers = (await getActiveManagers(db)).filter((m) => !!m.phone);
    if (managers.length === 0) return;
    await fanOut(db, waToken, managers, {
      eventType: "admin_handoff",
      message: notice.message,
      relatedId: threadId && THREAD_UUID_RE.test(threadId) ? threadId : null,
      staffTemplate: template
        ? { name: template.name, languageCode: template.lang, bodyParams: notice.templateParams }
        : undefined,
      dedupeKeyFor: (m) => `${dedupeKey}:mgr:${m.id}`,
    });
  } catch (e) {
    console.warn("[ManagerNotifier] notifyAdminHandoff error (non-fatal):", e);
  }
}

/* ------------------------------------------------------------------ */
/* Mutasi rekening: review ambigu / timeout bukti menunggu            */
/* ------------------------------------------------------------------ */

export async function notifyBankMutationAlert(
  db: Db,
  alert: { kind: "review" | "timeout"; title: string; body: string; dedupeKey: string; relatedId?: string | null },
): Promise<void> {
  try {
    const waToken = await getWaToken(db);
    const managers = (await getActiveManagers(db)).filter((m) => !!m.phone);
    if (managers.length === 0) {
      console.info("[ManagerNotifier] notifyBankMutationAlert: no managers");
      return;
    }
    const message = `${alert.title}\n\n${alert.body}`;
    // event_type memakai 'payment_proof' (constraint existing) agar alert
    // jalan meski SQL event_type baru belum dipasang. Kunci dedupe tetap unik.
    const jobs: Promise<unknown>[] = [];
    for (const manager of managers) {
      jobs.push(
        sendWithRetry(db, waToken, {
          eventType: "payment_proof",
          message,
          recipient: manager,
          channel: "wa",
          relatedId: alert.relatedId ?? null,
          dedupeKey: `${alert.dedupeKey}:wa:${manager.id}`,
        }),
      );
    }
    await Promise.all(jobs);
  } catch (e) {
    console.warn("[ManagerNotifier] notifyBankMutationAlert error (non-fatal):", e);
  }
}

