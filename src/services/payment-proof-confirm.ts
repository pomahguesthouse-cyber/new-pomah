/**
 * Bukti transfer saat tamu masih menunggu konfirmasi ringkasan.
 *
 * Insiden Isty Yuliana, 15 Des 2026: ringkasan Family Suite 100 sudah terkirim
 * (state CONFIRMING_BOOKING), tamu mengirim struk — bukan kata "ya". Jalur bukti
 * mengakui transfer sebelum OCR lalu markHumanHandoff mengosongkan state ke IDLE,
 * jadi booking tidak pernah dibuat dan pencocokan berakhir no_pending_booking.
 *
 * Perbaikan: tunggu OCR. Screenshot harga tidak disebut sebagai bukti transfer.
 * Struk yang nominalnya cocok dengan kutipan sistem membuat booking SATU kali
 * lewat processBookingState("ya") — harga, ketersediaan, idempotensi, dan
 * aturan lunas 1–2 malam tetap milik jalur tulis yang sudah ada. Nominal yang
 * tidak cocok, data kurang, atau kamar tidak tersedia tidak menulis dan tidak
 * mengklaim pesanan tercatat.
 */
import { todayWIB } from "@/lib/date";
import { buildBookingCreatedGuestReply } from "@/lib/guest-payment-copy";
import {
  getBookingState,
  processBookingState,
  type BookingContext,
  type StateRecord,
} from "@/ai/state-machine/booking-machine";
import type { ToolContext, ToolHandler } from "@/tools/types";
import {
  receivedTransferAmount,
  TRANSFER_FEE_SURPLUS_TOLERANCE,
  type PaymentProofOcrInput,
} from "@/services/payment-proof-match";
import { saveMessageMetadata } from "@/repositories/message.repository";
import {
  isFreshPaymentProof,
  isPaymentProofCandidate,
  ocrConfirmsTransferReceipt,
  PAYMENT_PROOF_ACK_REPLY,
  PAYMENT_PROOF_PLACEHOLDER,
  PAYMENT_PROOF_STAFF_CHECK_REPLY,
} from "@/services/wa-inbound-media";

export const PAYMENT_PROOF_OCR_WAIT_MS = 10_000;
/** Sweeper yang selesai setelah antrian pertama biasanya sudah lewat. */
export const PAYMENT_PROOF_FOLLOWUP_MIN_AGE_MS = 20_000;

export const PAYMENT_PROOF_NOT_TRANSFER_REPLY =
  "Gambarnya sudah kami terima, Kak. Ini belum terbaca sebagai bukti transfer. Silakan tulis pertanyaannya, atau kirim bukti transfernya ya.";

export const PAYMENT_PROOF_NOT_TRANSFER_CONFIRM_REPLY =
  'Gambarnya sudah kami terima, Kak. Ini belum terbaca sebagai bukti transfer. Kalau data pemesanannya sudah sesuai, balas "Ya" atau "sudah sesuai" ya.';

export const PAYMENT_PROOF_CONFIRM_HOLD_REPLY =
  "Terima kasih 🙏 Bukti transfernya sudah kami terima. Pemesanan belum saya catat supaya tidak salah. Data yang tadi sudah sesuai tetap tersimpan, dan tim kami akan mengeceknya langsung ya, Kak.";

export const PAYMENT_PROOF_STILL_CHECKING_REPLY =
  "Gambarnya sudah kami terima, Kak. Kami masih memeriksanya dan akan membalas di chat ini ya.";

export type PaymentProofTurnDecision =
  | { kind: "none" }
  | { kind: "wait_for_ocr" }
  | { kind: "not_transfer"; reply: string }
  | { kind: "proceed_confirm" }
  | { kind: "staff_check"; reply: string; preserveBookingState: true }
  | { kind: "ack_existing"; reply: string; preserveBookingState: boolean };

export type ProofConfirmReason =
  | "not_confirming"
  | "handoff"
  | "already_created"
  | "unavailable"
  | "missing_name"
  | "missing_dates"
  | "missing_room"
  | "missing_guests"
  | "missing_price"
  | "amount_unreadable"
  | "price_mismatch";

export function quotedStayTotal(context: BookingContext | null | undefined): number {
  const quoted = Number(context?.quotedTotal ?? context?.totalPrice ?? 0);
  return Number.isFinite(quoted) && quoted > 0 ? Math.round(quoted) : 0;
}

/** Nominal struk boleh sama dengan kutipan, atau lebih hanya sebatas biaya transfer. */
export function proofAmountAgreesWithQuote(
  received: number | null,
  quoted: number,
): boolean {
  if (received == null || !(quoted > 0)) return false;
  const diff = Math.round(received) - quoted;
  return diff >= 0 && diff <= TRANSFER_FEE_SURPLUS_TOLERANCE;
}

export function proofMayConfirmBooking(input: {
  state?: string | null;
  context?: BookingContext | null;
  ocr?: PaymentProofOcrInput | null;
}): { ok: true; quoted: number; received: number } | { ok: false; reason: ProofConfirmReason } {
  const context = input.context ?? {};
  if (input.state !== "CONFIRMING_BOOKING") return { ok: false, reason: "not_confirming" };
  if (context.handoff === true) return { ok: false, reason: "handoff" };
  if (context.bookingCode?.trim()) return { ok: false, reason: "already_created" };
  if (context.availabilityBlocked === true) return { ok: false, reason: "unavailable" };
  if (!context.guestName?.trim()) return { ok: false, reason: "missing_name" };
  if (!context.checkIn || !context.checkOut) return { ok: false, reason: "missing_dates" };
  if (!context.roomName?.trim()) return { ok: false, reason: "missing_room" };
  if (!((context.adults ?? 0) > 0 || (context.children ?? 0) > 0)) {
    return { ok: false, reason: "missing_guests" };
  }
  const quoted = quotedStayTotal(context);
  if (!(quoted > 0)) return { ok: false, reason: "missing_price" };
  if (!ocrConfirmsTransferReceipt(input.ocr)) return { ok: false, reason: "amount_unreadable" };
  const received = receivedTransferAmount(input.ocr);
  if (!proofAmountAgreesWithQuote(received, quoted)) return { ok: false, reason: "price_mismatch" };
  return { ok: true, quoted, received: received! };
}

function bookingCodeOf(context: BookingContext | null | undefined): string | null {
  const code = context?.bookingCode?.trim();
  return code || null;
}

export function decidePaymentProofTurn(input: {
  body?: string | null;
  mediaType?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  paymentProofCandidate?: boolean | null;
  staffSilenceActive?: boolean;
  sentAt?: string | Date | null;
  now?: Date;
  ocrStatus?: string | null;
  ocr?: PaymentProofOcrInput | null;
  bookingState?: string | null;
  context?: BookingContext | null;
  hasOpenBooking?: boolean;
}): PaymentProofTurnDecision {
  if (input.staffSilenceActive) return { kind: "none" };
  if (!isPaymentProofCandidate(input)) return { kind: "none" };
  if (!isFreshPaymentProof(input.sentAt, input.now)) return { kind: "none" };

  const status = input.ocrStatus ?? null;
  if (status == null || status === "" || status === "pending") return { kind: "wait_for_ocr" };
  if (status !== "ok" || !ocrConfirmsTransferReceipt(input.ocr)) {
    const confirming = input.bookingState === "CONFIRMING_BOOKING";
    return {
      kind: "not_transfer",
      reply: confirming ? PAYMENT_PROOF_NOT_TRANSFER_CONFIRM_REPLY : PAYMENT_PROOF_NOT_TRANSFER_REPLY,
    };
  }

  const code = bookingCodeOf(input.context);
  const open =
    input.hasOpenBooking === true || !!code || input.bookingState === "PAYMENT_PENDING";
  const ready = proofMayConfirmBooking({
    state: input.bookingState,
    context: input.context,
    ocr: input.ocr,
  });
  if (ready.ok) return { kind: "proceed_confirm" };
  if (input.bookingState === "CONFIRMING_BOOKING" && !code) {
    return { kind: "staff_check", reply: PAYMENT_PROOF_CONFIRM_HOLD_REPLY, preserveBookingState: true };
  }
  if (open) {
    return {
      kind: "ack_existing",
      reply: PAYMENT_PROOF_ACK_REPLY,
      preserveBookingState: !!input.bookingState && input.bookingState !== "IDLE",
    };
  }
  return { kind: "staff_check", reply: PAYMENT_PROOF_STAFF_CHECK_REPLY, preserveBookingState: true };
}

export interface ConfirmFromProofResult {
  created: boolean;
  alreadyCreated: boolean;
  rematch: boolean;
  reply: string | null;
  bookingCode: string | null;
  reason: string | null;
  action: "proceed_confirm" | "staff_check" | "continue_confirm";
}

function proofPrefix(reply: string, created: boolean): string {
  const note = created
    ? "Terima kasih 🙏 Bukti transfernya sudah kami terima."
    : "Terima kasih 🙏 Bukti transfernya sudah kami terima. Pemesanan belum saya catat.";
  if (reply.includes("Bukti transfernya sudah kami terima")) return reply;
  return `${note}\n\n${reply}`;
}

function alreadyCreatedReply(context: BookingContext): string {
  const code = context.bookingCode?.trim() || "";
  return proofPrefix(
    buildBookingCreatedGuestReply({
      guestName: context.guestName,
      referenceCode: code,
      paymentType: context.paymentType,
      totalAmount: quotedStayTotal(context),
    }),
    true,
  );
}

/**
 * Anggap struk sebagai persetujuan tamu dan tulis booking lewat mesin yang
 * sama dengan balasan "ya". Tidak menulis bila syarat tidak aman.
 */
export async function confirmAwaitingBookingFromProof(input: {
  ctx: ToolContext;
  phone: string;
  stateRecord: StateRecord;
  ocr: PaymentProofOcrInput | null;
  createBookingImpl?: ToolHandler;
}): Promise<ConfirmFromProofResult> {
  const context = input.stateRecord.context ?? {};
  const existingCode = bookingCodeOf(context);
  if (
    existingCode &&
    (input.stateRecord.state === "CONFIRMING_BOOKING" ||
      input.stateRecord.state === "PAYMENT_PENDING" ||
      input.stateRecord.state === "COMPLETED")
  ) {
    return {
      created: false,
      alreadyCreated: true,
      rematch: true,
      reply: alreadyCreatedReply(context),
      bookingCode: existingCode,
      reason: "already_created",
      action: "proceed_confirm",
    };
  }
  const gate = proofMayConfirmBooking({
    state: input.stateRecord.state,
    context,
    ocr: input.ocr,
  });
  if (!gate.ok && gate.reason === "already_created") {
    return {
      created: false,
      alreadyCreated: true,
      rematch: true,
      reply: alreadyCreatedReply(context),
      bookingCode: bookingCodeOf(context),
      reason: "already_created",
      action: "proceed_confirm",
    };
  }
  if (!gate.ok) {
    const confirming = input.stateRecord.state === "CONFIRMING_BOOKING";
    return {
      created: false,
      alreadyCreated: false,
      rematch: false,
      reply: confirming ? PAYMENT_PROOF_CONFIRM_HOLD_REPLY : PAYMENT_PROOF_STAFF_CHECK_REPLY,
      bookingCode: bookingCodeOf(context),
      reason: gate.reason,
      action: "staff_check",
    };
  }

  const result = await processBookingState(input.ctx, input.phone, "ya", input.stateRecord, {
    ...(input.createBookingImpl ? { createBookingImpl: input.createBookingImpl } : {}),
  });
  const code = bookingCodeOf(input.stateRecord.context);
  const created = result.followUp === "send_invoice" && !!code;
  const reply = result.reply ? proofPrefix(result.reply, created) : created ? alreadyCreatedReply(input.stateRecord.context) : PAYMENT_PROOF_CONFIRM_HOLD_REPLY;
  return {
    created,
    alreadyCreated: false,
    rematch: created,
    reply,
    bookingCode: code,
    reason: created ? null : "not_recorded",
    action: created ? "proceed_confirm" : "continue_confirm",
  };
}

export async function loadGuestBookingToolContext(db: {
  from: (table: string) => any;
}, phone: string): Promise<ToolContext> {
  const [propRes, roomRes] = await Promise.all([
    db.from("properties").select("*").limit(1).maybeSingle(),
    db
      .from("room_types")
      .select(
        "id, name, base_rate, capacity, max_occupancy, bed_type, bed_size, size_sqm, bedrooms, bathrooms, floor_info, description, amenities, extrabed_capacity, extrabed_rate, hero_image_url, images",
      )
      .order("base_rate"),
  ]);
  const rooms = Array.isArray(roomRes?.data) ? roomRes.data : [];
  return {
    supabaseAdmin: db as ToolContext["supabaseAdmin"],
    supabasePublic: db as ToolContext["supabasePublic"],
    rooms: rooms as ToolContext["rooms"],
    property: (propRes?.data ?? {}) as ToolContext["property"],
    today: todayWIB(),
    phone,
  };
}

export async function confirmAwaitingBookingForPhone(
  db: { from: (table: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any },
  phone: string,
  ocr: PaymentProofOcrInput | null,
): Promise<ConfirmFromProofResult> {
  const [ctx, stateRecord] = await Promise.all([
    loadGuestBookingToolContext(db, phone),
    getBookingState(db as never, phone),
  ]);
  return confirmAwaitingBookingFromProof({ ctx, phone, stateRecord, ocr });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function readMessageMetadata(
  admin: { from: (table: string) => any },
  messageId: string,
): Promise<Record<string, unknown>> {
  try {
    const res = await admin.from("whatsapp_messages").select("metadata").eq("id", messageId).maybeSingle();
    return asRecord(res?.data?.metadata) ?? {};
  } catch {
    return {};
  }
}

/**
 * Isi teks balasan bila OCR selesai tapi job media belum menyimpannya
 * (screenshot bukan struk). Tidak mengirim WhatsApp.
 */
export async function ensurePaymentProofGuestPlan(
  admin: { from: (table: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any },
  phone: string,
  messageId: string,
): Promise<{ reply: string | null; action: string | null }> {
  const meta = await readMessageMetadata(admin, messageId);
  const existing = typeof meta.payment_proof_guest_reply === "string" ? meta.payment_proof_guest_reply.trim() : "";
  const existingAction = typeof meta.payment_proof_guest_action === "string" ? meta.payment_proof_guest_action : null;
  if (existing) return { reply: existing, action: existingAction };

  const status = typeof meta.ocr_status === "string" ? meta.ocr_status : null;
  if (status !== "ok" && status !== "failed" && status !== "skipped") return { reply: null, action: null };
  const ocr = asRecord(meta.ocr_result) as PaymentProofOcrInput | null;
  const state = await getBookingState(admin as never, phone).catch(() => null);
  const decision = decidePaymentProofTurn({
    body: PAYMENT_PROOF_PLACEHOLDER,
    mediaType: typeof meta.media_type === "string" ? meta.media_type : "image",
    mimeType: typeof meta.mime_type === "string" ? meta.mime_type : null,
    fileName: typeof meta.file_name === "string" ? meta.file_name : null,
    paymentProofCandidate: meta.payment_proof_candidate !== false,
    staffSilenceActive: false,
    ocrStatus: status,
    ocr,
    bookingState: state?.state ?? null,
    context: state?.context ?? null,
    hasOpenBooking: state?.state === "PAYMENT_PENDING" || !!state?.context?.bookingCode,
  });
  if (decision.kind === "proceed_confirm") {
    const outcome = await confirmAwaitingBookingForPhone(admin, phone, ocr);
    if (outcome.reply) {
      await saveMessageMetadata(admin as never, {
        messageId,
        metadata: { payment_proof_guest_reply: outcome.reply, payment_proof_guest_action: outcome.action },
      });
    }
    return { reply: outcome.reply, action: outcome.action };
  }
  if (decision.kind !== "not_transfer" && decision.kind !== "staff_check" && decision.kind !== "ack_existing") {
    return { reply: null, action: null };
  }
  await saveMessageMetadata(admin as never, {
    messageId,
    metadata: { payment_proof_guest_reply: decision.reply, payment_proof_guest_action: decision.kind },
  });
  return { reply: decision.reply, action: decision.kind };
}

/**
 * OCR yang selesai terlambat (sweeper) menjadwalkan ulang antrian supaya
 * balasan tamu tetap lewat autoreply — job media ini tidak mengirim WhatsApp.
 * Pesan yang baru beberapa detik tidak dijadwalkan ulang; antrian awal masih menunggu OCR.
 */
export async function queueLatePaymentProofFollowup(
  admin: { from: (table: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any },
  input: {
    phone: string;
    messageId: string;
    threadId?: string | null;
    sentAt?: string | Date | null;
    now?: Date;
  },
): Promise<void> {
  const now = input.now ?? new Date();
  if (!input.threadId || !isFreshPaymentProof(input.sentAt, now)) return;
  const sent = input.sentAt instanceof Date ? input.sentAt.getTime() : Date.parse(String(input.sentAt ?? ""));
  if (!Number.isFinite(sent) || now.getTime() - sent < PAYMENT_PROOF_FOLLOWUP_MIN_AGE_MS) return;

  const meta = await readMessageMetadata(admin, input.messageId);
  if (meta.payment_proof_guest_replied === true || meta.payment_proof_followup_queued === true) return;
  const plan = await ensurePaymentProofGuestPlan(admin, input.phone, input.messageId);
  if (!plan.reply) return;

  const { queueUpsert } = await import("./queue.service");
  await queueUpsert(admin, {
    phone: input.phone,
    threadId: input.threadId,
    messageId: input.messageId,
    body: PAYMENT_PROOF_PLACEHOLDER,
    delayMs: 0,
    maxWaitMs: 45_000,
  });
  await saveMessageMetadata(admin as never, {
    messageId: input.messageId,
    metadata: { payment_proof_followup_queued: true },
  });
}
