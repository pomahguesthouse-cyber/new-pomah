import { buildPricelistAskDatesReply, isPricelistAsk } from "@/services/wa-autoreply/pricelist-ask";
import { resolveRelativeDayRange, nowForStayParsing, resolveMonthOnlyCorrection } from "@/lib/id-date";
import { formatStayConfirmQuestion } from "@/ai/state-machine/booking-stay-guard";
/**
 * Reliable WhatsApp autoreply: debounce wait → AI → WhatsApp gateway send.
 * Runs inside waitUntil from the webhook (not HTTP self-fetch).
 */
import { stripEchoedGuestQuestions, stripUnrequestedPriceList, trimHistoryAtGap } from "@/services/wa-autoreply/reply-relevance";
import { supabasePublic, supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadPublicBrochure } from "@/services/wa-autoreply/brochure-loader";
import { saveOutboundMessage, updateThreadAutoReplyMeta } from "@/repositories/message.repository";
import { sendWhatsAppMessage } from "@/services/whatsapp.service";
import { isMetaConfigured, sendMetaTypingIndicator } from "@/services/whatsapp-meta.service";
import { sendRoomPhotos } from "@/tools/send-room-photos.tool";
import { runMultiAgentOrchestration, deriveAgentLabelFromKey } from "@/ai/multi-agent-orchestrator";
import { fmtDateID, nextDay, todayWIB } from "@/lib/date";
import { phoneVariants } from "@/lib/phone";
import type { AgentContext } from "@/ai/agents/types";
import { queueClaimNext, queueComplete, queueFail, queueHeartbeat, queueUpsert } from "@/services/queue.service";
import {
  assessInboundCoverage,
  logInboundSkip,
  phoneTail,
} from "@/services/wa-inbound-enqueue";
import {
  findSessionStartIndex,
  isBrosurDoc,
  pickAttachment,
  normalizeBrochureReply,
  cleanReplyBody,
  deniesMediaCapability,
  emptyMediaDelivery,
  guardUnverifiedMediaClaims,
  hasUnverifiedMediaClaim,
} from "@/services/reply-postprocess";
import { checkConversation } from "@/services/conversation-monitor.service";
import {
  type ChatSummaryStructured,
  LAST_TOPIC_VALUES,
  BOOKING_STATUS_VALUES,
  PAYMENT_STATUS_VALUES,
} from "@/ai/chat-summary.types";
import { findTrainingSignals } from "@/services/training-retrieval.service";
import { shouldSkipSopRetrieval } from "@/ai/router/message-gates";
import { runDeferred } from "@/lib/cf-context";
import { checkRoomAvailability } from "@/tools/availability.tool";
import {
  THANKS_WITH_BOOKING_CTA_REPLY,
  hasOpenQuote,
  isSoldOutReply,
  lastBotReplyWasClosing,
  mentionsWaitlist,
  buildWaitlistAcknowledgement,
} from "@/services/guest-retention.service";
import { registerWaitlistForThread } from "@/services/guest-retention-store";
import { retrieveRelevantSopContext } from "@/ai/rag.service";
import { getBookingState, isBookingConfirmationMessage, type BookingContext } from "@/ai/state-machine/booking-machine";
import {
  isStaffOutboundMetadata,
  latestAiResumeAt,
  resolveStaffSilenceMs,
  shouldSuppressGuestSendForStaffPause,
  effectivePauseForTurn,
  staffSilenceUntil,
  type SilenceMessage,
} from "@/services/wa-autoreply/staff-silence";
import { loadThreadHandoverSnapshot, shouldSuppressBotSend } from "@/services/wa-autoreply/handover-guard";
import {
  replaceEmptyRoomListPromise,
  replyPromisesRoomListWithoutItems,
} from "@/services/wa-autoreply/empty-room-list-guard";
import { ADMIN_HANDOFF_PAUSE_MS } from "@/services/wa-autoreply/admin-handoff";
import {
  confirmAwaitingBookingForPhone,
  decidePaymentProofTurn,
  PAYMENT_PROOF_OCR_WAIT_MS,
  PAYMENT_PROOF_STILL_CHECKING_REPLY,
  type PaymentProofTurnDecision,
} from "@/services/payment-proof-confirm";
import type { PaymentProofOcrInput } from "@/services/payment-proof-match";
import { buildPropertyFaqReply, ensureLocationCorrection, isCheckoutKeyTopic } from "@/services/property-faq";
import { isGuestCompletedPaymentStatement, completedPaymentStatementReply, PAYMENT_PROOF_RECENT_MS } from "@/ai/state-machine/booking-inline-answers";
import {
  offeredRoomFromReply,
  pendingFromStaffDeferral,
  planGuestArrivalTurn,
  readPendingStaffCheck,
  type ArrivalStaffAlert,
  type PendingStaffCheck,
} from "@/services/wa-autoreply/arrival-time-request";
import {
  buildRoomComparisonReply,
  isRoomComparisonQuestion,
} from "@/services/room-comparison";
import { buildRoomSharingReply } from "@/services/room-sharing-policy";
import { applyCombinationGuardToReply, isRoomSelectionMessage } from "@/services/wa-autoreply/combination-capacity-guard";
import { applyAnchoredStayFromSlots } from "@/services/wa-autoreply/anchored-stay";
import { dispatchBrochureDocument, isMediaOfferAcceptance } from "@/services/wa-autoreply/offer-acceptance";
import {
  AI_TIMEOUT_MS,
  FALLBACK_MESSAGE,
  MANAGER_FALLBACK_MESSAGE,
  TERMINAL_FALLBACK_MESSAGE,
  QUICK_ACK_MESSAGE,
  buildStateAwareFallback,
  pickAiBudgetMs,
  quickAckDelayMs,
  shouldArmQuickAck,
} from "@/services/wa-autoreply/runtime-policy";
import { createQuickAckGate, type QuickAckGate } from "@/services/wa-autoreply/quick-ack-gate";
import {
  MEDIA_FAST_PATH_ALREADY_SENT_REPLY,
  MEDIA_FAST_PATH_BROCHURE_REPLY,
  MEDIA_FAST_PATH_BROCHURE_ALREADY_SENT_REPLY,
  adaptMediaSlotQuestion,
  decideBrochureRepeat,
  inboundBurstText,
  mediaSlotsFromContext,
  planAffirmationAfterDeliveredMedia,
  planMediaFastPath,
  planRoomPhotos,
  roomsForPhotoPlan,
  type BrochureRepeatAction,
  type RoomPhotosPlan,
} from "@/services/wa-autoreply/media-fast-path";
import {
  BROCHURE_CAPTION,
  loadThreadBrochureSendTimes,
} from "@/services/wa-media-dedup";
import { isGeneralFacilityQuestion } from "@/lib/guest-media-request";
import {
  BROCHURE_BUCKET,
  BROCHURE_FILENAME,
  brochureLinkFallbackReply,
  isPdfUrl,
  pickBrochure,
  type BrochureFile,
} from "@/services/wa-autoreply/brochure-source";
import {
  generateSessionSummary,
  planSummaryWindow,
  regenerateThreadSummary,
  SUMMARY_MIN_MESSAGES,
  updateThreadSummary,
} from "@/services/wa-autoreply/session-summary";
import {
  SUMMARY_REGEN_COOLDOWN_MS,
  shouldForceSummary,
} from "@/services/wa-autoreply/session-summary-policy";
import {
  burstWantsMedia,
  shouldAnswerMediaWithAi,
  hasRecentPriceContext,
  isAvailabilityNeedDatesQuestion,
  isAvailabilitySourceContext,
  isExplicitBookingOrder,
  isPerRoomRentalClarification,
  isTonightReply,
  isUnitBedroomClarification,
  looksLikeBookingInquiry,
  mentionsExplicitDateSignal,
  messageOpensWithGreeting,
  availabilityCheckoutWasAssumed,
  parseAvailabilityDateRange,
  parseGuestCountFollowup,
  resolveDisplayedGuests,
  shouldUseDeterministicAvailability,
  type ParsedGuestCount,
} from "@/services/wa-autoreply/message-parsers";
import {
  buildAvailabilityNeedDatesReply,
  formatAvailabilityForGuestCount,
  appendCheckoutAssumedNote,
  formatAvailabilityReply,
  detectFocusRoomName,
  lastBotAskedGuestCount,
  repeatsLastBotReply,
} from "@/services/wa-autoreply/availability-formatters";
import {
  buildRecentAvailabilityNeedDatesReply,
  formatTonightAvailabilityReply,
} from "@/services/wa-autoreply/availability-context";
import { resolveLargeGroupStay, withLargeGroupHandoff } from "@/services/wa-autoreply/large-group-availability";
import { finishUnitBedroomParty, planUnitBedroomParty } from "@/services/wa-autoreply/unit-bedroom";
import {
  isConfiguredAdminPhone,
  isManagerInGuestMode,
  managerRoleOf,
  normalizePhone,
  resolveManagerByPhone,
  resolveManagerChannel,
  setManagerGuestMode,
} from "@/services/wa-autoreply/identity";
import { parseManagerModeSwitch } from "@/services/manager-chat/confirm";
import { hasExplicitAvailabilityInquiry, isRoomServiceMessage, planActiveRoomServiceRequest, planUnbookedAmenityReply } from "@/services/wa-autoreply/room-service-request";
import { answerWalkInArrivalQuestion, isWalkInArrivalQuestion } from "@/services/wa-autoreply/walk-in-arrival";

export {
  isConfiguredAdminPhone,
  isManagerInGuestMode,
  normalizePhone,
  resolveManagerByPhone,
};

/**
 * Load the guest's most recent active (pending/confirmed) booking for their
 * phone number, with the per-room rates locked in at booking time. Injected
 * into the agent context so price questions about an already-reserved stay are
 * answered from the agreed price rather than a fresh dynamic quote. Best-effort
 * and lightweight (indexed lookups); never throws — returns null on any issue.
 */
async function loadActiveBookingContext(
  phone: string,
  rooms: Array<{ id: string; name?: string | null }>,
): Promise<AgentContext["activeBooking"] | null> {
  try {
    const variants = phoneVariants(phone);
    if (variants.length === 0) return null;
    const { data: guestRows } = await (supabaseAdmin as any)
      .from("guests")
      .select("id")
      .in("phone", variants)
      .limit(20);
    const guestIds = ((guestRows ?? []) as Array<{ id: string }>).map((g) => g.id);
    if (guestIds.length === 0) return null;

    const { data: booking } = await (supabaseAdmin as any)
      .from("bookings")
      .select("id, reference_code, check_in, check_out, status, payment_status, total_amount, paid_amount")
      .in("guest_id", guestIds)
      .in("status", ["pending", "confirmed"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!booking?.reference_code) return null;

    const { data: brRows } = await (supabaseAdmin as any)
      .from("booking_rooms")
      .select("room_type_id, nightly_rate")
      .eq("booking_id", booking.id);

    const nameById = new Map<string, string>(
      (rooms ?? []).map((r) => [r.id, String(r.name ?? "Kamar")]),
    );
    const bookedRooms = ((brRows ?? []) as Array<{ room_type_id: string; nightly_rate: number }>).map((r) => ({
      name: nameById.get(r.room_type_id) ?? "Kamar",
      nightlyRate: Number(r.nightly_rate ?? 0),
    }));

    return {
      referenceCode: String(booking.reference_code),
      checkIn: String(booking.check_in),
      checkOut: String(booking.check_out),
      status: String(booking.status),
      paymentStatus: booking.payment_status ?? null,
      totalAmount: Number(booking.total_amount ?? 0),
      paidAmount: booking.paid_amount != null ? Number(booking.paid_amount) : null,
      rooms: bookedRooms,
    };
  } catch (e) {
    console.warn("[Autoreply] loadActiveBookingContext failed (non-fatal):", e);
    return null;
  }
}

/**
 * Pasangkan hasil pengiriman WA dengan log upaya kirim form booking.
 * Tool `generate_booking_form` menyisipkan baris `pending` di
 * `booking_form_send_logs` saat URL dibuat. Saat pesan berisi URL
 * `/booking/form/<token>` benar-benar dikirim (atau gagal), kami
 * memperbarui baris bersangkutan untuk audit di admin panel.
 */
async function updateBookingFormSendLog(args: {
  body: string;
  status: "sent" | "failed" | "superseded";
  failureReason?: string | null;
}): Promise<void> {
  try {
    const match = args.body.match(/\/booking\/form\/([A-Za-z0-9_-]+)/);
    if (!match) return;
    const token = match[1];
    const patch: Record<string, unknown> = { status: args.status };
    if (args.status === "sent") patch.sent_at = new Date().toISOString();
    if (args.failureReason !== undefined) patch.failure_reason = args.failureReason;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = supabaseAdmin as any;
    // Increment attempts kecuali superseded.
    if (args.status !== "superseded") {
      const { data: existing } = await admin
        .from("booking_form_send_logs")
        .select("attempts")
        .eq("token", token)
        .maybeSingle();
      patch.attempts = ((existing?.attempts as number | undefined) ?? 0) + 1;
    }
    await admin.from("booking_form_send_logs").update(patch).eq("token", token);
  } catch (e) {
    console.warn("[booking-form-log] update failed (non-fatal):", e);
  }
}


const QUICK_ACK_ENABLED = process.env.WA_QUICK_ACK_ENABLED !== "false";
const FAST_FAQ_ENABLED = process.env.WA_FAST_FAQ_ENABLED !== "false";
// (FAQ_BLOCK_RE & COMPLAINT_SIGNAL_RE pindah ke property-faq.ts — O3.)

type FastFaqResult = {
  guests?: ParsedGuestCount;
  reply: string;
  intent: string;
  /** Tanggal yang di-parse (untuk jalur ketersediaan) — dipersist ke
   *  conversation-state agar turn berikutnya (mis. tanya harga) tidak
   *  menanyakan tanggal lagi. */
  dates?: { checkIn: string; checkOut: string; checkoutAssumed?: boolean };
};

/**
 * Anggaran waktu untuk SATU attempt orchestrasi penuh (klasifikasi intent →
 * route → jalankan agent → tool calls → balasan teks). Dibuat ketat agar
 * request worker tidak hidup terlalu lama dan berubah menjadi zombie. Jika AI
 * belum menghasilkan jawaban dalam batas ini, alur mengirim fallback yang jelas
 * ke tamu, bukan menunggu retry panjang tanpa sinyal.
 */
// 18s (naik dari 14s, 3 Jul 2026): worst case realistis = classifier LLM
// fallback ~5s + 2 ronde LLM @6.5s + tool/DB — 14s memotong percakapan
// booking berat dan memicu fallback "sistem sibuk". 18s masih di bawah
// HANDLE_ONE_DEADLINE_MS dan timeout klien penggerak (pg_net 30s,
// cron-job.org 30s).
const HANDLE_ONE_DEADLINE_MS = 26_000;
// Retry penuh menggandakan rakit prompt/retrieval/tool orchestration di runtime
// Cloudflare yang CPU-nya ketat. Biarkan retry terjadi di level queue, bukan
// mengulang orchestration berat dalam satu request worker.
const AI_MAX_ATTEMPTS = 1;
const PER_ROOM_RENTAL_REPLY = "Betul Kak, kami sewa per kamar dengan tarif harian.";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type AutoreplyOutcome =
  | "ok"
  | "skipped_config"
  | "context_error"
  | "no_api_key"
  | "send_failed"
  | "already_done"
  | "not_claimed"
  /** AI tidak menghasilkan balasan, tapi antrian masih punya sisa percobaan —
   *  entry dijadwalkan ulang, TIDAK ada pesan menyerah yang dikirim ke tamu. */
  | "ai_no_reply"
  /** AI gagal karena kredit gateway habis/diblokir (402/403) dan tidak ada
   *  failover yang berhasil — retry hanya memperbesar lonjakan 402. */
  | "ai_credit_exhausted"
  | "fatal";


/**
 * Cermin dari `wa_conversation_queue.max_attempts` (DEFAULT 3, migrasi
 * 20260520100000_conversation_queue_v2.sql). Dipakai untuk memutuskan apakah
 * masih ada percobaan tersisa sebelum menyerah ke tamu.
 */
const QUEUE_MAX_ATTEMPTS = 3;

/**
 * Generate reply and send via WhatsApp gateway (no queue claim required).
 *
 * `onBeforeAttempt` runs right before each AI attempt — the drain worker uses
 * it to send a queue heartbeat so a slow-but-alive run isn't reaped as a zombie.
 */
// ── Summarizer tuning knobs ─────────────────────────────────────────────────
/**
 * Minimum interval between two summary regenerations for the same thread.
 * Dinaikkan dari 1 menit → 3 menit karena summarizer kini berjalan setiap
 * turn (bukan hanya di batas sesi). Cooldown ini yang menjaga biaya LLM tetap
 * terkendali: tanpa ini, percakapan cepat 20 pesan bisa memicu belasan
 * panggilan summary ekstra ke gateway. Kata kunci penting (FORCE_SUMMARY_KEYWORDS)
 * tetap bisa meng-override cooldown agar konteks kritikal selalu fresh.
 */
function shouldLoadHeavyRetrieval(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return false;
  // Sapaan, terima kasih, emoji, dan media tanpa caption tidak perlu embedding.
  if (shouldSkipSopRetrieval(message)) return false;
  if (/^(halo|hai|hi|hello|pagi|siang|sore|malam|assalamualaikum|terima kasih|makasih|thanks|ok|oke|sip|baik)\b[.!?\s]*$/i.test(text)) {
    return false;
  }
  if (/^(saya )?(dapat|dapet|lihat|nemu).*\b(tiktok|tik tok|instagram|ig|facebook|fb|google|maps?)\b/i.test(text)) {
    return false;
  }
  if (text.length <= 18 && /^(ya|iya|ok|oke|sip|baik|bisa|boleh|lanjut|ready)\b/i.test(text)) {
    return false;
  }
  return true;
}

// (buildFastFaqReply dikonsolidasi ke buildPropertyFaqReply di
//  src/services/property-faq.ts — O3, 3 Jul 2026.)

/** Heuristik ringan: pesan tamu bernada booking_inquiry (tanya
 *  ketersediaan/harga/kamar) walau tanpa kata kunci tanggal. Dipakai untuk
 *  fast-path kontekstual yang meminjam tanggal dari state sebelumnya. */
/**
 * PERINTAH booking eksplisit ("saya pesan kamar deluxe tanggal 9-11 dengan
 * 1 extrabed") — HARUS ditangani alur booking (AI + state machine), BUKAN
 * fast-path availability yang hanya mengirim ulang daftar kamar. Insiden
 * 4 Jul 2026: perintah tamu ditelan dua kali oleh fast-path kontekstual
 * sehingga booking tidak pernah dimulai.
 */
async function buildDeterministicAvailabilityReply(params: {
  message: string;
  rooms: any[];
  property: any;
  origin: string;
  bookingSlots?: Record<string, unknown> | null;
}): Promise<FastFaqResult | null> {
  if (!shouldUseDeterministicAvailability(params.message)) return null;
  if (!hasExplicitAvailabilityInquiry(params.message)) return null;
  // Perintah booking eksplisit → serahkan ke alur booking, jangan balas daftar.
  if (isExplicitBookingOrder(params.message, params.rooms ?? [])) return null;
  const today = todayWIB();
  const range = parseAvailabilityDateRange(params.message, today);
  if (!range) return null;

  const raw = await checkRoomAvailability(
    { check_in: range.checkIn, check_out: range.checkOut },
    {
      supabasePublic: supabasePublic as any,
      supabaseAdmin: supabaseAdmin as any,
      rooms: params.rooms,
      property: params.property,
      today,
      origin: params.origin,
    } as any,
  );

  const focusRoom = detectFocusRoomName(
    params.message,
    (params.rooms ?? []).map((r: any) => String(r?.name ?? "")),
  );
  const guests = resolveDisplayedGuests(params.message, params.bookingSlots);
  const result = formatAvailabilityReply(
    raw,
    messageOpensWithGreeting(params.message),
    focusRoom,
    guests,
  );
  // Lampirkan tanggal yang di-parse agar caller bisa mempersist-nya ke
  // conversation-state. Tanpa ini, tanggal hilang karena jalur deterministik
  // melewati orchestrator (satu-satunya tempat slot biasanya disimpan).
  if (result) {
    result.dates = {
      checkIn: range.checkIn,
      checkOut: range.checkOut,
      checkoutAssumed: availabilityCheckoutWasAssumed(params.message, today),
    };
    // Checkout belum disebut → ungkapkan asumsi sejak jawaban availability pertama.
    if (result.dates.checkoutAssumed) result.reply = appendCheckoutAssumedNote(result.reply, range.checkOut);
    if (guests) result.guests = guests;
  }
  return result;
}

/**
 * Fast-path kontekstual untuk intent `booking_inquiry`: pertanyaan
 * ketersediaan/harga yang TIDAK menyebut tanggal secara eksplisit, tetapi
 * tanggal check-in/check-out sudah tersimpan di booking-state atau chat
 * summary dari turn sebelumnya. Tanpa jalur ini, orkestrator agent penuh
 * (LLM + tools) yang p95-nya ~15 s ikut menghitung ketersediaan — beban
 * yang tak perlu dan berisiko zombie di Cloudflare Worker saat traffic
 * tinggi. Semua data dihitung dari `checkRoomAvailability` (deterministik).
 */
async function buildContextualBookingInquiryReply(params: {
  message: string;
  rooms: any[];
  property: any;
  origin: string;
  bookingSlots?: Record<string, unknown> | null;
  chatSummary?: { check_in?: unknown; check_out?: unknown; guest_count?: unknown } | null;
}): Promise<FastFaqResult | null> {
  if (!looksLikeBookingInquiry(params.message) && !isPricelistAsk(params.message)) return null;
  if (!hasExplicitAvailabilityInquiry(params.message)) return null;
  // Perintah booking eksplisit → serahkan ke alur booking, jangan balas daftar.
  if (isExplicitBookingOrder(params.message, params.rooms ?? [])) return null;

  const today = todayWIB();
  // Prioritas: tanggal yang di-parse dari pesan → slot booking aktif →
  // ringkasan chat. Kalau pesan baru menyebut tanggal, jalur deterministik
  // "biasa" (buildDeterministicAvailabilityReply) sudah lebih dulu menang;
  // di sini kita hanya menutup celah saat pesan tanpa tanggal.
  const explicitRange = parseAvailabilityDateRange(params.message, today);
  // Rem keselamatan (insiden 7 Agu 2026): tamu menyebut "tanggal 8 Agustus 2026"
  // tetapi parser gagal, lalu jalur ini memakai tanggal sesi lama (18–19 Sep)
  // dan bot menjawab ketersediaan untuk tanggal yang salah. Bila pesan JELAS
  // menyebut tanggal namun tidak bisa di-parse, serahkan ke agent penuh supaya
  // ia mengonfirmasi tanggal — jangan menebak dengan tanggal basi.
  if (!explicitRange && mentionsExplicitDateSignal(params.message)) return null;
  const slotCheckIn = typeof params.bookingSlots?.checkIn === "string" ? params.bookingSlots?.checkIn as string : null;
  const slotCheckOut = typeof params.bookingSlots?.checkOut === "string" ? params.bookingSlots?.checkOut as string : null;
  const summaryCheckIn = typeof params.chatSummary?.check_in === "string" ? params.chatSummary?.check_in as string : null;
  const summaryCheckOut = typeof params.chatSummary?.check_out === "string" ? params.chatSummary?.check_out as string : null;

  const checkIn = explicitRange?.checkIn ?? slotCheckIn ?? summaryCheckIn;
  const checkOut = explicitRange?.checkOut ?? slotCheckOut ?? summaryCheckOut;
  if (!checkIn || !checkOut) return null;

  // Tolak tanggal lampau — biarkan agent menjelaskan supaya tidak terkesan
  // menutupi kesalahan slot lama yang belum dibersihkan.
  if (checkIn < today) return null;

  // Hanya pakai jumlah tamu bila tamu MENYEBUTKANNYA pada pesan saat ini.
  // Sebelumnya kita ikut mengambil guest_count dari ringkasan sesi lama,
  // sehingga daftar tipe kamar difilter kapasitas prematur (mis. hanya
  // Deluxe untuk 2 tamu) dan tamu tidak diberi tahu tipe lain yang ada.
  const guests = resolveDisplayedGuests(params.message, params.bookingSlots);
  const adults = guests?.adults;
  const children = guests?.children ?? 0;

  let raw: string;
  try {
    raw = await checkRoomAvailability(
      { check_in: checkIn, check_out: checkOut, adults, children },
      {
        supabasePublic: supabasePublic as any,
        supabaseAdmin: supabaseAdmin as any,
        rooms: params.rooms,
        property: params.property,
        today,
        origin: params.origin,
      } as any,
    );
  } catch (e) {
    console.warn("[Autoreply] contextual booking_inquiry checkAvailability failed:", e);
    return null;
  }

  // Kalau kita punya jumlah tamu, format lebih kaya (dengan kapasitas + extra
  // bed). Kalau tidak, format ringkas seperti availability biasa.
  const greet = messageOpensWithGreeting(params.message);
  const result = adults
    ? formatAvailabilityForGuestCount(raw, { adults, children, total: adults + children })
    : formatAvailabilityReply(
        raw,
        greet,
        detectFocusRoomName(
          params.message,
          (params.rooms ?? []).map((r: any) => String(r?.name ?? "")),
        ),
      );

  if (result) {
    result.dates = {
      checkIn,
      checkOut,
      ...(explicitRange
        ? { checkoutAssumed: availabilityCheckoutWasAssumed(params.message, today) }
        : {}),
    };
    if (result.dates.checkoutAssumed) result.reply = appendCheckoutAssumedNote(result.reply, checkOut);
    result.intent = `${result.intent}_contextual`;
    if (guests) result.guests = guests;
  }
  return result;
}

function availabilitySlotPatch(result: {
  dates?: { checkIn: string; checkOut: string; checkoutAssumed?: boolean };
  guests?: ParsedGuestCount;
}) {
  if (!result.dates) return null;
  const patch: Record<string, unknown> = {
    checkIn: result.dates.checkIn,
    checkOut: result.dates.checkOut,
  };
  // jsonb || tidak menghapus kunci lama. Rentang eksplisit harus mematikan
  // asumsi 1 malam; satu tanggal harus menyalakannya supaya ringkasan
  // berikutnya menanyakan check-out.
  if (typeof result.dates.checkoutAssumed === "boolean") {
    patch.checkoutAssumed = result.dates.checkoutAssumed;
  }
  if (result.guests) {
    patch.partialAdults = result.guests.adults;
    patch.partialChildren = result.guests.children;
  }
  return patch;
}


/**
 * Fast-path deterministik untuk intent ringan yang jawabannya sudah ada di
 * profil properti (greeting, thanks, bye, alamat/lokasi, kontak, policy
 * check-in/checkout). Sebelum ini, semua intent tersebut ikut lewat
 * orchestrator LLM (p95 ~10 s). Sekarang: match regex ringan → template
 * balasan langsung dari kolom `properties`. Return `null` bila tidak cocok.
 */
// (buildDeterministicPropertyFaqReply dikonsolidasi ke buildPropertyFaqReply
//  di src/services/property-faq.ts — O3, 3 Jul 2026.)


async function buildGuestCountAfterAvailabilityReply(params: {
  message: string;

  rooms: any[];
  property: any;
  origin: string;
  dates?: { checkIn?: unknown; checkOut?: unknown; checkoutAssumed?: unknown } | null;
  messages: Array<{ direction: string; body?: string }>;
}): Promise<FastFaqResult | null> {
  if (isUnitBedroomClarification(params.message)) return null;
  if (!lastBotAskedGuestCount(params.messages)) return null;
  const guests = parseGuestCountFollowup(params.message);
  if (!guests) return null;

  const checkIn = typeof params.dates?.checkIn === "string" ? params.dates.checkIn : null;
  const checkOut = typeof params.dates?.checkOut === "string" ? params.dates.checkOut : null;
  if (!checkIn || !checkOut) return null;

  const today = todayWIB();
  const raw = await checkRoomAvailability(
    {
      check_in: checkIn,
      check_out: checkOut,
      adults: guests.adults,
      children: guests.children,
    },
    {
      supabasePublic: supabasePublic as any,
      supabaseAdmin: supabaseAdmin as any,
      rooms: params.rooms,
      property: params.property,
      today,
      origin: params.origin,
    } as any,
  );

  const result = formatAvailabilityForGuestCount(raw, guests);
  if (result) {
    const checkoutAssumed = params.dates?.checkoutAssumed === true;
    result.guests = guests;
    result.dates = { checkIn, checkOut, ...(checkoutAssumed ? { checkoutAssumed: true } : {}) };
    // Checkout belum disebut tamu → sebutkan asumsinya agar bisa dikoreksi.
    if (checkoutAssumed) result.reply = appendCheckoutAssumedNote(result.reply, checkOut);
  }
  return result;
}

/**
 * Tanggal + rombongan yang tidak muat di satu kamar: susun penawaran dari
 * tool ketersediaan, tanpa loop LLM. Di atas 8 tamu, booking tidak dibuat
 * dan kalimat penutup menyerahkan ke staf.
 */
async function buildUnitBedroomPartyReply(params: {
  message: string;
  rooms: any[];
  property: any;
  origin: string;
  bookingSlots?: Record<string, unknown> | null;
  chatSummary?: { check_in?: unknown; check_out?: unknown } | null;
}): Promise<FastFaqResult | null> {
  const today = todayWIB();
  const plan = planUnitBedroomParty({
    message: params.message,
    rooms: params.rooms ?? [],
    today,
    slots: params.bookingSlots,
    summary: params.chatSummary,
  });
  if (!plan) return null;
  if (plan.kind === "reply") {
    return { reply: plan.reply, intent: plan.intent, guests: plan.guests };
  }

  let raw: string;
  try {
    raw = await checkRoomAvailability(
      {
        check_in: plan.dates.checkIn,
        check_out: plan.dates.checkOut,
        adults: plan.guests.adults,
        children: plan.guests.children,
      },
      {
        supabasePublic: supabasePublic as any,
        supabaseAdmin: supabaseAdmin as any,
        rooms: params.rooms,
        property: params.property,
        today,
        origin: params.origin,
      } as any,
    );
  } catch (e) {
    console.warn("[Autoreply] unit-bedroom availability failed:", e);
    return null;
  }

  const done = finishUnitBedroomParty(plan, raw);
  if (!done) return null;
  if (plan.dates.checkoutAssumed) done.reply = appendCheckoutAssumedNote(done.reply, plan.dates.checkOut);
  return done;
}

async function buildLargeGroupAvailabilityReply(params: {
  message: string;
  messages: Array<{ direction: string; body?: string }>;
  rooms: any[];
  property: any;
  origin: string;
  bookingSlots?: Record<string, unknown> | null;
  chatSummary?: { check_in?: unknown; check_out?: unknown } | null;
}): Promise<FastFaqResult | null> {
  const today = todayWIB();
  const plan = resolveLargeGroupStay({
    message: params.message,
    today,
    messages: params.messages,
    slots: params.bookingSlots,
    summary: params.chatSummary,
    rooms: (params.rooms ?? []).map((room) => ({
      name: room?.name,
      capacity: room?.capacity ?? room?.max_occupancy,
      extrabed_capacity: room?.extrabed_capacity,
    })),
  });
  if (!plan) return null;

  let raw: string;
  try {
    raw = await checkRoomAvailability(
      {
        check_in: plan.checkIn,
        check_out: plan.checkOut,
        adults: plan.guests.adults,
        children: plan.guests.children,
      },
      {
        supabasePublic: supabasePublic as any,
        supabaseAdmin: supabaseAdmin as any,
        rooms: params.rooms,
        property: params.property,
        today,
        origin: params.origin,
      } as any,
    );
  } catch (e) {
    console.warn("[Autoreply] large-group availability failed:", e);
    return null;
  }

  const result = formatAvailabilityForGuestCount(raw, plan.guests);
  if (!result) return null;
  result.reply = withLargeGroupHandoff(result.reply, plan.guests.total);
  result.guests = plan.guests;
  result.dates = {
    checkIn: plan.checkIn,
    checkOut: plan.checkOut,
    checkoutAssumed: plan.checkoutAssumed,
  };
  if (plan.checkoutAssumed) result.reply = appendCheckoutAssumedNote(result.reply, plan.checkOut);
  result.intent = "deterministic_large_group_availability";
  return result;
}

async function buildTonightPriceReply(params: {
  rooms: any[];
  property: any;
  origin: string;
}): Promise<FastFaqResult | null> {
  const checkIn = todayWIB();
  const checkOut = nextDay(checkIn);
  const raw = await checkRoomAvailability(
    { check_in: checkIn, check_out: checkOut },
    {
      supabasePublic: supabasePublic as any,
      supabaseAdmin: supabaseAdmin as any,
      rooms: params.rooms,
      property: params.property,
      today: checkIn,
      origin: params.origin,
    } as any,
  );

  return formatTonightAvailabilityReply(raw, checkIn, checkOut);
}

/** Hard cap on persisted `short_summary` length (chars). Prevents prompt bloat. */
export { regenerateThreadSummary };

/** Daftar file brosur untuk `pickAttachment`, termasuk bila retrieval SOP dilewati. */
async function loadBrosurAttachmentFiles(): Promise<{ name: string; url: string }[]> {
  const supabaseUrl = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
  const { data: brosurDocs } = await (supabaseAdmin as any)
    .from("sop_documents")
    .select("name, file_path, doc_category, storage_bucket")
    .order("created_at", { ascending: true })
    .limit(40);
  let files = ((brosurDocs ?? []) as any[])
    .filter(isBrosurDoc)
    .filter((d) => d.file_path)
    .map((d) => {
      const bucket = (d.storage_bucket as string | undefined)?.trim() || "sop-documents";
      const url = `${supabaseUrl}/storage/v1/object/public/${bucket}/${d.file_path}`;
      return { name: isPdfUrl(url) ? BROCHURE_FILENAME : d.name, url };
    });
  if (!files.some((f) => isPdfUrl(f.url))) {
    const fallbackBrochure = await loadPublicBrochure().catch(() => null);
    if (fallbackBrochure) {
      files = [{ name: fallbackBrochure.name, url: fallbackBrochure.url }, ...files];
    }
  }
  return files;
}

type BrochureSendOutcome =
  | { status: "sent"; file: BrochureFile }
  | { status: "already_sent"; file: BrochureFile }
  | { status: "failed"; file: BrochureFile; error: string | null }
  | { status: "unavailable" };

/**
 * Kirim brosur PDF sebagai dokumen WhatsApp. Keputusan "sudah dikirim" /
 * kirim ulang ada di `decideBrochureRepeat` (jejak thread, 30 menit, plafon
 * 3/24 jam) — fungsi ini tidak menahan kiriman berdasarkan caption nomor.
 */
async function sendBrochureFastPath(
  token: string,
  target: string,
  phone: string,
  threadId?: string | null,
): Promise<BrochureSendOutcome> {
  const { sendGuestWhatsApp } = await import("@/services/guest-whatsapp.service");
  const dispatched = await dispatchBrochureDocument(phone || target, {
    loadBrochure: loadPublicBrochure,
    sendDocument: (to, caption, opts) => sendGuestWhatsApp(to, caption, opts),
  });
  if (dispatched.status === "unavailable") {
    console.warn("[Autoreply] brosur PDF tidak ditemukan (env/sop_documents/bucket brosur)");
    return { status: "unavailable" };
  }
  if (dispatched.status === "failed") {
    console.warn(`[Autoreply] brosur document send failed: ${dispatched.error}`);
    return { status: "failed", file: dispatched.file, error: dispatched.error };
  }
  const file = dispatched.file;
  // Catat dokumen di `whatsapp_messages` supaya muncul di inbox admin. Tanpa
  // baris ini brosur hanya ada di `whatsapp_meta_outbound` dan admin melihat
  // "Ini brosurnya ya Kak" tanpa file (laporan 1 Okt 2026). Jangan beri
  // `queue_entry_id`: dedup final-reply akan menganggap turn sudah terjawab.
  if (threadId) {
    try {
      await saveOutboundMessage(supabaseAdmin, {
        threadId,
        body: BROCHURE_CAPTION,
        metadata: {
          agent: "system",
          agent_key: "brochure-fast-path",
          source: "bot_brochure",
          media_type: "document",
          mime_type: "application/pdf",
          file_name: file.name,
          media_url: file.url,
          send_status: "sent",
        } as any,
      });
    } catch (e) {
      console.warn("[Autoreply] brochure outbound row failed (non-fatal):", e);
    }
  }
  return { status: "sent", file };
}

export async function executeAutoreplyForPhone(
  phone: string,
  origin: string,
  onBeforeAttempt?: () => Promise<void>,
  queueEntryId?: string,
  onReplyCommitted?: () => Promise<void>,
  queueAttempt = 1,
): Promise<AutoreplyOutcome> {
  const workerStartedAt = Date.now();
  const deferredAfterReply: Array<{ label: string; task: () => Promise<unknown> }> = [];
  const deferAfterReply = (label: string, task: () => Promise<unknown>) => {
    deferredAfterReply.push({ label, task });
  };
  // Alert staf dimulai segera (paralel dengan balasan tamu) dan ditunggu
  // sebelum fungsi kembali. waitUntil tidak dipakai: di produksi janji itu
  // sering terputus sebelum WhatsApp ke staf terkirim.
  const staffNotifyTasks: Promise<void>[] = [];
  const finishStaffNotifies = async () => {
    if (staffNotifyTasks.length === 0) return;
    await Promise.all(staffNotifyTasks.splice(0));
  };
  const flushDeferredAfterReply = async () => {
    await finishStaffNotifies();
    for (const deferred of deferredAfterReply) {
      void runDeferred(deferred.label, deferred.task);
    }
  };
  const markReplyCommitted = async () => {
    if (!onReplyCommitted) return;
    try {
      await onReplyCommitted();
    } catch (e) {
      console.warn("[Autoreply] Early queue completion failed (will retry after return):", e);
    }
  };

  const { data: ctx, error: ctxErr } = await (supabaseAdmin as any).rpc("get_autoreply_context", { p_phone: phone });

  if (ctxErr || !ctx) {
    console.error(`[Autoreply] Context failed for ${phone}`, ctxErr);
    try {
      const { notifyRpcFailure } = await import("@/services/manager-notifier.service");
      await notifyRpcFailure(supabaseAdmin as any, {
        rpcName: "get_autoreply_context",
        errorMessage: ctxErr?.message ?? (ctx ? null : "empty context"),
        context: { phone, origin, queueEntryId },
      });
    } catch (_) {
      // notifikasi tidak boleh mengganggu alur
    }
    return "context_error";
  }

  const c = ctx as any;
  const sendTarget = String(c.send_target || c.external_chat_id || phone);
  const channel = await resolveManagerChannel(phone);
  const rawManager = channel.kind === "guest" ? null : channel.manager;
  // Mode tamu hanya jika manajer terdaftar mengaktifkannya (manager_test_modes).
  // Nomor resmi Meta tidak lagi memaksa semua pengirim ke alur tamu —
  // nomor aktif di property_managers dilayani Asisten Admin.
  if (rawManager && c.thread_id) {
    try {
      const { data: lastIn } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("body")
        .eq("thread_id", c.thread_id)
        .eq("direction", "in")
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const modeSwitch = parseManagerModeSwitch(String(lastIn?.body ?? ""));
      if (modeSwitch) {
        await setManagerGuestMode(rawManager.phone, modeSwitch === "guest");
        await setManagerGuestMode(phone, modeSwitch === "guest");
        const switchReply = modeSwitch === "guest"
          ? "Mode tamu aktif. Pesan berikutnya dilayani seperti tamu (termasuk tes booking). Ketik mode manajer untuk kembali ke Asisten Admin."
          : "Mode manajer aktif. Ketik bantuan untuk daftar perintah.";
        const { sendGuestWhatsApp } = await import("@/services/guest-whatsapp.service");
        await sendGuestWhatsApp(sendTarget || phone, switchReply);
        if (c.thread_id) {
          try {
            await saveOutboundMessage(supabaseAdmin, {
              threadId: c.thread_id,
              body: switchReply,
              metadata: { agent: "system", agent_key: "manager-mode-switch", source: "manager_chat" } as any,
            });
          } catch (e) {
            console.warn("[Autoreply] mode-switch outbound row failed:", e);
          }
        }
        await markReplyCommitted();
        return "ok";
      }
    } catch (e) {
      console.warn("[Autoreply] manager mode-switch check failed:", e);
    }
  }
  const guestModeActive = channel.kind === "guest_mode";
  const manager = channel.kind === "manager" ? channel.manager : null;
  const metrics = {
    workerStartedAt,
    contextLoadedAt: Date.now(),
    aiStartedAt: 0,
    aiFinishedAt: 0,
    sendStartedAt: 0,
    sendFinishedAt: 0,
    ackSentAt: 0,
  };

  // ── Mode selection ──────────────────────────────
  let mode = "guest"; // Default
  if (manager) {
    mode = "admin";
  }

  const isManager = mode === "admin";
  // Akhir jeda staf yang sengaja dilewati giliran ini (konfirmasi booking).
  let staffSilenceBypassUntil: string | null = null;
  if (!isManager && c.thread_id) {
    try {
      // Jendela diam mengikuti setelan AI Lab (bukan konstanta 1 jam). Ambil
      // outbound sejauh jeda handoff supaya perintah /ai staf ikut terbaca.
      const silenceMs = await resolveStaffSilenceMs(supabaseAdmin as any);
      const lookbackMs = Math.max(silenceMs, ADMIN_HANDOFF_PAUSE_MS);
      const since = new Date(Date.now() - lookbackMs).toISOString();
      const { data: recentOut } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("direction, sent_at, metadata, body")
        .eq("thread_id", c.thread_id)
        .eq("direction", "out")
        .gte("sent_at", since);
      const outRows = (recentOut ?? []) as Array<{ direction?: string; sent_at?: string; metadata?: unknown; body?: string }>;
      // Staf mengetik /ai di chat tamu → akhiri jeda handoff yang masih berjalan.
      const resumeAt = latestAiResumeAt(outRows);
      if (resumeAt !== null) {
        try {
          const { data: th } = await (supabaseAdmin as any)
            .from("whatsapp_threads")
            .select("ai_paused_until")
            .eq("id", c.thread_id)
            .maybeSingle();
          const pausedUntil = (th as { ai_paused_until?: string | null } | null)?.ai_paused_until ?? null;
          if (pausedUntil && Date.parse(pausedUntil) > resumeAt) {
            await (supabaseAdmin as any).from("whatsapp_threads").update({ ai_paused_until: null }).eq("id", c.thread_id);
            console.info(`[Autoreply] /ai dari staf — jeda bot diakhiri untuk ${phone.slice(-6)}`);
          }
        } catch (resumeErr) {
          console.warn("[Autoreply] /ai resume failed (non-fatal):", resumeErr);
        }
      }
      const silenceUntil = staffSilenceUntil(outRows, Date.now(), silenceMs);
      if (silenceUntil) {
        // Insiden Syahrul Alwi 5 Nov 2026: admin kirim "sudah terima pembayaran"
        // SEBELUM ada row bookings → staff silence 1 jam. Tamu balas "sudah sesuai"
        // tidak pernah sampai state machine. Konfirmasi aktif di CONFIRMING_BOOKING
        // harus tetap dilayani agar booking + invoice bisa dibuat.
        let bypassStaffSilence = false;
        try {
          const active = await getBookingState(supabaseAdmin as any, phone);
          if (active.state === "CONFIRMING_BOOKING") {
            const { data: lastIn } = await (supabaseAdmin as any)
              .from("whatsapp_messages")
              .select("body")
              .eq("thread_id", c.thread_id)
              .eq("direction", "in")
              .order("sent_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            const body = String((lastIn as { body?: string } | null)?.body ?? "");
            if (isBookingConfirmationMessage(body)) {
              bypassStaffSilence = true;
              staffSilenceBypassUntil = silenceUntil;
              console.info(
                `[Autoreply] Staff silence bypass — CONFIRMING_BOOKING confirmation for ${phone.slice(-6)}`,
              );
            }
          }
        } catch (bypassErr) {
          console.warn("[Autoreply] staff silence bypass check failed (non-fatal):", bypassErr);
        }
        if (!bypassStaffSilence) {
          // Jangan memperpendek jeda handoff (6 jam) dengan jeda staf (1 jam).
          let mergedPause = silenceUntil;
          try {
            const { data: pauseRow } = await (supabaseAdmin as any)
              .from("whatsapp_threads")
              .select("ai_paused_until")
              .eq("id", c.thread_id)
              .maybeSingle();
            const { laterPause } = await import("@/services/wa-autoreply/admin-handoff");
            mergedPause = laterPause(
              (pauseRow as { ai_paused_until?: string | null } | null)?.ai_paused_until,
              silenceUntil,
            ) ?? silenceUntil;
          } catch (mergeErr) {
            console.warn("[Autoreply] staff silence pause merge failed (non-fatal):", mergeErr);
          }
          await (supabaseAdmin as any)
            .from("whatsapp_threads")
            .update({ ai_paused_until: mergedPause })
            .eq("id", c.thread_id);
          console.info(`[Autoreply] Staff replied recently — staying quiet for ${phone.slice(-6)}`);
          return "skipped_config";
        }
      }
    } catch (e) {
      console.warn("[Autoreply] staff silence check failed (non-fatal):", e);
    }
  }
  if ((!isManager && !c.auto_reply_enabled) || !isMetaConfigured()) {
    return "skipped_config";
  }

  // Ack "Sebentar Kak…" hanya untuk lookup yang masih berjalan setelah ~3 dtk.
  // Sapaan/basa-basi tidak dijadwalkan. Timer dibatalkan begitu jawaban ada;
  // kalau kirim ack sudah diklaim, balasan menunggu Meta ack selesai.
  let reply: string | null = null;
  let quickAck: QuickAckGate = createQuickAckGate({
    enabled: false,
    delayMs: 0,
    prepare: async () => null,
    send: async () => {},
  });
  const adoptReply = (text: string) => {
    reply = text;
    quickAck.noteAnswerReady();
  };
  // Handoff ke admin: tiket + jeda bot di thread (inline), notifikasi setelah balasan.
  let adminHandoffDone = false;
  const startAdminHandoff = async (
    kind: import("@/services/wa-autoreply/admin-handoff").AdminHandoffKind,
    triggerMessage: string,
    opts: {
      notify?: boolean;
      onlyIfNoPaymentProofAlert?: boolean;
      pauseMs?: number;
      requestedTime?: string | null;
      roomLabel?: string | null;
      standardTime?: string | null;
      urgent?: boolean;
      preserveBookingState?: boolean;
    } = {},
  ) => {
    if (adminHandoffDone) return;
    adminHandoffDone = true;
    try {
      const { triggerAdminHandoff } = await import("@/services/wa-autoreply/admin-handoff");
      let ctxForTicket: unknown = {};
      try {
        const { data: bs } = await (supabaseAdmin as any).rpc("get_active_booking_state", { p_phone: phone });
        ctxForTicket = (bs as { context?: unknown } | null)?.context ?? {};
      } catch {
        /* konteks opsional */
      }
      const res = await triggerAdminHandoff(supabaseAdmin as any, {
        phone,
        threadId: c.thread_id ?? null,
        kind,
        triggerMessage,
        guestName: c.display_name ?? c.guest_name ?? null,
        context: ctxForTicket,
        // Tiket dibuat di sini. WhatsApp/push staf diantrekan dan ditunggu
        // finishStaffNotifies sebelum fungsi kembali — bukan lewat waitUntil,
        // yang di produksi sering terputus (7 Des 2026, thread 7c56e643).
        notify: false,
        pauseMs: opts.pauseMs,
        requestedTime: opts.requestedTime,
        roomLabel: opts.roomLabel,
        standardTime: opts.standardTime,
        urgent: opts.urgent,
        preserveBookingState: opts.preserveBookingState === true,
      });
      console.info(`[Autoreply] Admin handoff (${kind}) for ${phone.slice(-6)}; paused until ${res.pausedUntil ?? "-"}`);
      if (opts.notify !== false) {
        if (opts.onlyIfNoPaymentProofAlert) {
          const tail = String(phone).replace(/\D/g, "").slice(-9);
          const since = new Date(Date.now() - 15 * 60_000).toISOString();
          const { data: logged } = await (supabaseAdmin as any)
            .from("notification_logs")
            .select("id")
            .eq("event_type", "payment_proof")
            .gte("created_at", since)
            .ilike("message", `%${tail}%`)
            .limit(1);
          if (Array.isArray(logged) && logged.length > 0) return;
        }
        const { notifyAdminHandoff } = await import("@/services/manager-notifier.service");
        staffNotifyTasks.push(notifyAdminHandoff(supabaseAdmin as any, {
          kind,
          phone,
          guestName: c.display_name ?? c.guest_name ?? null,
          bookingCode: ((ctxForTicket ?? {}) as { bookingCode?: string }).bookingCode ?? null,
          trigger: triggerMessage,
          threadId: c.thread_id ?? null,
          pauseUntil: res.pausedUntil,
          ticketId: res.ticketId,
          requestedTime: opts.requestedTime ?? null,
          roomLabel: opts.roomLabel ?? null,
          standardTime: opts.standardTime ?? null,
          urgent: opts.urgent === true,
        }).then(() => undefined, (e) => {
          console.warn("[Autoreply] admin handoff notify failed (non-fatal):", e);
        }));
      }
    } catch (e) {
      console.warn("[Autoreply] admin handoff failed (non-fatal):", e);
    }
  };
  /**
   * Baca ulang jeda/tiket tepat sebelum kirim. Giliran yang sudah memulai
   * handoff (`adminHandoffDone`) tetap boleh mengirim SATU kalimat serah-terima.
   * Gagal baca tidak menekan — jangan membisukan semua tamu saat DB berkedip.
   */
  const guestSendBlockedByHandover = async (): Promise<boolean> => {
    if (isManager || adminHandoffDone) return false;
    try {
      const snap = await loadThreadHandoverSnapshot(supabaseAdmin as any, {
        threadId: c.thread_id,
        phone,
      });
      return shouldSuppressBotSend({
        ...snap,
        aiPausedUntil: effectivePauseForTurn(snap.aiPausedUntil, staffSilenceBypassUntil),
      });
    } catch (e) {
      console.warn("[Autoreply] handover re-check failed (non-fatal):", e);
      return false;
    }
  };
  const earlyInbound =
    [...((c.messages ?? []) as Array<{ direction?: string; body?: string }>)]
      .reverse()
      .find((m) => m.direction === "in")?.body ?? "";
  const ackEntryId = queueEntryId ?? "";
  const supersedeAckRow = async (ackRowId: string | null) => {
    if (!ackRowId) return;
    try {
      await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .update({
          metadata: {
            agent: "system",
            agent_key: "quick-ack",
            is_ack: true,
            queue_entry_id: ackEntryId,
            send_status: "superseded",
          } as any,
        })
        .eq("id", ackRowId);
    } catch {
      // ignore
    }
  };
  // Diisi setelah gerbang handoff: true bila "sedang mengetik…" tampil di WhatsApp tamu.
  let typingIndicatorShown = false;
  quickAck = createQuickAckGate({
    enabled:
      QUICK_ACK_ENABLED &&
      !isManager &&
      !!queueEntryId &&
      isMetaConfigured() &&
      !!earlyInbound.trim() &&
      shouldArmQuickAck(earlyInbound),
    delayMs: quickAckDelayMs(Date.now() - metrics.workerStartedAt),
    prepare: async (stillPending) => {
      if (!stillPending()) return null;
      // Tamu sudah melihat "sedang mengetik…": teks "Kami cek terlebih dahulu" tidak perlu.
      if (typingIndicatorShown) return null;
      try {
        const { data: existingAck } = await (supabaseAdmin as any)
          .from("whatsapp_messages")
          .select("id")
          .eq("thread_id", c.thread_id)
          .eq("direction", "out")
          .filter("metadata->>queue_entry_id", "eq", ackEntryId)
          .filter("metadata->>is_ack", "eq", "true")
          .not("metadata->>send_status", "eq", "superseded")
          .limit(1);
        if (!stillPending() || (existingAck ?? []).length > 0) return null;

        const sixtySecAgo = new Date(Date.now() - 60_000).toISOString();
        const { data: recentAck } = await (supabaseAdmin as any)
          .from("whatsapp_messages")
          .select("id")
          .eq("thread_id", c.thread_id)
          .eq("direction", "out")
          .filter("metadata->>is_ack", "eq", "true")
          .not("metadata->>send_status", "eq", "superseded")
          .gte("sent_at", sixtySecAgo)
          .limit(1);
        if (!stillPending() || (recentAck ?? []).length > 0) return null;

        const ackRowId = await saveOutboundMessage(supabaseAdmin, {
          threadId: c.thread_id,
          body: QUICK_ACK_MESSAGE,
          metadata: {
            agent: "system",
            agent_key: "quick-ack",
            is_ack: true,
            queue_entry_id: ackEntryId,
            send_status: "pending",
          } as any,
        });
        if (!ackRowId || !stillPending()) {
          await supersedeAckRow(ackRowId);
          return null;
        }

        const { data: allAcks } = await (supabaseAdmin as any)
          .from("whatsapp_messages")
          .select("id, sent_at")
          .eq("thread_id", c.thread_id)
          .eq("direction", "out")
          .filter("metadata->>queue_entry_id", "eq", ackEntryId)
          .filter("metadata->>is_ack", "eq", "true")
          .not("metadata->>send_status", "eq", "superseded")
          .order("sent_at", { ascending: true })
          .limit(5);
        const winnerId = (allAcks ?? [])[0]?.id ?? null;
        if ((winnerId && winnerId !== ackRowId) || !stillPending()) {
          await supersedeAckRow(ackRowId);
          return null;
        }
        return ackRowId;
      } catch (e) {
        console.warn("[Autoreply] quick ack error (non-fatal):", e);
        return null;
      }
    },
    send: async (ackRowId) => {
      try {
        if (await guestSendBlockedByHandover()) {
          await supersedeAckRow(ackRowId);
          console.info(`[Autoreply] quick ack suppressed — handover active for ${phone.slice(-6)}`);
          return;
        }
        const { ok, error: ackErr } = await sendWhatsAppMessage(c.wpp_token, sendTarget, QUICK_ACK_MESSAGE);
        if (!ok) {
          console.warn(`[Autoreply] quick ack failed for ${phone.slice(-6)}: ${ackErr}`);
          try {
            await (supabaseAdmin as any)
              .from("whatsapp_messages")
              .update({
                metadata: {
                  agent: "system",
                  agent_key: "quick-ack",
                  is_ack: true,
                  queue_entry_id: ackEntryId,
                  send_status: "failed",
                } as any,
              })
              .eq("id", ackRowId);
          } catch {
            // ignore
          }
          return;
        }
        metrics.ackSentAt = Date.now();
        try {
          await (supabaseAdmin as any)
            .from("whatsapp_messages")
            .update({
              metadata: {
                agent: "system",
                agent_key: "quick-ack",
                is_ack: true,
                queue_entry_id: ackEntryId,
                send_status: "sent",
                latency_ms: metrics.ackSentAt - metrics.workerStartedAt,
              } as any,
            })
            .eq("id", ackRowId);
        } catch {
          // ignore
        }
        console.info(
          `[Autoreply] quick ack sent to ${phone.slice(-6)} ` +
            `(entry ${ackEntryId.slice(0, 8)}, latency=${metrics.ackSentAt - metrics.workerStartedAt}ms)`,
        );
      } catch (e) {
        console.warn("[Autoreply] quick ack error (non-fatal):", e);
      }
    },
  });

  // Rasa manusiawi: tandai dibaca + tampilkan "sedang mengetik" sebelum
  // orchestration. Ditunda sampai kita tahu chat ini tidak sedang di-handoff.
  // Best-effort, tidak boleh memblokir alur balasan.
  let bookingState: { state?: string | null; context?: unknown } | null = null;
  let handoverSilence = false;
  if (!isManager) {
    try {
      const { data: handoffState } = await (supabaseAdmin as any).rpc("get_active_booking_state", { p_phone: phone });
      bookingState = (handoffState as { state?: string | null; context?: unknown; slots?: unknown } | null) ?? null;
      const handedAlready =
        !!bookingState?.context &&
        typeof bookingState.context === "object" &&
        (bookingState.context as { handoff?: unknown }).handoff === true;
      if (bookingState?.state && bookingState.state !== "IDLE" && !handedAlready) {
        try {
          await (supabaseAdmin as any).rpc("update_booking_state", {
            p_phone: phone,
            p_state: bookingState.state,
            p_context: bookingState.context ?? {},
          });
        } catch (touchErr) {
          console.warn("[Autoreply] gagal memperpanjang TTL booking (non-fatal):", touchErr);
        }
      }
      const handoffContext = bookingState?.context;
      const handoffFlag =
        !!handoffContext &&
        typeof handoffContext === "object" &&
        (handoffContext as { handoff?: unknown }).handoff === true;
      const { shouldSkipForHumanHandoff, clearHumanHandoff } = await import("@/services/frustration-detector");
      let aiPausedUntil: string | null = (c as { ai_paused_until?: string | null }).ai_paused_until ?? null;
      let aiAuto: boolean | null = null;
      let hasOpenTicket = false;
      if (c.thread_id) {
        try {
          const { data: threadRow } = await (supabaseAdmin as any)
            .from("whatsapp_threads")
            .select("ai_auto, ai_paused_until")
            .eq("id", c.thread_id)
            .maybeSingle();
          const row = threadRow as { ai_auto?: boolean | null; ai_paused_until?: string | null } | null;
          aiPausedUntil = row?.ai_paused_until ?? aiPausedUntil;
          aiAuto = row?.ai_auto ?? null;
        } catch (pauseErr) {
          console.warn("[Autoreply] handoff pause lookup failed (non-fatal):", pauseErr);
        }
      }
      try {
        const { data: openTickets } = await (supabaseAdmin as any)
          .from("handoff_tickets")
          .select("id")
          .eq("phone", phone)
          .eq("status", "open")
          .limit(1);
        hasOpenTicket = Array.isArray(openTickets) && openTickets.length > 0;
      } catch (ticketErr) {
        console.warn("[Autoreply] handoff ticket lookup failed (non-fatal):", ticketErr);
      }
      const handoffActive = shouldSkipForHumanHandoff({
        handoffFlag,
        aiPausedUntil: effectivePauseForTurn(aiPausedUntil, staffSilenceBypassUntil),
        hasOpenTicket,
        aiAuto,
      });
      if (handoffFlag && !handoffActive) {
        // Staf sudah mengembalikan ke AI, tapi flag context.handoff masih nyala.
        console.info(`[Autoreply] Stale human-handoff flag — resuming bot for ${phone.slice(-6)}`);
        await clearHumanHandoff(supabaseAdmin, phone);
      } else if (handoffActive) {
        // Diam total. Jangan kirim sapaan/ack susulan — staf yang membalas.
        // Return-nya setelah zombie rescue, supaya kalimat serah-terima yang
        // tersangkut 'pending' masih sempat dikirim ulang.
        console.info(`[Autoreply] Human handoff active — skipping bot reply for ${phone.slice(-6)}`);
        await quickAck.beforeReplySend();
        handoverSilence = true;
      }

    } catch (e) {
      console.warn("[Autoreply] handoff guard failed (continuing):", e);
    }
  }

  // Centang biru + "sedang mengetik…" setelah gerbang handoff (bot memang akan
  // membalas, sesuai saran Meta). Tidak ditunggu: jalan paralel dengan balasan.
  if (!handoverSilence && !isManager && c.thread_id && isMetaConfigured()) {
    void (async () => {
      const { data: lastIn } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("wpp_id")
        .eq("thread_id", c.thread_id)
        .eq("direction", "in")
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const wamid = (lastIn as { wpp_id?: string | null } | null)?.wpp_id ?? "";
      typingIndicatorShown = await sendMetaTypingIndicator(wamid);
    })().catch(() => {});
  }

  // ── Zombie rescue: kirim ulang pesan outbound yang tersangkut 'pending' ──
  // Skenario: worker sebelumnya mati setelah menyimpan pesan ke DB
  // (send_status='pending') tapi sebelum memanggil WhatsApp gateway API. Pesan itu
  // tersimpan di DB tapi tidak pernah sampai ke tamu. Attempt berikutnya
  // (ini) harus mengirim ulang pesan itu alih-alih memanggil AI lagi —
  // lebih hemat dan mencegah dua balasan berbeda untuk pesan yang sama.
  try {
    const fiveMinsAgo = new Date(Date.now() - 5 * 60_000).toISOString();
    const { data: pendingMsgs } = await (supabaseAdmin as any)
      .from("whatsapp_messages")
      .select("id, body, metadata")
      .eq("thread_id", c.thread_id)
      .eq("direction", "out")
      .filter("metadata->>'send_status'", "eq", "pending")
      .lt("sent_at", fiveMinsAgo) // sudah pending > 5 menit = benar-benar zombie
      .order("sent_at", { ascending: false })
      .limit(1);

    const stuckMsg = (pendingMsgs ?? [])[0] as
      | { id: string; body: string; metadata: Record<string, unknown> }
      | undefined;

    if (stuckMsg?.body) {
      const stuckMeta = (stuckMsg.metadata ?? {}) as Record<string, unknown>;
      const stuckIsHandoffAck =
        stuckMeta.intent === "handoff" ||
        (Array.isArray(stuckMeta.tools_used) && stuckMeta.tools_used.includes("admin-handoff"));
      if (!stuckIsHandoffAck && (handoverSilence || (await guestSendBlockedByHandover()))) {
        // Jangan biarkan pesan pending ini terkirim setelah staf melepas chat.
        try {
          await (supabaseAdmin as any)
            .from("whatsapp_messages")
            .update({
              metadata: {
                ...stuckMsg.metadata,
                send_status: "superseded",
                handover_suppressed: true,
              },
            })
            .eq("id", stuckMsg.id)
            .filter("metadata->>send_status", "eq", "pending");
        } catch (suppressErr) {
          console.warn("[Autoreply] gagal menandai zombie superseded:", suppressErr);
        }
        console.info(
          `[Autoreply] Zombie rescue suppressed — handover active for ${phone.slice(-6)}`,
        );
        await quickAck.beforeReplySend();
        return "skipped_config";
      }
      // Atomic claim: ubah send_status pending → rescuing HANYA kalau masih
      // pending. Kalau worker lain duluan, `claimed` kosong → kita tidak
      // memanggil WhatsApp gateway (mencegah double resend).
      const { data: claimed } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .update({
          metadata: {
            ...stuckMsg.metadata,
            send_status: "rescuing",
            rescue_started_at: new Date().toISOString(),
            queue_entry_id: queueEntryId ?? (stuckMsg.metadata as any)?.queue_entry_id ?? null,
          },
        })
        .eq("id", stuckMsg.id)
        .filter("metadata->>send_status", "eq", "pending")
        .select("id");

      if (!Array.isArray(claimed) || claimed.length === 0) {
        console.info(
          `[Autoreply] Zombie rescue: msg ${stuckMsg.id.slice(0, 8)} sudah diklaim worker lain — skip`,
        );
        await quickAck.beforeReplySend();
        return "ok";
      }

      console.warn(
        `[Autoreply] 🧟 Zombie rescue: resending pending msg ${stuckMsg.id.slice(0, 8)} to ${phone.slice(-6)}`,
      );
      await quickAck.beforeReplySend();
      const { ok: reSent, error: reErr } = await (
        await import("@/services/whatsapp.service")
      ).sendWhatsAppMessage(c.wpp_token, sendTarget, stuckMsg.body);

      if (reSent) {
        await (supabaseAdmin as any)
          .from("whatsapp_messages")
          .update({
            metadata: { ...stuckMsg.metadata, send_status: "sent", zombie_rescued: true },
          })
          .eq("id", stuckMsg.id);
        console.info(`[Autoreply] ✅ Zombie rescue berhasil untuk ${phone.slice(-6)}`);
        return "ok";
      }
      // Resend gagal: kembalikan status ke 'failed' supaya tidak nge-block
      // rescue berikutnya (rescue lain bisa coba lagi setelah window 5 menit).
      await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .update({
          metadata: { ...stuckMsg.metadata, send_status: "failed", zombie_rescue_failed: true },
        })
        .eq("id", stuckMsg.id);
      console.warn(`[Autoreply] Zombie rescue gagal: ${reErr} — lanjut proses normal`);
      // Kalau resend juga gagal (WhatsApp gateway down), lanjutkan ke AI normal
      // supaya tamu tetap dapat respons dari attempt ini.
    }
  } catch (e) {
    console.warn("[Autoreply] Zombie rescue check error (non-fatal):", e);
  }

  if (handoverSilence) return "skipped_config";

  const [{ data: prop }, { data: rooms }] = await Promise.all([
    (supabaseAdmin as any).from("properties").select("*").limit(1).maybeSingle(),
    (supabasePublic as any)
      .from("room_types")
      .select(
        "id, name, base_rate, capacity, max_occupancy, bed_type, bed_size, size_sqm, bedrooms, bathrooms, floor_info, description, amenities, extrabed_capacity, extrabed_rate, hero_image_url, images",
      )
      .order("base_rate"),
  ]);
  const p = (prop ?? {}) as any;

  const chatSummary = c.chat_summary || "";
  const rawSummaryJson = c.chat_summary_json;
  const chatSummaryJson =
    rawSummaryJson &&
    typeof rawSummaryJson === "object" &&
    !Array.isArray(rawSummaryJson) &&
    Object.keys(rawSummaryJson).length > 0
      ? (rawSummaryJson as ChatSummaryStructured)
      : undefined;
  const chatSummaryUpdatedAt = c.chat_summary_updated_at as string | null | undefined;
  const rawGuestProfile = c.guest_profile;
  const guestProfile =
    rawGuestProfile &&
    typeof rawGuestProfile === "object" &&
    !Array.isArray(rawGuestProfile) &&
    Object.keys(rawGuestProfile).length > 0
      ? rawGuestProfile
      : undefined;
  // Sapaan bernama hanya untuk tamu yang benar-benar sudah punya booking.
  // Display name WhatsApp mentah tidak cukup kuat untuk personalisasi.
  const returningGuestName =
    Number(guestProfile?.total_bookings ?? 0) > 0 && typeof guestProfile?.full_name === "string"
      ? guestProfile.full_name
      : undefined;
  const messages = c.messages ?? [];

  // manager is already resolved at the beginning of the function
  if (manager) {
    console.info(`[Autoreply] Managerial WA flow — ${manager.name} (${manager.role})`);
  }

  // Single source of truth for "where does the current session start?"
  // — used both to trim history sent to the agent AND to decide whether
  // a fresh summary of the PREVIOUS session is warranted.
  const sessionStartIndex = findSessionStartIndex(messages);
  const previousSession = messages.slice(0, sessionStartIndex);
  const currentSessionMessages = messages.slice(sessionStartIndex);
  // Filter pesan outbound "noise" supaya LLM tidak meniru mereka sebagai
  // assistant turn: fallback "sistem sibuk" dan quick-ack "sebentar Kak"
  // bukan jawaban substantif, dan kalau dibiarkan masuk history, model
  // sering mengulanginya sebagai balasan berikutnya (regresi yang muncul
  // di log: bot membalas "Mohon maaf, sistem kami sedang sibuk…").
  const cleanedSession = currentSessionMessages.filter((m: { direction: string; body?: string }) => {
    if (m.direction !== "out") return true;
    const body = (m.body ?? "").trim();
    if (!body) return false;
    if (body === FALLBACK_MESSAGE || body === MANAGER_FALLBACK_MESSAGE || body === TERMINAL_FALLBACK_MESSAGE) return false;
    if (body === QUICK_ACK_MESSAGE) return false;
    return true;
  });
  const rollingMessages: Array<{ direction: string; body: string; sent_at?: string; isHuman?: boolean }> =
    cleanedSession.slice(-10);

  // Tandai outbound yang ditulis manual oleh admin (WhatsApp gateway native/WhatsApp Web)
  // agar LLM tahu ada intervensi manusia dan tidak menimpa/menganulir jawaban
  // admin. Kita ambil metadata->>is_native_human & source untuk pesan out di
  // window rolling ini, lalu cocokkan dengan body + sent_at.
  try {
    const outSentAts = rollingMessages
      .filter((m) => m.direction === "out" && m.sent_at)
      .map((m) => m.sent_at as string);
    if (outSentAts.length && c.thread_id) {
      const minSent = outSentAts.reduce((a, b) => (a < b ? a : b));
      const { data: outMeta } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("body, sent_at, metadata")
        .eq("thread_id", c.thread_id)
        .eq("direction", "out")
        .gte("sent_at", minSent);
      const humanKeys = new Set<string>();
      for (const row of (outMeta ?? []) as Array<{ body: string; sent_at: string; metadata: any }>) {
        const md = row.metadata ?? {};
        const isHuman =
          md.is_native_human === true ||
          md.source === "whatsapp_native" ||
          (!md.agent && !md.agent_key && md.is_automated !== true);
        if (isHuman) humanKeys.add(`${row.sent_at}::${(row.body ?? "").slice(0, 80)}`);
      }
      for (const m of rollingMessages) {
        if (m.direction !== "out" || !m.sent_at) continue;
        if (humanKeys.has(`${m.sent_at}::${(m.body ?? "").slice(0, 80)}`)) {
          m.isHuman = true;
        }
      }
    }
  } catch (e) {
    console.warn("[Autoreply] failed to tag human-admin turns (non-fatal):", e);
  }


  let lastMessage =
    [...rollingMessages].reverse().find((m: { direction: string }) => m.direction === "in")?.body ?? "";

  let orchResult: any = null;

  const pendingSlashStay = ((bookingState as any)?.slots ?? {}).pendingSlashStay;
  const lastSubstantiveReply = [...rollingMessages].reverse().find((m) => m.direction === "out")?.body ?? "";
  if (!reply && !isManager && pendingSlashStay &&
      lastSubstantiveReply.includes("Mohon pastikan tanggal check-in dan check-out") &&
      /^(?:ya|iya|betul|benar|bener|oke|ok|setuju)(?:\s+(?:kak|ka|min|itu|betul|benar|ya))*[.!\s]*$/i.test(lastMessage.trim()) &&
      /^\d{4}-\d{2}-\d{2}$/.test(pendingSlashStay.checkIn ?? "") &&
      /^\d{4}-\d{2}-\d{2}$/.test(pendingSlashStay.checkOut ?? "") &&
      pendingSlashStay.checkIn >= todayWIB() && pendingSlashStay.checkOut > pendingSlashStay.checkIn) {
    // Expand a yes only against the specific proposal we saved, never stale dates.
    lastMessage += ` (check-in ${fmtDateID(pendingSlashStay.checkIn)}, check-out ${fmtDateID(pendingSlashStay.checkOut)})`;
    const inbound = [...rollingMessages].reverse().find((m) => m.direction === "in");
    if (inbound) inbound.body = lastMessage;
    const patch = { checkIn: pendingSlashStay.checkIn, checkOut: pendingSlashStay.checkOut, pendingSlashStay: null };
    const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
      p_phone: phone, p_last_topic: "availability", p_last_entity: null, p_slots: patch,
    });
    if (error) throw new Error(`Could not save confirmed stay: ${error.message}`);
    if (bookingState) (bookingState as any).slots = { ...(bookingState as any).slots, ...patch };
  }

  // Koreksi bulan saja ("Des", "des bukan nov") atas rentang tanpa bulan yang
  // disebut sebelumnya ("tgl 11 - 14") → perjelas pesan untuk semua jalur.
  if (!reply && !isManager && lastMessage) {
    const inboundBodies = rollingMessages
      .filter((m: { direction: string }) => m.direction === "in")
      .map((m: { body?: string | null }) => m.body ?? "");
    const monthFix = resolveMonthOnlyCorrection(lastMessage, inboundBodies.slice(0, -1), todayWIB());
    if (monthFix && monthFix.checkIn >= todayWIB()) {
      lastMessage += ` (check-in ${fmtDateID(monthFix.checkIn)}, check-out ${fmtDateID(monthFix.checkOut)})`;
      const inbound = [...rollingMessages].reverse().find((m) => m.direction === "in");
      if (inbound) inbound.body = lastMessage;
    }
  }

  // Hari check-in/out berlabel tanpa bulan ("chek-in nya tanggal 11 cek-out
  // nya tgl 12") dijangkarkan ke stay di slot (kasus Sofiah 8 Nov 2026).
  if (!reply && !isManager && lastMessage) {
    const anchoredMsg = await applyAnchoredStayFromSlots({
      db: supabaseAdmin as any,
      phone,
      message: lastMessage,
      slots: ((bookingState as any)?.slots ?? {}) as Record<string, unknown>,
      today: todayWIB(),
    });
    if (anchoredMsg) {
      lastMessage = anchoredMsg.message;
      const inbound = [...rollingMessages].reverse().find((m) => m.direction === "in");
      if (inbound) inbound.body = lastMessage;
      if (bookingState) (bookingState as any).slots = anchoredMsg.slots;
    }
  }

  const slashStay = resolveRelativeDayRange(lastMessage, nowForStayParsing(todayWIB()));
  if (!reply && !isManager && slashStay?.reason === "slash-day-range" && slashStay.needsConfirm) {
    const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
      p_phone: phone, p_last_topic: "availability", p_last_entity: null,
      p_slots: { pendingSlashStay: { checkIn: slashStay.checkIn, checkOut: slashStay.checkOut } },
    });
    if (error) throw new Error(`Could not save date clarification: ${error.message}`);
    adoptReply(formatStayConfirmQuestion(slashStay.checkIn, slashStay.checkOut) +
      " Mohon pastikan tanggal check-in dan check-out agar kami cek periode yang tepat.");
    orchResult = {
      agentKey: "front-office", intent: "date_clarification", routingConfidence: 1,
      escalated: false, toolsUsed: ["deterministic-date-clarification"], fastPath: true,
    };
  }


  // Bukti transfer (gambar / dokumen gambar-PDF) dijawab di sini, setelah
  // jendela diam staf. Pengakuan "bukti transfer sudah kami terima" menunggu
  // OCR: screenshot harga bukan struk, dan state CONFIRMING_BOOKING tidak
  // direset ke IDLE. Struk yang aman membuat booking lewat jalur "ya".
  if (!reply && !isManager && lastMessage) {
    let mediaType: string | null = null;
    let mimeType: string | null = null;
    let fileName: string | null = null;
    let paymentProofCandidate = false;
    let ocrStatus: string | null = null;
    let ocr: PaymentProofOcrInput | null = null;
    let sentAt: string | null = null;
    let storedReply = "";
    let storedAction = "";
    const proofContext = (bookingState?.context ?? {}) as BookingContext;
    const readProofInbound = async () => {
      if (!c.thread_id) return;
      const { data: lastIn } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("metadata, sent_at")
        .eq("thread_id", c.thread_id)
        .eq("direction", "in")
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const md = (lastIn?.metadata ?? {}) as Record<string, unknown>;
      mediaType = typeof md.media_type === "string" ? md.media_type : null;
      mimeType = typeof md.mime_type === "string" ? md.mime_type : null;
      fileName = typeof md.file_name === "string" ? md.file_name : null;
      paymentProofCandidate = md.payment_proof_candidate === true;
      ocrStatus = typeof md.ocr_status === "string" ? md.ocr_status : null;
      ocr = (md.ocr_result && typeof md.ocr_result === "object" ? md.ocr_result : null) as PaymentProofOcrInput | null;
      sentAt = typeof lastIn?.sent_at === "string" ? lastIn.sent_at : null;
      storedReply = typeof md.payment_proof_guest_reply === "string" ? md.payment_proof_guest_reply.trim() : "";
      storedAction = typeof md.payment_proof_guest_action === "string" ? md.payment_proof_guest_action : "";
    };
    try {
      await readProofInbound();
    } catch (e) {
      console.warn("[Autoreply] payment-proof media hint failed (non-fatal):", e);
    }
    const proofInput = () => ({
      body: lastMessage,
      mediaType,
      mimeType,
      fileName,
      paymentProofCandidate,
      staffSilenceActive: false,
      sentAt,
      ocrStatus,
      ocr,
      bookingState: bookingState?.state ?? null,
      context: proofContext,
      hasOpenBooking:
        bookingState?.state === "PAYMENT_PENDING" || !!proofContext.bookingCode?.trim(),
    });
    let decision: PaymentProofTurnDecision = decidePaymentProofTurn(proofInput());
    if (decision.kind === "wait_for_ocr") {
      const deadline = Date.now() + PAYMENT_PROOF_OCR_WAIT_MS;
      while (decision.kind === "wait_for_ocr" && Date.now() < deadline) {
        await sleep(1000);
        try {
          await readProofInbound();
        } catch (e) {
          console.warn("[Autoreply] payment-proof OCR poll failed (non-fatal):", e);
          break;
        }
        decision = decidePaymentProofTurn(proofInput());
      }
    }
    const noteProofReply = (text: string, tool: string) => {
      adoptReply(text);
      orchResult = {
        agentKey: "finance",
        intent: "payment",
        routingConfidence: 1,
        escalated: false,
        toolsUsed: [tool],
        fastPath: true,
      };
    };
    const handoffProof = async () => {
      // Tiket + jeda, tetapi state booking yang masih hidup tidak dikosongkan.
      await startAdminHandoff("payment_proof", lastMessage, {
        onlyIfNoPaymentProofAlert: true,
        preserveBookingState: true,
      });
    };
    if (storedReply && decision.kind !== "none" && decision.kind !== "wait_for_ocr") {
      noteProofReply(storedReply, "payment-proof-ocr");
      if (storedAction === "staff_check" || storedAction === "ack_existing") await handoffProof();
      console.info(`[Autoreply] Payment-proof reply (stored) for ${phone.slice(-6)} action=${storedAction || "-"}`);
    } else if (decision.kind === "wait_for_ocr") {
      if (queueEntryId && queueAttempt < QUEUE_MAX_ATTEMPTS) {
        await quickAck.beforeReplySend();
        console.info(`[Autoreply] Payment-proof OCR pending — defer for ${phone.slice(-6)}`);
        return "ai_no_reply";
      }
      noteProofReply(PAYMENT_PROOF_STILL_CHECKING_REPLY, "payment-proof-ocr-wait");
    } else if (decision.kind === "not_transfer") {
      noteProofReply(decision.reply, "payment-proof-not-transfer");
      console.info(`[Autoreply] Image is not a transfer proof for ${phone.slice(-6)}`);
    } else if (decision.kind === "proceed_confirm") {
      try {
        const outcome = await confirmAwaitingBookingForPhone(supabaseAdmin as any, phone, ocr);
        if (outcome.reply) noteProofReply(outcome.reply, "payment-proof-confirm");
        if (outcome.action === "staff_check") await handoffProof();
        console.info(
          `[Autoreply] Payment-proof confirm for ${phone.slice(-6)} created=${outcome.created} reason=${outcome.reason ?? "-"}`,
        );
      } catch (e) {
        console.warn("[Autoreply] payment-proof confirm failed (state kept):", e);
        noteProofReply(PAYMENT_PROOF_STILL_CHECKING_REPLY, "payment-proof-confirm-failed");
      }
    } else if (decision.kind === "staff_check") {
      noteProofReply(decision.reply, "payment-proof-staff-check");
      await handoffProof();
    } else if (decision.kind === "ack_existing") {
      noteProofReply(decision.reply, "payment-proof-ack");
      await handoffProof();
      console.info(`[Autoreply] Payment-proof ack for ${phone.slice(-6)}`);
    }
  }

  const bookingActive = !!bookingState?.state && bookingState.state !== "IDLE";
  if (!reply && !isManager && isGuestCompletedPaymentStatement(lastMessage)) {
    // Lampiran bukti yang sudah dikirim tidak boleh diminta ulang.
    let proofAlreadySent = false;
    if (c.thread_id) {
      try {
        const { data: proofRows } = await (supabaseAdmin as any)
          .from("whatsapp_messages")
          .select("id")
          .eq("thread_id", c.thread_id)
          .eq("direction", "in")
          .filter("metadata->>payment_proof_candidate", "eq", "true")
          .gte("sent_at", new Date(Date.now() - PAYMENT_PROOF_RECENT_MS).toISOString())
          .limit(1);
        proofAlreadySent = (proofRows ?? []).length > 0;
      } catch (e) {
        console.warn("[Autoreply] cek lampiran bukti gagal:", e instanceof Error ? e.message : e);
      }
    }
    adoptReply(completedPaymentStatementReply(proofAlreadySent));
    orchResult = {
      agentKey: "finance", intent: "payment", routingConfidence: 1,
      escalated: false,
      toolsUsed: [proofAlreadySent ? "payment-statement-proof-received" : "payment-statement-proof-request"],
      fastPath: true,
    };
    const { notifyStaffAction } = await import("@/services/manager-notifier.service");
    staffNotifyTasks.push(notifyStaffAction(supabaseAdmin, {
      dedupeKey: `payment-statement:${c.thread_id ?? phone}:${queueEntryId ?? lastMessage}`,
      message: proofAlreadySent
        ? `Tamu ${phone} menyatakan sudah membayar: ${lastMessage}\nBukti transfer sudah dikirim sebelumnya; mohon cek dan catat pembayarannya.`
        : `Tamu ${phone} menyatakan sudah membayar: ${lastMessage}\nBukti transfer diminta; pembayaran belum diverifikasi.`,
      url: "/admin/whatsapp", relatedId: c.thread_id ?? null,
    }).then(() => undefined));
  }
  if (!reply && !isManager && countConsecutiveInbound(rollingMessages) === 1) {
    const waitlistAck = buildWaitlistAcknowledgement(rollingMessages);
    if (waitlistAck) {
      adoptReply(waitlistAck);
      orchResult = {
        agentKey: "front-office", intent: "waitlist_acknowledgement", routingConfidence: 1,
        escalated: false, toolsUsed: ["waitlist-acknowledgement"], fastPath: true,
      };
    }
  }
  // A (4 Jul 2026): bila ada ≥2 pesan tamu beruntun yang belum terjawab,
  // fast-path satu-intent DILARANG menjawab hanya pesan terakhir — keluhan/
  // persetujuan di pesan sebelumnya ikut tertelan (insiden: "Maps ga bisa
  // dibuka" + "Boleh" + "Wifi aman?" → hanya wifi terjawab). Serahkan ke AI
  // yang melihat seluruh burst.
  const multiPendingInbound = countConsecutiveInbound(rollingMessages) >= 2;
  // Booking aktif (−1..+7 hari) dimuat SEBELUM fast path supaya tamu yang sudah
  // pesan tidak ditawari cek ketersediaan (insiden SULO PG-MBGMB, 17 Okt).
  let activeBookingContext: string | undefined;
  let hasActiveBooking = false;
  let activeBookingCodes: string[] = [];
  const activeStays: Array<{ checkIn: string; checkOut: string }> = [];
  const todayIso = todayWIB();
  const rememberStay = (checkIn: unknown, checkOut: unknown) => {
    const ci = typeof checkIn === "string" ? checkIn : "";
    const co = typeof checkOut === "string" ? checkOut : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ci) || !/^\d{4}-\d{2}-\d{2}$/.test(co) || co < todayIso) return;
    if (activeStays.some((s) => s.checkIn === ci && s.checkOut === co)) return;
    activeStays.push({ checkIn: ci, checkOut: co });
    hasActiveBooking = true;
  };
  if (!isManager) {
    try {
      const { resolveActiveBookingContext } = await import("@/ai/active-booking-context");
      const res = await resolveActiveBookingContext(supabaseAdmin as any, phone);
      if (res) {
        activeBookingContext = res.block;
        hasActiveBooking = res.bookings.length > 0;
        activeBookingCodes = res.bookings.map((b) => b.reference_code || b.id);
        for (const b of res.bookings) rememberStay(b.check_in, b.check_out);
      }
    } catch (e) {
      console.warn("[Autoreply] resolveActiveBookingContext failed (non-fatal):", e);
    }
    // Nomor di guests.phone (08… / 62…), bukan nama tampilan WhatsApp.
    // Menangkap tamu in-house yang check-in-nya di luar jendela −1..+7 hari.
    const bookedStay = await loadActiveBookingContext(
      phone,
      (rooms || []) as Array<{ id: string; name?: string | null }>,
    );
    if (bookedStay) {
      rememberStay(bookedStay.checkIn, bookedStay.checkOut);
      if (bookedStay.referenceCode && !activeBookingCodes.includes(bookedStay.referenceCode)) {
        activeBookingCodes.push(bookedStay.referenceCode);
      }
    }
  }
  const roomServicePlan = !isManager ? planActiveRoomServiceRequest({
    message: lastMessage,
    hasActiveBooking,
    guestName: guestProfile?.full_name ?? c.display_name ?? c.guest_name ?? null,
    bookingCodes: activeBookingCodes,
    rooms: (rooms ?? []) as Array<{ amenities?: unknown }>,
  }) : null;
  if (!reply && roomServicePlan) {
    adoptReply(roomServicePlan.reply);
    orchResult = {
      agentKey: "front-office",
      intent: "room_service_request",
      routingConfidence: 1,
      escalated: true,
      toolsUsed: ["room-service-request"],
      fastPath: true,
    };
    activeBookingContext = [activeBookingContext, roomServicePlan.instructions].filter(Boolean).join("\n\n");
    const { notifyStaffAction } = await import("@/services/manager-notifier.service");
    staffNotifyTasks.push(notifyStaffAction(supabaseAdmin, {
      dedupeKey: `room-service:${c.thread_id ?? phone}:${queueEntryId ?? lastMessage}`,
      message: roomServicePlan.staffMessage,
      url: "/admin/whatsapp", relatedId: c.thread_id ?? null,
    }).then(() => undefined));
  } else if (!reply && !isManager && !multiPendingInbound && lastMessage) {
    const unbookedAmenity = planUnbookedAmenityReply(lastMessage, (rooms ?? []) as Array<{ amenities?: unknown }>);
    if (unbookedAmenity) {
      adoptReply(unbookedAmenity);
      orchResult = {
        agentKey: "front-office",
        intent: unbookedAmenity.includes("yang tercatat") ? "amenity_from_data" : "amenity_unknown",
        routingConfidence: 1,
        escalated: !unbookedAmenity.includes("yang tercatat"),
        toolsUsed: ["room-amenities"],
        fastPath: true,
      };
      if (!unbookedAmenity.includes("yang tercatat")) {
        const { notifyStaffAction } = await import("@/services/manager-notifier.service");
        staffNotifyTasks.push(notifyStaffAction(supabaseAdmin, {
          dedupeKey: `amenity-unknown:${c.thread_id ?? phone}:${queueEntryId ?? lastMessage}`,
          message: `Pertanyaan fasilitas belum ada di data kamar.\n${lastMessage}`,
          url: "/admin/whatsapp",
          relatedId: c.thread_id ?? null,
        }).then(() => undefined));
      }
    }
  }
  const { shouldSkipAvailabilityForExistingBooking, soldOutMatchesOwnStay } = await import(
    "@/services/wa-autoreply/existing-booking-guard"
  );
  const availabilityBlocked =
    isRoomServiceMessage(lastMessage) || bookingActive || shouldSkipAvailabilityForExistingBooking({ message: lastMessage ?? "", hasActiveBooking });
  if (availabilityBlocked && !bookingActive) {
    console.info(`[Autoreply] Existing booking — availability fast paths skipped for ${phone.slice(-6)}`);
  }
  // If the guest also asks for photos/brochure/catalog/video, deterministic
  // availability/FAQ fast-paths must NOT swallow the turn — only the LLM agent
  // can both answer availability AND call `send_room_photos` in the same turn.
  // (Incident: "minta pricelist beserta gambar kamarnya" → bot sent only the
  // pricelist, no brochure.)
  //
  // Diperiksa atas SELURUH burst pesan tamu yang belum terjawab, bukan hanya
  // pesan terakhir (insiden 9 Agu 2026 — "apakah ada gambarnya kak?" disusul
  // "harganya berapa ya ka" membuat permintaan foto tak terlihat).
  // Tamu menjawab "ya/mau/boleh" atas tawaran brosur dari jawaban perbandingan kamar.
  // Juga "boleh kak" atas tawaran FOTO kamar: kebijakan properti membalas
  // foto/lihat kamar dengan PDF brosur (kasus Sofiah, 8 Nov 2026).
  const brochureOfferAccepted = isMediaOfferAcceptance(rollingMessages);
  const wantsMedia = burstWantsMedia(rollingMessages) || brochureOfferAccepted;
  const mediaBurstText = inboundBurstText(rollingMessages);
  const facilityAsk = isGeneralFacilityQuestion(mediaBurstText);
  const deferMediaToAi = shouldAnswerMediaWithAi(mediaBurstText);
  let brochureDelivered = false;
  let brochureFailureUrl: string | null = null;
  const turnDelivery = emptyMediaDelivery();
  let brochureRepeat: BrochureRepeatAction = { action: "send" };
  // Permintaan foto/brosur murni dikirim tanpa giliran LLM. Campuran (harga,
  // kamar mandi, pesan panjang) tetap `wantsMedia` supaya availability/FAQ
  // tidak menelan fotonya: brosur dikirim dulu, sisanya dijawab AI.
  if (!reply && !isManager && lastMessage && (wantsMedia || facilityAsk)) {
    if (await guestSendBlockedByHandover()) {
      await quickAck.beforeReplySend();
      console.info(`[Autoreply] Brochure/photo suppressed — handover active for ${phone.slice(-6)}`);
      return "skipped_config";
    }
    try {
      const contextRoom = roomTypeFromConversation(bookingState);
      const gallery = (rooms ?? []) as any[];
      const cannedPlan =
        brochureOfferAccepted
          ? ({ kind: "brochure", reply: MEDIA_FAST_PATH_BROCHURE_REPLY, photoFallback: planRoomPhotos("", gallery) } as const)
          : !facilityAsk && !deferMediaToAi
            ? planMediaFastPath(rollingMessages, gallery, { roomType: contextRoom })
            : null;
      const threadSends = await loadThreadBrochureSendTimes(c.thread_id);
      brochureRepeat = decideBrochureRepeat({
        text: mediaBurstText,
        rooms: gallery,
        now: Date.now(),
        threadSendAts: threadSends,
        draftRoomType: contextRoom,
      });
      const adoptCanned = cannedPlan != null;
      const mediaOrchResult = (toolsUsed: string[]) => ({
        agentKey: "front-office",
        intent: "media_request",
        routingConfidence: 1,
        escalated: false,
        toolsUsed,
        fastPath: true,
      });
      const runRoomPhotoPlan = async (photoPlan: RoomPhotosPlan, adopt: boolean): Promise<boolean> => {
        const selected = roomsForPhotoPlan(gallery, photoPlan);
        await quickAck.beforeReplySend();
        const raw = await sendRoomPhotos(
          { room_type: photoPlan.roomType ?? "", max_photos: photoPlan.maxPhotos },
          {
            supabasePublic: supabasePublic as any,
            supabaseAdmin: supabaseAdmin as any,
            rooms: selected as any,
            property: { ...(p as object), wpp_token: c.wpp_token },
            today: todayWIB(),
            origin,
            phone,
          },
        );
        const parsed = JSON.parse(raw) as {
          ok?: boolean;
          total_sent?: number;
          results?: Array<{ room?: string; skipped?: boolean; sent?: number; failed?: number }>;
        };
        const sent = (parsed.total_sent ?? 0) > 0;
        const skipped = (parsed.results ?? []).some((r) => r.skipped);
        if (!(parsed.ok && (sent || skipped))) {
          if ((parsed.results ?? []).some((r) => (r.failed ?? 0) > 0)) turnDelivery.anyMediaFailed = true;
          return false;
        }
        for (const row of parsed.results ?? []) {
          if (!row.room) continue;
          if ((row.sent ?? 0) > 0 || row.skipped) turnDelivery.photoRoomsSent.push(row.room);
          if ((row.failed ?? 0) > 0) {
            turnDelivery.photoRoomsFailed.push(row.room);
            turnDelivery.anyMediaFailed = true;
          }
        }
        if (sent) turnDelivery.genericPhotoSent = true;
        if (adopt) {
          adoptReply(sent ? photoPlan.reply : MEDIA_FAST_PATH_ALREADY_SENT_REPLY);
          orchResult = mediaOrchResult(["Room - Kirim Foto ke WA Tamu"]);
        }
        console.info(
          `[Autoreply] Media fast-path photos for ${phone.slice(-6)} sent=${parsed.total_sent ?? 0} adopt=${adopt}`,
        );
        return true;
      };

      const deliverBrochure = async (): Promise<void> => {
        await quickAck.beforeReplySend();
        const outcome = await sendBrochureFastPath(c.wpp_token, sendTarget, phone, c.thread_id);
        if (outcome.status === "sent") {
          brochureDelivered = true;
          turnDelivery.brochureSent = true;
          if (adoptCanned && cannedPlan?.kind === "brochure") {
            adoptReply(cannedPlan.reply);
            orchResult = mediaOrchResult(["brochure-fast-path"]);
          }
          console.info(`[Autoreply] Media fast-path brochure PDF for ${phone.slice(-6)}`);
        } else if (outcome.status === "failed") {
          turnDelivery.anyMediaFailed = true;
          if (adoptCanned) {
            adoptReply(brochureLinkFallbackReply(outcome.file.url));
            orchResult = mediaOrchResult(["brochure-fast-path", "brochure-link-fallback"]);
          } else {
            brochureFailureUrl = outcome.file.url;
          }
          console.warn(`[Autoreply] brochure document failed, sent link for ${phone.slice(-6)}`);
        } else if (adoptCanned && cannedPlan?.kind === "brochure" && cannedPlan.photoFallback) {
          await runRoomPhotoPlan(cannedPlan.photoFallback, true);
        }
      };

      if (cannedPlan?.kind === "room_photos") {
        await runRoomPhotoPlan(cannedPlan, true);
      } else if (brochureRepeat.action === "room_photos") {
        const photoPlan = planRoomPhotos(brochureRepeat.roomType, gallery);
        const sentPhotos = photoPlan ? await runRoomPhotoPlan(photoPlan, adoptCanned) : false;
        if (!sentPhotos && adoptCanned && threadSends.length > 0) {
          adoptReply(MEDIA_FAST_PATH_BROCHURE_ALREADY_SENT_REPLY);
          orchResult = mediaOrchResult(["brochure-fast-path"]);
        } else if (!sentPhotos && brochureRepeat.action === "room_photos" && threadSends.length < 3) {
          await deliverBrochure();
        }
      } else if (brochureRepeat.action === "already_sent") {
        if (adoptCanned && threadSends.length > 0) {
          adoptReply(MEDIA_FAST_PATH_BROCHURE_ALREADY_SENT_REPLY);
          orchResult = mediaOrchResult(["brochure-fast-path"]);
        }
      } else if (cannedPlan?.kind === "brochure" || wantsMedia || facilityAsk) {
        await deliverBrochure();
      }
    } catch (e) {
      console.warn("[Autoreply] media fast-path failed (falling back to AI):", e);
    }
  }

  const ensureFacilityBrochure = async () => {
    if (brochureDelivered || brochureRepeat.action !== "send") return;
    if (await guestSendBlockedByHandover()) {
      console.info(`[Autoreply] Facility brochure suppressed — handover active for ${phone.slice(-6)}`);
      return;
    }
    try {
      await quickAck.beforeReplySend();
      const outcome = await sendBrochureFastPath(c.wpp_token, sendTarget, phone, c.thread_id);
      if (outcome.status === "sent") {
        brochureDelivered = true;
        turnDelivery.brochureSent = true;
      } else if (outcome.status === "failed") {
        brochureFailureUrl = outcome.file.url;
        turnDelivery.anyMediaFailed = true;
      }
    } catch (e) {
      console.warn("[Autoreply] facility brochure send failed (non-fatal):", e);
    }
  };
  // Opener "Halo Kak 👋" hanya untuk kontak pertama: skip bila bot sudah
  // membalas di sesi berjalan atau tamu membuka dengan salam.
  const faqGreetingUsed =
    messageOpensWithGreeting(lastMessage) ||
    currentSessionMessages.some((m: { direction: string }) => m.direction === "out");
  // Aturan satu kamar berlaku juga di tengah booking. Jangan menunggu FAQ umum
  // (yang dilewati saat booking aktif) dan jangan menunda ke tim.
  if (!reply && !isManager && !multiPendingInbound && !deferMediaToAi && lastMessage) {
    const sharing = buildRoomSharingReply(lastMessage);
    if (sharing) {
      adoptReply(sharing.reply);
      orchResult = {
        agentKey: "front-office",
        intent: sharing.intent,
        routingConfidence: 1,
        escalated: false,
        toolsUsed: ["room-sharing-policy"],
        fastPath: true,
      };
      console.info(`[Autoreply] Room-sharing policy (${sharing.intent}) for ${phone.slice(-6)}`);
    }
  }

  let facilityUnanswered: { topic: string; partialReply: string | null; missing: string[]; hasBooking: boolean } | null = null;
  // Knowledge base fasilitas per kamar (wifi, dapur, handuk, hairdryer,
  // titik check-in) — sumber tunggal. Kolom kosong → handoff admin, bukan tebakan.
  if (!reply && !roomServicePlan && !isManager && !multiPendingInbound && !wantsMedia && !deferMediaToAi && lastMessage && lastMessage.length <= 220 && !isCheckoutKeyTopic(lastMessage)) {
    try {
      const kb = await import("@/services/room-facility-kb");
      const topic = kb.detectFacilityTopic(lastMessage);
      if (topic) {
        const rows = await kb.loadFacilityKb(supabaseAdmin as any);
        let roomTypeIds: string[] = [];
        try {
          const { loadActiveUpcomingBookings } = await import("@/services/room-change-quote");
          const bookings = await loadActiveUpcomingBookings(supabaseAdmin as any, [phone], todayWIB());
          roomTypeIds = (bookings[0]?.rooms ?? []).map((r) => r.roomTypeId).filter((x): x is string => !!x);
        } catch {
          roomTypeIds = [];
        }
        const placeId = typeof (p as any).google_place_id === "string" ? (p as any).google_place_id.trim() : "";
        const answer = kb.answerFromFacilityKb({
          topic,
          rows,
          roomTypeIds,
          fallbackMapsUrl: placeId ? `https://www.google.com/maps/place/?q=place_id:${placeId}` : null,
        });
        let viaSource: string | null = null;
        if (answer.kind === "answer") {
          adoptReply(answer.reply);
        } else {
          // KB kosong/tidak cocok → sumber lama (SOP / Q&A / contoh pelatihan).
          const fb = await import("@/services/wa-autoreply/facility-fallback");
          let found: { reply: string; source: string } | null = null;
          try {
            found = fb.findFacilityAnswerInSources(topic, await fb.loadFacilitySources(supabaseAdmin as any, topic));
          } catch (e) {
            console.warn("[Autoreply] facility source fallback failed:", e);
          }
          if (found) {
            viaSource = found.source;
            const wifiPartial = topic === "wifi_location" ? null : answer.partialReply;
            adoptReply([wifiPartial, found.reply].filter(Boolean).join("\n"));
          } else {
            facilityUnanswered = {
              topic,
              partialReply: answer.partialReply,
              missing: answer.missing.map((f) => kb.FACILITY_FIELD_LABEL[f]),
              hasBooking: roomTypeIds.length > 0 || bookingActive || !!hasActiveBooking,
            };
          }
        }
        if (reply) {
        orchResult = {
          agentKey: "front-office",
          intent: `facility_kb_${topic}`,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: viaSource ? ["room-facility-kb", viaSource] : ["room-facility-kb"],
          fastPath: true,
        };
        console.info(`[Autoreply] Facility KB (${topic}, ${viaSource ?? answer.kind}) for ${phone.slice(-6)}`);
        }
      }
    } catch (e) {
      console.warn("[Autoreply] facility KB fast-path failed (falling back):", e);
    }
  }

  // Perbandingan tipe kamar (31 Okt 2026): dijawab dari data room_types dan
  // ditutup tawaran brosur — SEBELUM jalur availability, yang dulu menelan
  // "bedanya family suite sama family room" menjadi balasan harga.
  if (!reply && !isManager && !multiPendingInbound && !wantsMedia && lastMessage && isRoomComparisonQuestion(lastMessage)) {
    const comparison = buildRoomComparisonReply(lastMessage, (rooms ?? []) as any[], {
      includeOffer: !brochureDelivered,
    });
    if (comparison) {
      adoptReply(comparison);
      orchResult = {
        agentKey: "front-office",
        intent: "faq_room_compare",
        routingConfidence: 1,
        escalated: false,
        toolsUsed: ["room-comparison"],
        fastPath: true,
      };
      console.info(`[Autoreply] Room comparison fast-path for ${phone.slice(-6)}`);
    }
  }

  const activePendingStaffCheck = () =>
    readPendingStaffCheck((bookingState as { slots?: unknown } | null)?.slots, new Date());

  const rememberPendingStaffCheck = async (pending: PendingStaffCheck) => {
    const topic = typeof (bookingState as { last_topic?: unknown } | null)?.last_topic === "string"
      ? (bookingState as { last_topic: string }).last_topic
      : "general";
    const entity = (bookingState as { last_entity?: unknown } | null)?.last_entity ?? null;
    const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
      p_phone: phone,
      p_last_topic: topic,
      p_last_entity: entity,
      p_slots: { pendingStaffCheck: pending },
    });
    if (error) {
      console.warn("[Autoreply] persist pending staff check failed:", error.message);
      return;
    }
    if (bookingState) {
      const slots = {
        ...(((bookingState as { slots?: Record<string, unknown> }).slots) ?? {}),
        pendingStaffCheck: pending,
      };
      (bookingState as { slots?: Record<string, unknown> }).slots = slots;
    }
  };

  const commitArrivalAlert = async (alert: ArrivalStaffAlert) => {
    if (activePendingStaffCheck()?.key === alert.pending.key) return;
    await startAdminHandoff("arrival_time_request", alert.trigger, {
      pauseMs: 0,
      requestedTime: alert.requestedTime,
      roomLabel: alert.room,
      standardTime: alert.standardTime,
      urgent: alert.urgent,
    });
    await rememberPendingStaffCheck(alert.pending);
  };

  const faqArrivalContext = () => {
    const pending = activePendingStaffCheck();
    return {
      pendingStaffCheck: pending,
      offeredRoom: pending?.room ?? null,
      now: new Date(),
    };
  };

  if (!reply && FAST_FAQ_ENABLED && !isManager && !bookingActive && !multiPendingInbound && !deferMediaToAi && (!wantsMedia || facilityAsk) && lastMessage) {
    const fastFaq = buildPropertyFaqReply({
      message: lastMessage,
      property: p as Record<string, unknown>,
      rooms: (rooms ?? []) as any[],
      greetingUsed: faqGreetingUsed,
      guestName: returningGuestName,
      mode: "early",
      ...faqArrivalContext(),
    });
    // Harga sudah dikirim dan belum ada booking: penutup membawa satu ajakan booking.
    if (fastFaq && fastFaq.intent === "thanks" && hasOpenQuote(rollingMessages)) {
      fastFaq.reply = THANKS_WITH_BOOKING_CTA_REPLY;
    }
    if (
      fastFaq &&
      fastFaq.intent === "thanks" &&
      (repeatsLastBotReply(fastFaq.reply, rollingMessages) || lastBotReplyWasClosing(rollingMessages))
    ) {
      // Penutup sudah terkirim tepat sebelumnya ("Terima kasih" lalu "Siap"):
      // jangan kirim kalimat penutup yang sama dua kali (log 7 Des 2026).
      await quickAck.beforeReplySend();
      console.info(`[Autoreply] Penutup sudah terkirim — diam untuk ${phone.slice(-6)}`);
      return "skipped_config";
    }
    if (fastFaq) {
      if (fastFaq.sendBrochure) await ensureFacilityBrochure();
      adoptReply(fastFaq.reply);
      if (fastFaq.staffAlert) await commitArrivalAlert(fastFaq.staffAlert);
      orchResult = {
        agentKey: "front-office",
        intent: fastFaq.intent,
        routingConfidence: 1,
        escalated: false,
        toolsUsed: ["faq-fast-path"],
        fastPath: true,
      };
      console.info(`[Autoreply] Fast-path FAQ (${fastFaq.intent}) for ${phone.slice(-6)}`);
    }
  }

  // Tidak ada sumber yang tahu → handoff (tetap tidak menebak). Calon tamu
  // tidak dijeda; tamu ber-booking dijeda singkat (30 menit).
  if (!reply && facilityUnanswered) {
    const fu = facilityUnanswered;
    const { buildAdminHandoffGuestReply } = await import("@/services/wa-autoreply/admin-handoff");
    const { facilityHandoffPauseMs } = await import("@/services/wa-autoreply/facility-fallback");
    adoptReply([fu.partialReply, buildAdminHandoffGuestReply("facility_unknown")].filter(Boolean).join("\n\n"));
    await startAdminHandoff("facility_unknown", `${lastMessage}\n\n[Tidak ada di KB/SOP/pelatihan: ${fu.missing.join(", ")}]`, {
      pauseMs: facilityHandoffPauseMs(fu.hasBooking),
    });
    orchResult = {
      agentKey: "front-office",
      intent: `facility_kb_${fu.topic}`,
      routingConfidence: 1,
      escalated: true,
      toolsUsed: ["room-facility-kb"],
      fastPath: true,
    };
    console.info(`[Autoreply] Facility handoff (${fu.topic}) for ${phone.slice(-6)}`);
  }

  if (!reply && !isManager && !bookingActive && !multiPendingInbound && isPerRoomRentalClarification(lastMessage)) {
    adoptReply(PER_ROOM_RENTAL_REPLY);
    orchResult = {
      agentKey: "front-office",
      intent: "per_room_rental_clarification",
      routingConfidence: 1,
      escalated: false,
      toolsUsed: ["deterministic-per-room-policy"],
      fastPath: true,
    };
    console.info(`[Autoreply] Deterministic per-room rental clarification for ${phone.slice(-6)}`);
  }

  // Jangan tanya tanggal ULANG bila tanggal sudah tersimpan dari turn
  // sebelumnya (booking-state slots / chat summary). Insiden 3 Juli 2026:
  // tamu tanya "7-8 Agustus" → dijawab penuh → tamu bilang "kalo ada yg
  // kosong kabari ya" → bot balik bertanya "rencana menginap tanggal
  // berapa?" padahal tanggalnya baru saja dibahas. Dengan guard ini pesan
  // jatuh ke buildContextualBookingInquiryReply yang memakai tanggal
  // tersimpan.
  const storedAvailabilitySlots = ((bookingState as any)?.slots ?? {}) as Record<string, unknown>;
  const hasStoredAvailabilityDates = !!(
    (storedAvailabilitySlots.checkIn ?? chatSummaryJson?.check_in) &&
    (storedAvailabilitySlots.checkOut ?? chatSummaryJson?.check_out)
  );
  if (!reply && !isManager && !availabilityBlocked && !multiPendingInbound && !wantsMedia && lastMessage && !hasStoredAvailabilityDates && !isExplicitBookingOrder(lastMessage, rooms ?? [])) {
    const needDatesReply = buildRecentAvailabilityNeedDatesReply(rollingMessages);
    if (needDatesReply) {
      adoptReply(needDatesReply.reply);
      orchResult = {
        agentKey: "front-office",
        intent: needDatesReply.intent,
        routingConfidence: 1,
        escalated: false,
        toolsUsed: ["deterministic-availability"],
        fastPath: true,
      };
      console.info(`[Autoreply] Deterministic availability need-dates reply for ${phone.slice(-6)}`);
    }
  }

  // Guard "malam ini": tamu yang bertanya JAM ("bisa check-in hari ini jam 8
  // malam?") sedang bertanya kebijakan waktu, bukan harga malam ini.
  const asksTimeNotPrice = /\b(jam|pukul|check\s*[- ]?in|checkin|check\s*[- ]?out|checkout)\b/i.test(lastMessage ?? "");
  if (!reply && !isManager && !availabilityBlocked && !multiPendingInbound && !wantsMedia && isTonightReply(lastMessage) && !asksTimeNotPrice && hasRecentPriceContext(rollingMessages)) {
    try {
      const tonightReply = await buildTonightPriceReply({
        rooms: rooms ?? [],
        property: p,
        origin,
      });
      if (tonightReply) {
        adoptReply(tonightReply.reply);
        orchResult = {
          agentKey: "front-office",
          intent: tonightReply.intent,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: ["deterministic-tonight-availability"],
          fastPath: true,
        };
        console.info(`[Autoreply] Deterministic tonight price reply for ${phone.slice(-6)}`);

        // Jalur ini melewati orchestrator. Tanpa persist, turn berikutnya
        // ("Saya pesan kamar deluxe") tidak melihat tanggal malam ini dan
        // fast-path need-dates menanyakan tanggal lagi (Agus Santoso, 18 Nov 2026).
        // Await supaya "pesan Deluxe" segera setelah daftar tarif tetap membaca slot baru.
        const tonightSlots = availabilitySlotPatch(tonightReply);
        if (tonightSlots) {
          const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
            p_phone: phone,
            p_last_topic: "availability",
            p_last_entity: null,
            p_slots: tonightSlots,
          });
          if (error) console.warn("[Autoreply] persist tonight dates failed:", error.message);
          else if (bookingState) {
            (bookingState as any).slots = { ...(((bookingState as any).slots ?? {}) as Record<string, unknown>), ...tonightSlots };
          }
        }
      }
    } catch (e) {
      console.warn("[Autoreply] deterministic tonight price failed (falling back to AI):", e);
    }
  }

  if (!reply && !isManager && !availabilityBlocked && !multiPendingInbound && !wantsMedia && lastMessage) {
    try {
      const activeSlots = ((bookingState as any)?.slots ?? {}) as Record<string, unknown>;
      const availabilitySlots = {
        checkIn: activeSlots.checkIn ?? chatSummaryJson?.check_in,
        checkOut: activeSlots.checkOut ?? chatSummaryJson?.check_out,
        checkoutAssumed: activeSlots.checkOut ? activeSlots.checkoutAssumed === true : false,
      };
      const guestCountReply = await buildGuestCountAfterAvailabilityReply({
        message: lastMessage,
        rooms: rooms ?? [],
        property: p,
        origin,
        dates: availabilitySlots,
        messages: rollingMessages,
      });
      if (guestCountReply && repeatsLastBotReply(guestCountReply.reply, rollingMessages)) {
        console.info(`[Autoreply] guest-count fast-path would repeat last reply for ${phone.slice(-6)} — handing to AI`);
      } else if (guestCountReply) {
        // This fast path bypasses the orchestrator, which normally stores party size.
        // Await the write so a quick "book Deluxe" cannot read the old defaults.
        if (guestCountReply.guests) {
          const partySlots = {
            partialAdults: guestCountReply.guests.adults,
            partialChildren: guestCountReply.guests.children,
          };
          const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
            p_phone: phone, p_last_topic: "availability", p_last_entity: null, p_slots: partySlots,
          });
          if (error) throw new Error(`Could not preserve guest count: ${error.message}`);
          if (bookingState) (bookingState as any).slots = { ...activeSlots, ...partySlots };
        }
        adoptReply(guestCountReply.reply);
        orchResult = {
          agentKey: "front-office",
          intent: guestCountReply.intent,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: ["deterministic-availability"],
          fastPath: true,
        };
        console.info(`[Autoreply] Deterministic availability guest-count reply for ${phone.slice(-6)}`);
      }
    } catch (e) {
      console.warn("[Autoreply] deterministic guest-count availability failed (falling back to AI):", e);
    }
  }

  if (
    !reply &&
    !isManager &&
    !multiPendingInbound &&
    !wantsMedia &&
    lastMessage &&
    !isRoomServiceMessage(lastMessage) &&
    !shouldSkipAvailabilityForExistingBooking({ message: lastMessage, hasActiveBooking })
  ) {
    try {
      const unitBedroomReply = await buildUnitBedroomPartyReply({
        message: lastMessage,
        rooms: rooms ?? [],
        property: p,
        origin,
        bookingSlots: ((bookingState as { slots?: Record<string, unknown> } | null)?.slots ?? null),
        chatSummary: chatSummaryJson as { check_in?: unknown; check_out?: unknown } | null,
      });
      if (unitBedroomReply && repeatsLastBotReply(unitBedroomReply.reply, rollingMessages)) {
        console.info(`[Autoreply] unit-bedroom fast-path would repeat last reply for ${phone.slice(-6)} — handing to AI`);
      } else if (unitBedroomReply) {
        adoptReply(unitBedroomReply.reply);
        orchResult = {
          agentKey: "front-office",
          intent: unitBedroomReply.intent,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: unitBedroomReply.dates
            ? ["deterministic-unit-bedroom", "check_room_availability"]
            : ["deterministic-unit-bedroom"],
          fastPath: true,
        };
        console.info(`[Autoreply] Unit/bedroom fast-path (${unitBedroomReply.intent}) for ${phone.slice(-6)}`);
        const unitSlots = availabilitySlotPatch(unitBedroomReply);
        if (unitSlots) {
          void runDeferred("Autoreply.persist-unit-bedroom-dates", async () => {
            const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
              p_phone: phone,
              p_last_topic: "availability",
              p_last_entity: null,
              p_slots: unitSlots,
            });
            if (error) console.warn("[Autoreply] persist unit-bedroom dates failed:", error.message);
          });
        }
      }
    } catch (e) {
      console.warn("[Autoreply] unit-bedroom reply failed (falling back to AI):", e);
    }
  }

  if (!reply && !isManager && !availabilityBlocked && !multiPendingInbound && !wantsMedia && lastMessage) {
    try {
      const largeGroupReply = await buildLargeGroupAvailabilityReply({
        message: lastMessage,
        messages: rollingMessages,
        rooms: rooms ?? [],
        property: p,
        origin,
        bookingSlots: ((bookingState as { slots?: Record<string, unknown> } | null)?.slots ?? null),
        chatSummary: chatSummaryJson as { check_in?: unknown; check_out?: unknown } | null,
      });
      if (largeGroupReply && repeatsLastBotReply(largeGroupReply.reply, rollingMessages)) {
        console.info(`[Autoreply] large-group fast-path would repeat last reply for ${phone.slice(-6)} — handing to AI`);
      } else if (largeGroupReply) {
        adoptReply(largeGroupReply.reply);
        orchResult = {
          agentKey: "front-office",
          intent: largeGroupReply.intent,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: ["deterministic-large-group"],
          fastPath: true,
        };
        console.info(`[Autoreply] Large-group availability fast-path for ${phone.slice(-6)}`);
        const largeGroupSlots = availabilitySlotPatch(largeGroupReply);
        if (largeGroupSlots) {
          void runDeferred("Autoreply.persist-large-group-dates", async () => {
            const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
              p_phone: phone,
              p_last_topic: "availability",
              p_last_entity: null,
              p_slots: largeGroupSlots,
            });
            if (error) console.warn("[Autoreply] persist large-group dates failed:", error.message);
          });
        }
      }
    } catch (e) {
      console.warn("[Autoreply] large-group availability failed (falling back to AI):", e);
    }
  }

  // Walk-in sebelum daftar kamar: "Bisa langsung datang tdk ya" jangan
  // dijawab ulang dengan "Mau pilih kamar yang mana" (31 Des 2026).
  if (
    !reply &&
    !isManager &&
    !availabilityBlocked &&
    !multiPendingInbound &&
    !wantsMedia &&
    lastMessage &&
    isWalkInArrivalQuestion(lastMessage)
  ) {
    try {
      const walkIn = await answerWalkInArrivalQuestion({
        message: lastMessage,
        today: todayWIB(),
        rooms: rooms ?? [],
        slots: ((bookingState as { slots?: Record<string, unknown> } | null)?.slots ?? null),
        summary: (chatSummaryJson ?? null) as { check_in?: unknown; check_out?: unknown } | null,
        runAvailability: (dates) =>
          checkRoomAvailability(
            { check_in: dates.checkIn, check_out: dates.checkOut },
            {
              supabasePublic: supabasePublic as any,
              supabaseAdmin: supabaseAdmin as any,
              rooms: rooms ?? [],
              property: p,
              today: todayWIB(),
              origin,
            } as any,
          ),
      });
      if (walkIn && !repeatsLastBotReply(walkIn.reply, rollingMessages)) {
        adoptReply(walkIn.reply);
        orchResult = {
          agentKey: "front-office",
          intent: walkIn.intent,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: ["walk-in-arrival", "check_room_availability"],
          fastPath: true,
        };
        console.info(`[Autoreply] Walk-in arrival reply (${walkIn.intent}) for ${phone.slice(-6)}`);
      }
    } catch (e) {
      console.warn("[Autoreply] walk-in arrival fast-path failed (falling back):", e);
    }
  }

  if (!reply && !isManager && !availabilityBlocked && !multiPendingInbound && !wantsMedia && lastMessage) {
    try {
      const availabilityReply = await buildDeterministicAvailabilityReply({
        message: lastMessage,
        rooms: rooms ?? [],
        property: p,
        origin,
        bookingSlots: ((bookingState as { slots?: Record<string, unknown> } | null)?.slots ?? null),
      });
      if (availabilityReply && repeatsLastBotReply(availabilityReply.reply, rollingMessages)) {
        console.info(`[Autoreply] availability fast-path would repeat last reply for ${phone.slice(-6)} — handing to AI`);
      } else if (availabilityReply) {
        const arrivalPlan = planGuestArrivalTurn({
          message: lastMessage,
          property: p as Record<string, unknown>,
          now: new Date(),
          availabilityReply: availabilityReply.reply,
          pending: activePendingStaffCheck(),
          offeredRoom: offeredRoomFromReply(availabilityReply.reply),
          availabilityAttempted: true,
        });
        const availabilityText = arrivalPlan.applies && arrivalPlan.reply
          ? arrivalPlan.reply
          : availabilityReply.reply;
        adoptReply(availabilityText);
        if (arrivalPlan.alert) await commitArrivalAlert(arrivalPlan.alert);
        orchResult = {
          agentKey: "front-office",
          intent: availabilityReply.intent,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: ["deterministic-availability"],
          fastPath: true,
        };
        console.info(`[Autoreply] Deterministic availability reply for ${phone.slice(-6)}`);

        // Persist tanggal yang ditanyakan ke conversation-state. Jalur ini
        // melewati orchestrator, jadi tanpa ini slot tanggal tak pernah
        // tersimpan dan turn berikutnya (mis. "per malam berapa?") akan
        // menanyakan tanggal lagi. Fire-and-forget — tak boleh menggagalkan reply.
        // Catatan: update_conversation_topic MENGGABUNG slots (jsonb ||), jadi cukup
        // kirim {checkIn, checkOut}; slot lama (jumlah tamu, tipe kamar) tetap ada.
        const availabilitySlots = availabilitySlotPatch(availabilityReply);
        if (availabilitySlots) {
          void runDeferred("Autoreply.persist-availability-dates", async () => {
            const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
              p_phone: phone,
              p_last_topic: "availability",
              p_last_entity: null,
              p_slots: availabilitySlots,
            });
            if (error) console.warn("[Autoreply] persist availability dates failed:", error.message);
          });
        }
      }
    } catch (e) {
      console.warn("[Autoreply] deterministic availability failed (falling back to AI):", e);
    }
  }

  // Fast-path kontekstual booking_inquiry: pesan tanya kamar/harga tanpa
  // menyebut tanggal, tetapi tanggal sudah tersimpan di slot/summary.
  // Jalur ini WAJIB dijalankan sebelum LLM supaya beban tinggi tidak
  // memaksa orkestrator agent (p95 ~15 s) untuk pekerjaan yang bisa
  // dihitung deterministik dari `checkRoomAvailability`.
  if (!reply && !isManager && !availabilityBlocked && !multiPendingInbound && !wantsMedia && lastMessage) {
    try {
      // Tamu MEMILIH kombinasi kamar ("1 family room + 1 kamar deluxe boleh")
      // — jangan ulangi daftar kombinasi (kasus Sofiah 14.10 WIB).
      const namesSelection = isRoomSelectionMessage(lastMessage, rooms ?? []);
      const contextualReply = namesSelection ? null : await buildContextualBookingInquiryReply({
        message: lastMessage,
        rooms: rooms ?? [],
        property: p,
        origin,
        bookingSlots: ((bookingState as any)?.slots ?? null) as Record<string, unknown> | null,
        chatSummary: chatSummaryJson as any,
      });
      if (contextualReply && repeatsLastBotReply(contextualReply.reply, rollingMessages)) {
        console.info(`[Autoreply] contextual fast-path would repeat last reply for ${phone.slice(-6)} — handing to AI`);
      } else if (contextualReply) {
        adoptReply(contextualReply.reply);
        orchResult = {
          agentKey: "front-office",
          intent: contextualReply.intent,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: ["deterministic-availability", "context-slots"],
          fastPath: true,
        };
        console.info(`[Autoreply] Contextual booking_inquiry fast-path for ${phone.slice(-6)}`);

        // Catatan: update_conversation_topic MENGGABUNG slots (jsonb ||), jadi cukup
        // kirim {checkIn, checkOut}; slot lama (jumlah tamu, tipe kamar) tetap ada.
        const contextualSlots = availabilitySlotPatch(contextualReply);
        if (contextualSlots) {
          void runDeferred("Autoreply.persist-contextual-availability-dates", async () => {
            const { error } = await (supabaseAdmin as any).rpc("update_conversation_topic", {
              p_phone: phone,
              p_last_topic: "availability",
              p_last_entity: null,
              p_slots: contextualSlots,
            });
            if (error) console.warn("[Autoreply] persist contextual dates failed:", error.message);
          });
        }
      }
    } catch (e) {
      console.warn("[Autoreply] contextual booking_inquiry fast-path failed (falling back to AI):", e);
    }
  }


  // "lihat pricelist" tanpa tanggal → tanya tanggal & jumlah tamu (harga ikut kalender).
  if (!reply && !isManager && !availabilityBlocked && !multiPendingInbound && !wantsMedia && lastMessage) {
    const slots = ((bookingState as any)?.slots ?? null) as Record<string, unknown> | null;
    const summary = (chatSummaryJson ?? null) as { check_in?: unknown; check_out?: unknown } | null;
    const hasKnownDates =
      (typeof slots?.checkIn === "string" && typeof slots?.checkOut === "string") ||
      (typeof summary?.check_in === "string" && typeof summary?.check_out === "string");
    const askDates = buildPricelistAskDatesReply({
      message: lastMessage,
      hasKnownDates,
      mentionsDate: !!parseAvailabilityDateRange(lastMessage, todayWIB()) || mentionsExplicitDateSignal(lastMessage),
    });
    if (askDates && !repeatsLastBotReply(askDates, rollingMessages)) {
      adoptReply(askDates);
      orchResult = {
        agentKey: "front-office",
        intent: "pricelist_ask_dates",
        routingConfidence: 1,
        escalated: false,
        toolsUsed: ["pricelist-ask-dates"],
        fastPath: true,
      };
      console.info(`[Autoreply] Pricelist ask-dates for ${phone.slice(-6)}`);
    }
  }


  // Fast-path deterministik untuk FAQ properti ringan (greeting, thanks,
  // alamat, kontak, jam check-in/out). Dijalankan setelah booking-inquiry
  // fast-path supaya "halo, ada kamar ga?" tetap masuk ke availability.
  if (!reply && !isManager && !bookingActive && !multiPendingInbound && !deferMediaToAi && lastMessage) {
    try {
      const propertyFaq = buildPropertyFaqReply({
        message: lastMessage,
        property: p as Record<string, unknown>,
        rooms: (rooms ?? []) as any[],
        greetingUsed: faqGreetingUsed,
        guestName: returningGuestName,
        mode: "late",
        ...faqArrivalContext(),
        availabilityAttempted: true,
      });
      if (propertyFaq) {
        if (propertyFaq.sendBrochure) await ensureFacilityBrochure();
        adoptReply(propertyFaq.reply);
        if (propertyFaq.staffAlert) await commitArrivalAlert(propertyFaq.staffAlert);
        orchResult = {
          agentKey: "front-office",
          intent: propertyFaq.intent,
          routingConfidence: 1,
          escalated: false,
          toolsUsed: ["property-faq-template"],
          fastPath: true,
        };
        console.info(`[Autoreply] Property FAQ fast-path (${propertyFaq.intent}) for ${phone.slice(-6)}`);
      }
    } catch (e) {
      console.warn("[Autoreply] property FAQ fast-path failed:", e);
    }
  }


  const explicitKey = p.ai_api_key?.trim();
  const lovableKey = process.env.LOVABLE_API_KEY?.trim();
  const useLovable = !explicitKey && !!lovableKey;
  const apiKey = explicitKey || lovableKey;
  if (!apiKey && !reply) {
    await quickAck.beforeReplySend();
    return "no_api_key";
  }

  const baseUrl = useLovable
    ? "https://ai.gateway.lovable.dev/v1"
    : (p.ai_base_url || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  const cfgModel = p.ai_model?.trim();
  const model = useLovable
    ? cfgModel?.includes("/")
      ? cfgModel
      : "google/gemini-2.5-flash"
    : cfgModel || "gpt-4o-mini";
  const llmConfig = apiKey ? { apiKey, baseUrl, model } : null;

  const aiCfgRaw = p.ai_lab_config as any;
  const sopEnabled = aiCfgRaw?.tools?.["sop-knowledge"]?.enabled ?? true;
  let sopText = "";
  let brosurFiles: { name: string; url: string }[] = [];

  const isQueueRetry = queueAttempt > 1;
  const loadHeavyRetrieval = !isQueueRetry && shouldLoadHeavyRetrieval(lastMessage ?? "");
  // SOP di-gate sebelum embedding. Pesan sosial lolos shouldLoadHeavyRetrieval
  // juga, tetapi cek ini tetap eksplisit supaya SOP tidak ikut jalan bila
  // gerbang training nanti dilonggarkan.
  const skipSopRetrieval = shouldSkipSopRetrieval(lastMessage ?? "");

  // "Ya" setelah brosur yang sudah terkirim bukan permintaan foto baru
  // (14 Des 2026: LLM memanggil send_room_photos pada "Ya").
  if (!reply && !isManager && lastMessage) {
    const continuation = planAffirmationAfterDeliveredMedia({
      message: lastMessage,
      messages: rollingMessages,
      explicitMediaOffer: isMediaOfferAcceptance(rollingMessages),
    });
    if (continuation && !repeatsLastBotReply(continuation, rollingMessages)) {
      adoptReply(continuation);
      orchResult = {
        agentKey: "front-office",
        intent: "media_followup",
        routingConfidence: 1,
        escalated: false,
        toolsUsed: ["media-context"],
        fastPath: true,
      };
      console.info(`[Autoreply] Bare affirmation after media — no resend for ${phone.slice(-6)}`);
    }
  }

  // O1: retrieval training signals dimulai DI SINI, paralel dengan SOP
  // retrieval di bawah — keduanya independen (embedding + RPC masing-masing).
  // Dulu serial: SOP selesai dulu baru training mulai, menambah ~0,3-0,8s.
  // Promise ini — sukses, kosong, ATAU gagal — menandai percobaan retrieval
  // selesai. Orchestrator tidak boleh embed training sekali lagi.
  const trainingSignalsPromise =
    !reply && llmConfig && loadHeavyRetrieval
      ? findTrainingSignals(
          supabaseAdmin as any,
          {
            userMessage: lastMessage ?? "",
            stage: (chatSummaryJson?.last_topic ?? null) as string | null,
            conversationContext: rollingMessages
              .slice(-6)
              .map((message) => `${message.direction === "in" ? "Tamu" : "Asisten"}: ${message.body}`)
              .join("\n"),
            roomType: (chatSummaryJson?.room_type ?? null) as string | null,
          },
          llmConfig,
          { positiveLimit: 2, negativeLimit: 0 },
        ).catch((e) => {
          console.warn("[Autoreply] training retrieval failed (non-fatal):", e);
          return { positiveExamples: [] as any[], negativeExamples: [] as any[] };
        })
      : null;

  if (sopEnabled && !reply && llmConfig && loadHeavyRetrieval && !skipSopRetrieval) {
    try {
      const sopQuery = [lastMessage, chatSummaryJson?.last_topic, chatSummaryJson?.room_type]
        .filter(Boolean)
        .join(" ");
      const supabaseUrl = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
      const [relevantSop, { data: brosurDocs }] = await Promise.all([
        sopQuery.trim()
          ? retrieveRelevantSopContext(supabaseAdmin as any, sopQuery, llmConfig, 3, 0.65)
          : Promise.resolve(""),
        (supabaseAdmin as any)
          .from("sop_documents")
          .select("name, file_path, doc_category, storage_bucket")
          .order("created_at", { ascending: true })
          .limit(40),
      ]);

      sopText = relevantSop.slice(0, 2500);
      brosurFiles = ((brosurDocs ?? []) as any[])
        .filter(isBrosurDoc)
        .filter((d) => d.file_path)
        .map((d) => {
          const bucket = (d.storage_bucket as string | undefined)?.trim() || "sop-documents";
          const url = `${supabaseUrl}/storage/v1/object/public/${bucket}/${d.file_path}`;
          return { name: isPdfUrl(url) ? BROCHURE_FILENAME : d.name, url };
        });
      // PDF di bucket `brosur` bisa saja belum terdaftar di sop_documents
      // (insiden 28 Sep 2026) — ambil langsung dari Storage/env.
      if (!brosurFiles.some((f) => isPdfUrl(f.url))) {
        const fallbackBrochure = await loadPublicBrochure().catch(() => null);
        if (fallbackBrochure) {
          brosurFiles = [{ name: fallbackBrochure.name, url: fallbackBrochure.url }, ...brosurFiles];
        }
      }
    } catch (e) {
      console.warn("[Autoreply] relevant SOP retrieval failed (continuing without SOP):", e);
    }
  }

  // Permintaan foto/fasilitas harus selalu punya daftar brosur, termasuk bila
  // gerbang SOP/embedding dilewati — kalau tidak, jalur AI tidak bisa melampirkan file.
  if (!reply && brosurFiles.length === 0 && (wantsMedia || facilityAsk || deferMediaToAi)) {
    try {
      brosurFiles = await loadBrosurAttachmentFiles();
    } catch (e) {
      console.warn("[Autoreply] brochure file list failed (non-fatal):", e);
    }
  }

  // ── Frustration / trust detection ──────────────────────────────────────
  // Tamu nulis "saya pusing", "ini benar?", "penipuan", "tidak AI kan?" dll.
  // Short-circuit sebelum AI dijalankan — kirim ringkasan booking + verifikasi
  // resmi, dan (kalau frustrasi) tandai handoff ke admin manusia.
  if (!manager && lastMessage) {
    try {
      const { detectFrustration, buildFrustrationReply, markHumanHandoff, createHandoffTicket } =
        await import("@/services/frustration-detector");
      const kind = detectFrustration(lastMessage);
      if (kind) {
        const { data: bs } = await (supabaseAdmin as any).rpc("get_active_booking_state", { p_phone: phone });
        const bookingContext = (bs as { context?: unknown } | null)?.context ?? {};
        const { reply: fReply, shouldHandoff } = buildFrustrationReply(kind, bookingContext);
        adoptReply(fReply);
        if (shouldHandoff) {
          await markHumanHandoff(supabaseAdmin, phone, bookingContext);
          // Buat tiket admin (dengan ringkasan booking, skor frustrasi, status open).
          const ticket = await createHandoffTicket(supabaseAdmin as any, {
            phone,
            threadId: c.thread_id ?? null,
            kind,
            triggerMessage: lastMessage,
            context: bookingContext,
          });
          // Notify super admin secara fire-and-forget.
          deferAfterReply("Autoreply.handoffNotify", async () => {
            try {
              const { notifyBotLoop } = await import("@/services/manager-notifier.service");
              await notifyBotLoop(supabaseAdmin as any, {
                phone,
                threadId: c.thread_id,
                toolName: "human-handoff",
                repeatCount: 1,
                lastArgs: JSON.stringify({ trigger: lastMessage.slice(0, 200), ticketId: ticket?.id }),
                sampleOutput: "Frustration detected — tamu butuh admin manusia. Tiket dibuat.",
              });
            } catch (e) {
              console.warn("[Autoreply] handoff notify failed:", e);
            }
          });
        }
        console.info(`[Autoreply] Frustration short-circuit (${kind}) for ${phone.slice(-6)}`);
      }
    } catch (e) {
      console.warn("[Autoreply] Frustration detector failed (non-fatal):", e);
    }
  }

  // ── Handoff admin dari pesan tamu: minta admin, cancel, komplain ──────
  if (!reply && !manager && lastMessage) {
    try {
      const { detectGuestHandoffTrigger, buildAdminHandoffGuestReply, detectTransferClaim, TRANSFER_CLAIM_REPLY } =
        await import("@/services/wa-autoreply/admin-handoff");
      const transferClaim = detectTransferClaim(lastMessage);
      const kind = detectGuestHandoffTrigger(lastMessage) ?? (transferClaim ? "payment_proof" : null);
      if (kind) {
        // Klaim sudah transfer: status tetap belum lunas sampai staf verifikasi.
        adoptReply(kind === "payment_proof" ? TRANSFER_CLAIM_REPLY : buildAdminHandoffGuestReply(kind));
        orchResult = {
          agentKey: "front-office",
          intent: "handoff",
          routingConfidence: 1,
          escalated: true,
          toolsUsed: ["admin-handoff"],
          fastPath: true,
        };
        await startAdminHandoff(kind, lastMessage);
      }
    } catch (e) {
      console.warn("[Autoreply] admin handoff detector failed (non-fatal):", e);
    }
  }

  // Balasan yang sudah tersusun membatalkan ack yang belum mengirim.
  // Sapaan dan small talk tidak dijadwalkan (shouldArmQuickAck).
  if (reply) quickAck.noteAnswerReady();

  let trainingExamples: any[] = [];
  let negativeExamples: any[] = [];
  if (!reply && trainingSignalsPromise) {
    const trainingSignals = await trainingSignalsPromise;
    trainingExamples = trainingSignals.positiveExamples;
    negativeExamples = trainingSignals.negativeExamples;

    if (trainingExamples.length > 0) {
      const top = trainingExamples[0];
      console.info(
        `[Autoreply] Training retrieval: ${trainingExamples.length} contoh ` +
          `(top ${top.source}/${top.similarity.toFixed(2)})`,
      );
    }
    if (negativeExamples.length > 0) {
      console.info(
        `[Autoreply] Negative retrieval: ${negativeExamples.length} contoh buruk ` +
          `(top sim ${negativeExamples[0].similarity.toFixed(2)})`,
      );
    }
  }

  // KB fasilitas ikut ke konteks AI supaya jawaban di jalur AI juga satu sumber.
  if (!reply && !isManager) {
    try {
      const kb = await import("@/services/room-facility-kb");
      const rows = await kb.loadFacilityKb(supabaseAdmin as any);
      const names = new Map<string, string>(
        ((rooms ?? []) as Array<{ id: string; name?: string | null }>).map((r) => [r.id, String(r.name ?? "Kamar")]),
      );
      const block = kb.buildFacilityKbPromptBlock(rows, names);
      sopText = sopText ? `${block}\n\n${sopText}` : block;
    } catch (e) {
      console.warn("[Autoreply] facility KB context failed (non-fatal):", e);
    }
  }

  // Booking-aware context (activeBookingContext) sudah dimuat sebelum fast path.

  if (!reply && (await guestSendBlockedByHandover())) {
    await quickAck.beforeReplySend();
    console.info(`[Autoreply] LLM suppressed — handover active for ${phone.slice(-6)}`);
    return "skipped_config";
  }

  for (let attempt = 1; attempt <= AI_MAX_ATTEMPTS && !reply; attempt++) {
    if (attempt > 1) await sleep(Math.min(1000 * attempt, 3000));
    // Extend the worker lock before each (potentially slow) AI attempt.
    if (onBeforeAttempt) await onBeforeAttempt().catch(() => {});
    const controller = new AbortController();
    // Anggaran AI tidak boleh menabrak deadline dinding-jam per klaim antrian:
    // sisakan waktu untuk persist outbound + kirim WhatsApp, dan kurangi waktu
    // yang sudah terpakai untuk memuat konteks/fast-path.
    const SEND_RESERVE_MS = 3_000;
    const elapsedMs = Date.now() - metrics.workerStartedAt;
    const aiBudgetMs = Math.max(
      6_000,
      Math.min(
        pickAiBudgetMs(lastMessage ?? ""),
        HANDLE_ONE_DEADLINE_MS - elapsedMs - SEND_RESERVE_MS,
      ),
    );
    // Deadline dinding-jam yang sama diteruskan ke orchestrator supaya timeout
    // tiap panggilan LLM dihitung dari SISA anggaran, bukan nilai statis yang
    // bisa melebihi anggaran ini (audit 7 Agu 2026 — B3). AbortController di
    // bawah tinggal jadi jaring pengaman terakhir, bukan pemutus rutin.
    const aiDeadlineAt = Date.now() + aiBudgetMs;
    const aiTimeout = setTimeout(() => controller.abort(), aiBudgetMs);
    if (!metrics.aiStartedAt) metrics.aiStartedAt = Date.now();
    const tStart = Date.now();
    try {
      const consecutiveInbound = countConsecutiveInbound(rollingMessages);
      const recoveryMode = consecutiveInbound >= 3;
      const unansweredMessages = recoveryMode
        ? getLastNInboundMessages(rollingMessages, consecutiveInbound)
        : undefined;

      // Surface any existing booking (with locked-in prices) so the agent
      // honours the agreed rate instead of re-quoting a fresh dynamic price
      // for a stay the guest already reserved. Best-effort, never blocks.
      const activeBooking = isManager
        ? null
        : await loadActiveBookingContext(phone, (rooms || []) as Array<{ id: string; name?: string | null }>);

      orchResult = await runMultiAgentOrchestration({
        phone,
        isManager,
        managerRole: isManager ? managerRoleOf(manager) ?? undefined : undefined,
        managerId: isManager ? manager?.id : undefined,
        // Riwayat dipotong di jeda >12 jam supaya topik hari lalu tidak dijawab ulang.
        messages: isManager ? rollingMessages : trimHistoryAtGap(rollingMessages),
        agentCtx: {
          property: p,
          rooms: rooms || [],
          sopText,
          brosurFiles,
          today: todayWIB(),
          lastMessage,
          chatSummary,
          chatSummaryJson,
          activeBooking: activeBooking ?? undefined,
          managerName: manager?.name ?? (isManager ? "Admin" : undefined),
          mode: isManager ? "managerial" : undefined,
          managerRole: isManager ? managerRoleOf(manager) ?? undefined : undefined,
          recoveryMode,
          unansweredMessages,
          activeBookingContext,
          guestProfile,
          chatPhone: phone,
          trainingRetrievalAttempted: trainingSignalsPromise !== null,
          trainingExamples: trainingExamples.map((ex) => ({
            id: ex.id,
            intent: ex.intent,
            stage: ex.stage,
            user_message: ex.user_message,
            ideal_assistant_response: ex.ideal_assistant_response,
          })),
          negativeExamples: negativeExamples.map((ex) => ({
            id: ex.id,
            user_message: ex.user_message,
            bad_response: ex.bad_response,
            correction: ex.correction,
          })),
        },
        toolCtx: {
          supabasePublic: supabasePublic as any,
          supabaseAdmin: supabaseAdmin as any,
          rooms: rooms || [],
          property: p,
          today: todayWIB(),
          origin,
          idempotencyKey: queueEntryId ? `wa_queue:${queueEntryId}` : undefined,
          llmConfig: llmConfig!,
          isManager: isManager || undefined,
          managerRole: isManager ? managerRoleOf(manager) ?? undefined : undefined,
          managerId: isManager ? manager?.id : undefined,
        },
        llmConfig: llmConfig!,
        signal: controller.signal,
        deadlineAt: aiDeadlineAt,
      });

      // Log any retry attempts that happened inside this run
      if (orchResult?.retries && orchResult.retries.length > 0) {
        const rows = orchResult.retries.map((r: any) => ({
          thread_id: c.thread_id,
          phone,
          agent_key: orchResult.agentKey ?? "front-office",
          attempt: r.attempt + 1, // 0-based to 1-based
          reason: r.reason,
          model,
          latency_ms: r.latency_ms,
          resolved: false,
          queue_entry_id: queueEntryId || null,
        }));
        try {
          await (supabaseAdmin as any).from("ai_retry_audit").insert(rows);
        } catch (err) {
          console.warn("[Autoreply] Failed to log retry audits:", err);
        }
      }

      if (orchResult?.reply) {
        adoptReply(orchResult.reply);

        // Heartbeat berbasis kemajuan: orkestrasi AI (bagian terlama pipeline)
        // baru saja selesai — segarkan lock SEKARANG, jangan bergantung pada
        // setInterval yang tick-nya bisa di-skip Cloudflare saat CPU sibuk.
        if (onBeforeAttempt) await onBeforeAttempt().catch(() => {});

        console.info(`[Inbound Processing] Phone: ${phone.slice(-6)} | Mode: ${mode} | PrevState: ${bookingState?.state || "IDLE"} | Msg: "${lastMessage}" | Agent: ${orchResult.agentKey} | Intent: ${orchResult.intent} | Tools: ${(orchResult.toolsUsed ?? []).join(",")}`);

        // Resolve all retry attempts for this message execution
        const updateQuery = (supabaseAdmin as any).from("ai_retry_audit").update({ resolved: true });
        if (queueEntryId) {
          try {
            await updateQuery.eq("queue_entry_id", queueEntryId);
          } catch (err) {
            console.warn("[Autoreply] Failed to resolve retry audits by queue entry:", err);
          }
        } else {
          const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
          try {
            await updateQuery.eq("phone", phone).eq("resolved", false).gte("created_at", twoMinutesAgo);
          } catch (err) {
            console.warn("[Autoreply] Failed to resolve retry audits by phone/time:", err);
          }
        }
        break;
      } else {
        // If runMultiAgentOrchestration returned normally but status is "error" or no reply,
        // and we haven't already logged retries (e.g. general orchestrator error), log it.
        if (orchResult?.error && (!orchResult.retries || orchResult.retries.length === 0)) {
          const latency = Date.now() - tStart;
          try {
            await (supabaseAdmin as any).from("ai_retry_audit").insert([
              {
                thread_id: c.thread_id,
                phone,
                agent_key: orchResult.agentKey ?? "front-office",
                attempt: 1,
                reason: orchResult.error === "Max turns exceeded" ? "max_turns_exceeded" : "orch_error",
                model,
                latency_ms: latency,
                resolved: false,
                queue_entry_id: queueEntryId || null,
              },
            ]);
          } catch (err) {
            console.warn("[Autoreply] Failed to log orch error:", err);
          }
        }
      }

      // Surface bot-loop signal ke super admin (fire-and-forget) —
      // berlaku baik saat ada reply maupun saat orchestrator gagal.
      if (orchResult?.loopAlert) {
        const la = orchResult.loopAlert;
        deferAfterReply("Autoreply.notifyBotLoop", async () => {
          try {
            const { notifyBotLoop } = await import("@/services/manager-notifier.service");
            await notifyBotLoop(supabaseAdmin as any, {
              phone,
              threadId: c.thread_id,
              toolName: la.toolName,
              repeatCount: la.repeatCount,
              lastArgs: la.lastArgs,
              sampleOutput: la.sampleOutput,
            });
          } catch (e) {
            console.warn("[Autoreply] notifyBotLoop failed:", e);
          }
        });
      }
    } catch (e) {
      console.error(`[Autoreply] AI attempt ${attempt}:`, e);
      const latency = Date.now() - tStart;
      const isTimeout =
        (e as { name?: string })?.name === "AbortError" ||
        String(e).includes("aborted") ||
        String(e).includes("timeout");
      const reason = isTimeout ? "timeout" : "fetch_error";
      try {
        await (supabaseAdmin as any).from("ai_retry_audit").insert([
          {
            thread_id: c.thread_id,
            phone,
            agent_key: "front-office",
            attempt: 1,
            reason,
            model,
            latency_ms: latency,
            resolved: false,
            queue_entry_id: queueEntryId || null,
          },
        ]);
      } catch (err) {
        console.warn("[Autoreply] Failed to log caught exception retry audit:", err);
      }
    } finally {
      clearTimeout(aiTimeout);
    }
  }
  if (metrics.aiStartedAt && !metrics.aiFinishedAt) metrics.aiFinishedAt = Date.now();

  if (!reply && orchResult?.status === "noop") {
    await quickAck.beforeReplySend();
    console.info(`[Autoreply] Orchestrator noop — staying silent for ${phone.slice(-6)}`);
    return "skipped_config";
  }

  let finalFallback = isManager ? MANAGER_FALLBACK_MESSAGE : FALLBACK_MESSAGE;
  if (!reply && !isManager) {
    try {
      const stateRecord = await getBookingState(supabaseAdmin as any, phone);
      finalFallback = buildStateAwareFallback(stateRecord.state);
    } catch (err) {
      console.warn("[Autoreply] Failed to fetch state for fallback:", err);
    }
  }

  // ── Jangan menyerah pada percobaan pertama ───────────────────────────────
  // Sebelumnya, satu attempt AI yang timeout langsung mengirim pesan "sistem
  // sedang lambat" ke tamu DAN menandai entry selesai. Beberapa detik kemudian
  // pesan tamu berikutnya memicu entry baru yang berhasil, sehingga tamu
  // melihat bot menyerah lalu menjawab sendiri — persis insiden 9 Agu 2026.
  //
  // Sekarang: bila fallback yang akan dikirim hanyalah pesan generik "sistem
  // lambat" DAN antrian masih punya sisa percobaan, jangan kirim apa-apa.
  // Kembalikan outcome retryable supaya `wa_queue_fail` menjadwalkan ulang
  // dengan backoff. Fallback ke tamu tetap dijamin oleh
  // `sendFailureFallbackToGuests()` setelah SELURUH percobaan habis.
  //
  // Fallback state-aware (mis. "mohon ketikkan nama lengkap") TIDAK ditunda —
  // itu balasan yang benar-benar berguna, bukan pengakuan kegagalan.
  const isGenericFallback = finalFallback === FALLBACK_MESSAGE || finalFallback === MANAGER_FALLBACK_MESSAGE;
  // Kegagalan kredit gateway (402/403) bersifat permanen sampai kredit diisi.
  // Retry hanya memperbesar lonjakan 402, jadi tandai sebagai outcome khusus
  // yang TIDAK di-retry oleh antrian.
  const creditFailure =
    !reply &&
    Array.isArray(orchResult?.retries) &&
    orchResult.retries.some(
      (r: { reason?: string }) =>
        r?.reason === "http_402" ||
        r?.reason === "http_403" ||
        (typeof r?.reason === "string" && r.reason.startsWith("fallback_openai_after_") && r.reason.includes("_failed_")),
    );
  if (creditFailure && queueEntryId) {
    await quickAck.beforeReplySend();
    console.error(
      `[Autoreply] AI credit failure (gateway 402/403) for ${phone.slice(-6)} — tidak di-retry`,
    );
    return "ai_credit_exhausted";
  }
  // Jika foto/tour sudah terkirim ke tamu, tidak perlu retry — retry akan
  // menjalankan ulang tool dan mengirim foto yang sama berulang kali.
  const mediaAlreadySent = (orchResult?.toolsUsed ?? []).some(
    (t: string) => t === "Room - Kirim Foto ke WA Tamu" || t === "Room - Kirim Link Virtual Tour 360°",
  );
  if (!reply && mediaAlreadySent) {
    adoptReply("Dengan senang hati, Kak 😊 Ini foto kamarnya. Rencana menginap tanggal berapa dan untuk berapa orang? Nanti kami cekkan kamarnya.");
  }
  if (!reply && isGenericFallback && queueEntryId && queueAttempt < QUEUE_MAX_ATTEMPTS) {
    await quickAck.beforeReplySend();
    console.warn(
      `[Autoreply] AI produced no reply for ${phone.slice(-6)} ` +
        `(attempt ${queueAttempt}/${QUEUE_MAX_ATTEMPTS}) — deferring to queue retry instead of ` +
        `sending a dead-end fallback`,
    );
    return "ai_no_reply";
  }


  // Semua percobaan habis dan fallback hanya generik → jangan berjanji
  // "segera kami kirim" tanpa ada yang mengirim. Serahkan ke admin.
  const terminalAiFailure = !reply && isGenericFallback && !isManager;
  if (terminalAiFailure) finalFallback = TERMINAL_FALLBACK_MESSAGE;
  const rawReply = reply ?? finalFallback;
  const isFallback = !reply;
  // Saat fallback dikirim, catat ALASAN-nya supaya dashboard/Activity Log bisa
  // membedakan timeout vs. max-turns vs. gateway-error vs. balasan kosong —
  // tanpa ini kita cuma tahu "fallback terjadi" tapi tidak tahu kenapa.
  const fallbackReason = isFallback ? (orchResult?.error ?? "no_reply_after_retries") : undefined;
  let attachUrl: string | undefined;
  let attachName: string | undefined;

  if (!isFallback && !brochureDelivered) {
    const picked = pickAttachment(lastMessage, rawReply, brosurFiles);
    attachUrl = picked.url;
    attachName = picked.name;
    if (picked.url) {
      console.info(`[Autoreply] Attachment selected: ${picked.name}`);
    }

    // Balasan menyangkal bisa mengirim foto (klaim yang selalu salah — properti
    // punya `send_room_photos`). `cleanReplyBody` akan membuang kalimatnya;
    // supaya tamu tidak berakhir tanpa apa-apa, lampirkan brosur bila ada.
    if (!attachUrl && brosurFiles.length > 0 && wantsMedia && deniesMediaCapability(rawReply)) {
      const brosur = brosurFiles.find((f) => /\.pdf(\?|$)/i.test(f.url)) ?? brosurFiles[0];
      attachUrl = brosur.url;
      attachName = brosur.name;
      console.warn(
        `[Autoreply] Media-denial detected for ${phone.slice(-6)} — stripping claim and ` +
          `force-attaching brochure "${brosur.name}"`,
      );
    }
  }

  // Strip any inline PDF URL that became the attachment + bare image URLs.
  const pdfToStrip = attachUrl && /\.pdf(\?|$)/i.test(attachUrl) ? attachUrl : undefined;
  const normalizedReply = normalizeBrochureReply(lastMessage, rawReply, attachName);
  let finalReply = cleanReplyBody(normalizedReply, pdfToStrip, lastMessage);
  if (roomServicePlan) finalReply = roomServicePlan.reply;
  if (!isManager && !roomServicePlan && soldOutMatchesOwnStay(finalReply, activeStays)) {
    const { notifyStaffAction } = await import("@/services/manager-notifier.service");
    finalReply = "Baik Kak, untuk tanggal booking Kakak yang sudah ada permintaan ini kami teruskan ke tim ya 🙏";
    if (orchResult) {
      orchResult.intent = "own_stay_not_waitlist";
      orchResult.escalated = true;
      orchResult.toolsUsed = [...(orchResult.toolsUsed ?? []), "existing-booking-guard"];
    }
    staffNotifyTasks.push(notifyStaffAction(supabaseAdmin, {
      dedupeKey: `own-stay:${c.thread_id ?? phone}:${queueEntryId ?? lastMessage}`,
      message: `Tamu sudah punya booking pada tanggal yang disebut penuh. Jangan masukkan daftar tunggu.\n${lastMessage ?? ""}`,
      url: "/admin/whatsapp",
      relatedId: c.thread_id ?? null,
    }).then(() => undefined));
    console.info(`[Autoreply] Sold-out suppressed for own stay ${phone.slice(-6)}`);
  }
  if (!isManager && !orchResult?.fastPath) {
    // Jangan menyalin pertanyaan lama tamu & jangan kirim daftar harga yang tidak diminta.
    const burstCount = Math.max(1, countConsecutiveInbound(rollingMessages));
    const burst = getLastNInboundMessages(rollingMessages, burstCount).join("\n");
    const inbound = rollingMessages.filter((m) => m.direction === "in").map((m) => m.body);
    const priorInbound = inbound.slice(0, Math.max(0, inbound.length - burstCount));
    finalReply = stripUnrequestedPriceList(stripEchoedGuestQuestions(finalReply, priorInbound), burst, orchResult?.toolsUsed ?? []);
  }
  // Klaim "tanggal sudah diubah" untuk booking yang sudah tercatat (jalur AI)
  // diganti jawaban jujur + admin diberi tahu. Booking tidak diubah di sini.
  if (!isManager) {
    try {
      const guard = await import("@/services/wa-autoreply/date-change-claim-guard");
      if (guard.claimsDateUpdated(finalReply)) {
        const { loadActiveUpcomingBookings } = await import("@/services/room-change-quote");
        const bookings = await loadActiveUpcomingBookings(supabaseAdmin as any, [phone], todayWIB());
        const toolsUsed = ((orchResult?.toolsUsed ?? []) as unknown[]).map(String);
        if (guard.shouldReplaceDateUpdateClaim({ reply: finalReply, hasRecordedBooking: bookings.length > 0, toolsUsed })) {
          const ref = bookings[0]?.referenceCode || null;
          console.warn(`[Autoreply] False date-update claim replaced for ${phone.slice(-6)} (${ref ?? "-"})`);
          finalReply = guard.buildHonestDateChangeReply(ref);
          const b = bookings[0];
          deferAfterReply("Autoreply.dateChangeNotify", async () => {
            const { notifyBookingChangeRequest } = await import("@/services/manager-notifier.service");
            await notifyBookingChangeRequest(supabaseAdmin as any, {
              phone,
              bookingCode: ref ?? "-",
              guestName: c.display_name ?? null,
              recordedCheckIn: b?.checkIn ?? null,
              recordedCheckOut: b?.checkOut ?? null,
              requestedChange: (lastMessage ?? "").slice(0, 240),
              threadId: c.thread_id ?? null,
              dedupeKey: `${ref ?? phone}:${(lastMessage ?? "").trim().slice(0, 80).toLowerCase()}`,
            });
          });
          await startAdminHandoff("booking_change_request", lastMessage ?? "", { notify: false });
        }
      }
    } catch (e) {
      console.warn("[Autoreply] date-claim guard failed (non-fatal):", e);
    }
  }
  if (!orchResult?.fastPath) {
    const delivery = {
      ...(orchResult?.mediaDelivery ?? emptyMediaDelivery()),
      brochureSent: brochureDelivered || !!orchResult?.mediaDelivery?.brochureSent,
      photoRoomsSent: [
        ...(orchResult?.mediaDelivery?.photoRoomsSent ?? []),
        ...turnDelivery.photoRoomsSent,
      ],
      photoRoomsFailed: [
        ...(orchResult?.mediaDelivery?.photoRoomsFailed ?? []),
        ...turnDelivery.photoRoomsFailed,
      ],
      anyMediaFailed: !!(orchResult?.mediaDelivery?.anyMediaFailed || turnDelivery.anyMediaFailed),
      genericPhotoSent: !!(orchResult?.mediaDelivery?.genericPhotoSent || turnDelivery.genericPhotoSent),
    };
    // AI mengklaim foto/brosur sudah dikirim padahal belum (insiden 14 Okt 2026,
    // "boleh liatt kamarnya dlu kakk?"). Kirim brosur betulan bila batas
    // kirim ulang mengizinkan, supaya klaimnya jadi benar; kalau tidak,
    // kalimat klaim dibuang oleh guard di bawah.
    if (!isManager && !attachUrl && !brochureDelivered && hasUnverifiedMediaClaim(finalReply, delivery)) {
      try {
        const sends = await loadThreadBrochureSendTimes(c.thread_id);
        const repeat = decideBrochureRepeat({ text: "", rooms: [], now: Date.now(), threadSendAts: sends });
        if (repeat.action === "send") {
          await quickAck.beforeReplySend();
          const outcome = await sendBrochureFastPath(c.wpp_token, sendTarget, phone, c.thread_id);
          if (outcome.status === "sent") {
            brochureDelivered = true;
            delivery.brochureSent = true;
            console.warn(`[Autoreply] unbacked media claim for ${phone.slice(-6)} — brochure sent to back it`);
          } else if (outcome.status === "failed") {
            brochureFailureUrl = outcome.file.url;
            delivery.anyMediaFailed = true;
          }
        }
      } catch (e) {
        console.warn("[Autoreply] unbacked-claim brochure rescue failed (non-fatal):", e);
      }
    }
    finalReply = guardUnverifiedMediaClaims(finalReply, delivery);
  }
  if (brochureFailureUrl && !finalReply.includes(brochureFailureUrl)) {
    finalReply = `${finalReply}\n\n${brochureLinkFallbackReply(brochureFailureUrl)}`.trim();
  }
  // Pomah ada di Jl. Dewi Sartika, BUKAN Lumbung/Lumbungsari (30 Okt 2026).
  if (!isManager && lastMessage) finalReply = ensureLocationCorrection(finalReply, lastMessage);

  // Guard kapasitas kombinasi kamar pada balasan LLM: buang opsi yang tidak
  // cukup untuk jumlah tamu atau mengklaim kapasitas salah (kasus Sofiah).
  if (!isManager && orchResult?.fastPath !== true) {
    try {
      const guarded = applyCombinationGuardToReply({
        reply: finalReply,
        rooms: (rooms ?? []) as Array<Record<string, unknown>>,
        slots: ((bookingState as any)?.slots ?? {}) as Record<string, unknown>,
        inboundBodies: rollingMessages.filter((m) => m.direction === "in").map((m) => m.body ?? ""),
        stay: (() => {
          const sl = ((bookingState as any)?.slots ?? {}) as Record<string, unknown>;
          const ci = typeof sl.checkIn === "string" && sl.checkIn >= todayWIB() ? sl.checkIn : null;
          return {
            checkIn: ci,
            checkOut: ci && typeof sl.checkOut === "string" ? sl.checkOut : null,
            checkoutAssumed: sl.checkoutAssumed === true,
            lastInbound: lastMessage,
          };
        })(),
      });
      // Fail-closed: teks hasil guard SELALU dipakai bila ada baris dibuang
      // (termasuk fallback aman saat semua opsi invalid).
      if (guarded.removed > 0) {
        finalReply = guarded.text;
        console.warn(
          `[Autoreply] removed ${guarded.removed} under-capacity combination line(s) for ${phone.slice(-6)} fallback=${guarded.fallback}`,
        );
      }
    } catch (e) {
      console.warn("[Autoreply] combination capacity guard failed (non-fatal):", e);
    }
  }

  // Invarian #5: balasan media jangan menanyakan ulang slot yang sudah
  // disebut tamu di percakapan ini (insiden 28 Sep 2026). Jumlah tamu
  // memakai partialAdults dan "ber 6", bukan hanya adults/guestCount.
  try {
    const slots = ((bookingState as any)?.slots ?? {}) as Record<string, unknown>;
    const recentInbound = rollingMessages.filter((m) => m.direction === "in").map((m) => m.body ?? "");
    const recentOutbound = rollingMessages.filter((m) => m.direction === "out").map((m) => m.body ?? "");
    finalReply = adaptMediaSlotQuestion(
      finalReply,
      mediaSlotsFromContext({
        slots,
        summary: chatSummaryJson as { check_in?: unknown; check_out?: unknown; guest_count?: unknown } | null,
        recentInbound,
        recentOutbound,
        today: todayWIB(),
      }),
    );
  } catch (e) {
    console.warn("[Autoreply] adaptMediaSlotQuestion failed (non-fatal):", e);
  }

  // Janji "berikut pilihan kamar:" tanpa baris kamar tidak boleh terkirim.
  // Isi dari check_room_availability (harga kalender / harga dasar). Kalau
  // tanggal atau stok tidak bisa dihitung, serahkan ke admin.
  if (!isManager && replyPromisesRoomListWithoutItems(finalReply)) {
    let replacement: string | null = null;
    try {
      const today = todayWIB();
      const slots = ((bookingState as any)?.slots ?? {}) as Record<string, unknown>;
      const inboundBodies = [
        lastMessage,
        ...[...rollingMessages].reverse().filter((m) => m.direction === "in").map((m) => m.body ?? ""),
      ];
      let parsed: { checkIn: string; checkOut: string } | null = null;
      for (const body of inboundBodies) {
        parsed = parseAvailabilityDateRange(body, today);
        if (parsed) break;
      }
      const slotIn = typeof slots.checkIn === "string" ? slots.checkIn : null;
      const slotOut = typeof slots.checkOut === "string" ? slots.checkOut : null;
      const sumIn = typeof chatSummaryJson?.check_in === "string" ? chatSummaryJson.check_in : null;
      const sumOut = typeof chatSummaryJson?.check_out === "string" ? chatSummaryJson.check_out : null;
      const checkIn = parsed?.checkIn ?? slotIn ?? sumIn;
      const checkOut = parsed?.checkOut ?? slotOut ?? sumOut;
      if (checkIn && checkOut && checkOut > checkIn && checkIn >= today) {
        const raw = await checkRoomAvailability(
          { check_in: checkIn, check_out: checkOut },
          {
            supabasePublic: supabasePublic as any,
            supabaseAdmin: supabaseAdmin as any,
            rooms: rooms ?? [],
            property: p,
            today,
            origin,
          } as any,
        );
        const guests = resolveDisplayedGuests(lastMessage, slots);
        const formatted = guests
          ? formatAvailabilityForGuestCount(raw, guests)
          : formatAvailabilityReply(raw, messageOpensWithGreeting(lastMessage));
        replacement = formatted?.reply ?? null;
      }
    } catch (e) {
      console.warn("[Autoreply] empty room-list rebuild failed:", e);
    }
    const repaired = replaceEmptyRoomListPromise(finalReply, replacement);
    if (repaired.handoff) {
      await startAdminHandoff("unknown_answer", lastMessage || finalReply, {});
    }
    console.warn(
      `[Autoreply] empty room-list promise replaced for ${phone.slice(-6)} handoff=${repaired.handoff}`,
    );
    finalReply = repaired.reply;
  }

  // ── Duplicate-send guard ────────────────────────────────────────────────
  // Worker bisa mati setelah WhatsApp gateway sukses tapi sebelum sempat menyimpan
  // outbound + memanggil queueComplete (zombie_timeout). Retry berikutnya
  // akan mencoba mengirim ulang → tamu menerima pesan dobel.
  // Dua lapis pengaman:
  //   (a) metadata.queue_entry_id sama → entry ini SUDAH pernah menghasilkan
  //       outbound. Cek TANPA batas waktu karena retry zombie bisa jalan
  //       beberapa menit setelah attempt pertama (lock TTL ~2 menit, dan
  //       jendela 120s ternyata kependekan sehingga retry lolos).
  //   (b) body identik & dikirim <300 detik terakhir → safety net untuk
  //       kasus queue_entry_id tidak tersimpan / berbeda tapi pesan sama.
  try {
    // (a) Cek by queue_entry_id TANPA filter waktu.
    if (queueEntryId) {
      const { data: existingForEntry } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("id, metadata")
        .eq("thread_id", c.thread_id)
        .eq("direction", "out")
        .filter("metadata->>queue_entry_id", "eq", queueEntryId)
        .limit(5);
      const existingFinalForEntry = (existingForEntry ?? []).find((m: any) => {
        const meta = (m.metadata ?? {}) as Record<string, unknown>;
        return meta.is_ack !== true && meta.send_status !== "failed";
      });
      if (existingFinalForEntry) {
        console.warn(
          `[Autoreply] Duplicate suppressed for ${phone.slice(-6)} ` +
            `(entry=${queueEntryId.slice(0, 8)}, match=entry)`,
        );
        await quickAck.beforeReplySend();
        await finishStaffNotifies();
        return "ok";
      }
    }

    // (b) Cek body identik / prefix mirip dalam 300 detik terakhir.
    // Normalisasi: lowercase + collapse whitespace supaya perbedaan spasi/newline
    // tidak lolos dedup. Prefix 140 char menangkap availability list yang sama
    // pembukanya walau bagian akhir (mis. total) sedikit berbeda karena race.
    const norm = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
    const finalNorm = norm(finalReply);
    const finalPrefix = finalNorm.slice(0, 140);
    // Insiden 26 Agu 2026 (+62 859-1446-84209): tamu bertanya ulang
    // "20-22 november masih tersedia ga kak kalau yg family suites" tiga menit
    // setelah daftar ketersediaan dikirim. Dedup body/prefix menganggapnya
    // pengiriman ganda dan MEMBISUKAN balasan — percakapan mati.
    // Dedup hanya boleh melindungi pengiriman ulang untuk turn yang SAMA,
    // yaitu outbound yang lahir setelah pesan tamu terakhir masuk. Karena itu
    // jendela dipotong pada waktu inbound terakhir (minus sedikit slack untuk
    // race webhook), bukan flat 300 detik.
    const { data: lastInboundRow } = await (supabaseAdmin as any)
      .from("whatsapp_messages")
      .select("sent_at")
      .eq("thread_id", c.thread_id)
      .eq("direction", "in")
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const floorMs = Date.now() - 300_000;
    const inboundMs = lastInboundRow?.sent_at
      ? new Date(lastInboundRow.sent_at).getTime() - 15_000
      : floorMs;
    const sinceIso = new Date(Math.max(floorMs, inboundMs)).toISOString();
    const { data: recentOut } = await (supabaseAdmin as any)
      .from("whatsapp_messages")
      .select("id, body, sent_at, metadata")
      .eq("thread_id", c.thread_id)
      .eq("direction", "out")
      .gte("sent_at", sinceIso)
      .order("sent_at", { ascending: false })
      .limit(5);
    const dup = (recentOut ?? []).find((m: any) => {
      const meta = (m.metadata ?? {}) as Record<string, unknown>;
      if (meta.is_ack === true || meta.send_status === "failed") return false;
      const otherNorm = norm(String(m.body ?? ""));
      if (!otherNorm) return false;
      if (otherNorm === finalNorm) return true;
      // Prefix match hanya untuk balasan yang cukup panjang supaya sapaan
      // singkat ('Halo Kak, ada yang bisa saya bantu?') tidak salah-blokir.
      if (finalPrefix.length >= 60 && otherNorm.startsWith(finalPrefix)) return true;
      return false;
    });
    if (dup) {
      console.warn(
        `[Autoreply] Duplicate suppressed for ${phone.slice(-6)} ` +
          `(entry=${queueEntryId?.slice(0, 8) ?? "-"}, match=body/prefix)`,
      );
      await quickAck.beforeReplySend();
      await finishStaffNotifies();
      return "ok";
    }

    // (c) Baris pembuka canned yang terulang (mis. "Baik Kak, kita kirimkan
    // link Virtual Tour 360° nya ya 🏠") lolos dedup body/prefix karena bagian
    // setelahnya berbeda. Di sini kita hanya membuang baris pembukanya supaya
    // isi baru tetap terkirim tanpa terasa mengulang.
    const lines = finalReply.split("\n");
    const firstIdx = lines.findIndex((l) => l.trim().length > 0);
    const firstLineNorm = firstIdx >= 0 ? norm(lines[firstIdx]) : "";
    if (firstLineNorm.length >= 15) {
      const openingRepeated = (recentOut ?? []).some((m: any) => {
        const meta = (m.metadata ?? {}) as Record<string, unknown>;
        if (meta.is_ack === true || meta.send_status === "failed") return false;
        const otherLines = String(m.body ?? "").split("\n");
        const otherFirst = otherLines.find((l) => l.trim().length > 0) ?? "";
        return norm(otherFirst) === firstLineNorm;
      });
      if (openingRepeated) {
        const stripped = lines.filter((_, i) => i !== firstIdx).join("\n").trim();
        if (!stripped) {
          console.warn(
            `[Autoreply] Duplicate suppressed for ${phone.slice(-6)} (match=opening-line)`,
          );
          await quickAck.beforeReplySend();
          await finishStaffNotifies();
          return "ok";
        }
        console.warn(`[Autoreply] Repeated opening line stripped for ${phone.slice(-6)}`);
        finalReply = stripped;
      }
    }


  } catch (e) {
    console.warn("[Autoreply] Dedup check failed (continuing):", e);
  }

  // Balasan "penuh" menyebut daftar tunggu → catat tanggalnya di tag thread.
  if (!isManager && c.thread_id && isSoldOutReply(finalReply) && mentionsWaitlist(finalReply) && !soldOutMatchesOwnStay(finalReply, activeStays)) {
    const memSlots = (((bookingState as any)?.slots ?? null) as Record<string, unknown> | null);
    deferAfterReply("Autoreply.waitlist", () =>
      registerWaitlistForThread(supabaseAdmin as any, {
        threadId: c.thread_id,
        phone,
        reply: finalReply,
        memSlots,
      }),
    );
  }

  const agentKey = orchResult?.agentKey ?? "front-office";
  const buildLatencyMetadata = () => ({
    latency_ms: Date.now() - metrics.workerStartedAt,
    ai_latency_ms:
      metrics.aiStartedAt && metrics.aiFinishedAt ? metrics.aiFinishedAt - metrics.aiStartedAt : null,
    send_latency_ms:
      metrics.sendStartedAt && metrics.sendFinishedAt ? metrics.sendFinishedAt - metrics.sendStartedAt : null,
    ack_sent: metrics.ackSentAt > 0,
    ack_latency_ms: metrics.ackSentAt ? metrics.ackSentAt - metrics.workerStartedAt : null,
    fast_path: orchResult?.fastPath === true,
  });
  const outboundMetadata = {
    agent: deriveAgentLabelFromKey(agentKey),
    tools_used: orchResult?.toolsUsed ?? [],
    agent_key: agentKey,
    intent: orchResult?.intent,
    routing_confidence: orchResult?.routingConfidence,
    escalated: orchResult?.escalated,
    is_fallback: isFallback,
    fallback_reason: fallbackReason,
    training_examples_used: orchResult?.trainingExamplesUsed ?? 0,
    training_example_ids: orchResult?.trainingExampleIds ?? [],
    queue_entry_id: queueEntryId ?? null,
    // Bukti apakah gateway meneruskan indikator mengetik ke Meta.
    typing_indicator: typingIndicatorShown,
    ...buildLatencyMetadata(),
  };

  // Giliran lain mungkin sudah menyerahkan chat ke manusia sementara kita
  // menyusun balasan. Jangan simpan (nanti di-rescue) dan jangan kirim.
  if (await guestSendBlockedByHandover()) {
    await quickAck.beforeReplySend();
    console.info(`[Autoreply] Outbound dropped — handover active for ${phone.slice(-6)}`);
    return "skipped_config";
  }

  // Persist outbound BEFORE calling WhatsApp gateway. Kalau worker mati setelah WhatsApp gateway
  // sukses, baris ini sudah ada dan dedup-guard di atas akan mencegah
  // pengiriman ulang pada retry berikutnya.
  const outboundRowId = await saveOutboundMessage(supabaseAdmin, {
    threadId: c.thread_id,
    body: finalReply,
    metadata: {
      ...outboundMetadata,
      send_status: "pending",
    } as any,
  });

  // ── Atomic claim per queue_entry_id ────────────────────────────────────
  // Dedup-guard di atas read-then-write: dua worker konkuren bisa sama-sama
  // lolos pengecekan dan dua-duanya menulis baris 'pending' + memanggil
  // WhatsApp gateway → tamu menerima pesan dobel. Setelah persist, pastikan baris
  // kita adalah final-reply pertama untuk entry ini. Kalau ada baris lebih
  // awal (non-ack, non-failed/superseded) milik worker lain, tandai punya
  // kita superseded dan jangan kirim.
  if (outboundRowId && queueEntryId) {
    try {
      const { data: peers } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("id, sent_at, metadata")
        .eq("thread_id", c.thread_id)
        .eq("direction", "out")
        .filter("metadata->>queue_entry_id", "eq", queueEntryId)
        .order("sent_at", { ascending: true })
        .limit(10);
      const finalPeers = (peers ?? []).filter((m: any) => {
        const meta = (m.metadata ?? {}) as Record<string, unknown>;
        return meta.is_ack !== true && meta.send_status !== "failed" && meta.send_status !== "superseded";
      });
      const winnerId = finalPeers[0]?.id ?? null;
      if (winnerId && winnerId !== outboundRowId) {
        try {
          await (supabaseAdmin as any)
            .from("whatsapp_messages")
            .update({ metadata: { ...outboundMetadata, send_status: "superseded" } as any })
            .eq("id", outboundRowId);
        } catch {
          // ignore
        }
        console.warn(
          `[Autoreply] Final-reply race lost for ${phone.slice(-6)} ` +
            `(entry=${queueEntryId.slice(0, 8)}) — skip WhatsApp gateway`,
        );
        void updateBookingFormSendLog({ body: finalReply, status: "superseded" });
        await quickAck.beforeReplySend();
        await finishStaffNotifies();
        return "ok";
      }
    } catch (e) {
      console.warn("[Autoreply] Atomic claim check failed (continuing):", e);
    }
  }

  // Heartbeat berbasis kemajuan: sebelum langkah I/O terakhir (WhatsApp gateway),
  // pastikan lock masih milik worker ini walau setInterval sempat di-skip.
  if (onBeforeAttempt) await onBeforeAttempt().catch(() => {});

  // Staf bisa membalas di inbox setelah giliran ini lolos pagar awal.
  // Baca ulang jeda dan pesan staf tepat sebelum kirim.
  if (!isManager && c.thread_id) {
    try {
      const { data: pauseRow } = await (supabaseAdmin as any)
        .from("whatsapp_threads")
        .select("ai_paused_until")
        .eq("id", c.thread_id)
        .maybeSingle();
      const pausedUntil = (pauseRow as { ai_paused_until?: string | null } | null)?.ai_paused_until ?? null;
      const since = new Date(metrics.workerStartedAt).toISOString();
      const { data: during } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("direction, sent_at, metadata, body")
        .eq("thread_id", c.thread_id)
        .eq("direction", "out")
        .gte("sent_at", since);
      const staffSpokeDuringTurn = ((during ?? []) as SilenceMessage[]).some((m) => {
        if (!isStaffOutboundMetadata(m.metadata)) return false;
        const sent = Date.parse(m.sent_at ?? "");
        return Number.isFinite(sent) && sent >= metrics.workerStartedAt;
      });
      if (
        shouldSuppressGuestSendForStaffPause({
          aiPausedUntil: effectivePauseForTurn(pausedUntil, staffSilenceBypassUntil),
          handoffSentenceThisTurn: adminHandoffDone,
          staffSpokeDuringTurn,
        })
      ) {
        if (outboundRowId) {
          try {
            await (supabaseAdmin as any)
              .from("whatsapp_messages")
              .update({
                metadata: { ...outboundMetadata, send_status: "superseded", reason: "staff_pause" } as any,
              })
              .eq("id", outboundRowId);
          } catch {
            // ignore
          }
        }
        console.info(`[Autoreply] Send suppressed — staff pause active for ${phone.slice(-6)}`);
        await quickAck.beforeReplySend();
        await finishStaffNotifies();
        return "skipped_config";
      }
    } catch (e) {
      console.warn("[Autoreply] staff pause recheck failed (non-fatal):", e);
    }
  }

  await quickAck.beforeReplySend();
  metrics.sendStartedAt = Date.now();
  let { ok: sent, error: sendErr } = await sendWhatsAppMessage(
    c.wpp_token,
    sendTarget,
    finalReply,
    attachUrl,
    attachName,
  );
  metrics.sendFinishedAt = Date.now();

  // If the attachment broke the send (e.g. unreachable file URL), retry with
  // the direct link appended so the guest still gets the brochure.
  if (!sent && attachUrl) {
    console.warn(`[Autoreply] Send with attachment failed (${sendErr}) — retrying with link`);
    metrics.sendStartedAt = Date.now();
    ({ ok: sent, error: sendErr } = await sendWhatsAppMessage(
      c.wpp_token,
      sendTarget,
      `${finalReply}\n\n${attachUrl}`.trim(),
    ));
    metrics.sendFinishedAt = Date.now();
  }

  // Matikan indikator "sedang mengetik" setelah kirim (sukses/gagal). Best-effort.



  if (!sent) {
    console.error(`[Autoreply] Send failed ${phone}: ${sendErr}`);
    // Tandai outbound row sebagai gagal kirim supaya retry tahu boleh kirim ulang
    // (dedup-guard mengandalkan body+window, jadi tetap aman dari double-send).
    if (outboundRowId) {
      try {
        await (supabaseAdmin as any)
          .from("whatsapp_messages")
          .update({
            metadata: {
              ...outboundMetadata,
              send_status: "failed",
              error: String(sendErr),
              ...buildLatencyMetadata(),
            } as any,
          })
          .eq("id", outboundRowId);
      } catch {
        /* non-fatal */
      }
    }
    void updateBookingFormSendLog({
      body: finalReply,
      status: "failed",
      failureReason: String(sendErr ?? "unknown"),
    });
    await finishStaffNotifies();
    return "send_failed";
  }

  if (outboundRowId) {
    try {
      await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .update({
          metadata: {
            ...outboundMetadata,
            send_status: "sent",
            ...buildLatencyMetadata(),
          } as any,
        })
        .eq("id", outboundRowId);
    } catch (e) {
      console.warn("[Autoreply] Failed to update send_status (non-fatal):", e);
    }
  }

  void updateBookingFormSendLog({ body: finalReply, status: "sent" });

  await markReplyCommitted();

  // Bot bilang "konfirmasi ke tim" = bot tidak tahu. Jangan biarkan tamu
  // menunggu tanpa ada yang diberi tahu (kasus Ika PG-GDWES, 17 Okt).
  if (terminalAiFailure && sent && !adminHandoffDone) {
    try {
      await startAdminHandoff("ai_unavailable", `${lastMessage}\n\n[AI gagal: ${fallbackReason ?? "unknown"}]`);
    } catch (e) {
      console.warn("[Autoreply] ai_unavailable handoff failed (non-fatal):", e);
    }
  }
  if (!isManager && sent && !adminHandoffDone) {
    try {
      const { replyDefersToStaff } = await import("@/services/wa-autoreply/admin-handoff");
      if (replyDefersToStaff(finalReply)) {
        const { detectFacilityTopic } = await import("@/services/room-facility-kb");
        const isFacility = !!detectFacilityTopic(lastMessage ?? "");
        let pauseMs: number | undefined;
        if (isFacility) {
          const { facilityHandoffPauseMs } = await import("@/services/wa-autoreply/facility-fallback");
          pauseMs = facilityHandoffPauseMs(bookingActive || !!hasActiveBooking);
        }
        await startAdminHandoff(isFacility ? "facility_unknown" : "unknown_answer", `${lastMessage}\n\n[Balasan bot] ${finalReply.slice(0, 200)}`, { pauseMs });
        if (!activePendingStaffCheck()) {
          await rememberPendingStaffCheck(pendingFromStaffDeferral(new Date()));
        }
      }
    } catch (e) {
      console.warn("[Autoreply] unknown-answer handoff failed (non-fatal):", e);
    }
  }

  void updateThreadAutoReplyMeta(supabaseAdmin, {
    threadId: c.thread_id,
    toolsUsed: orchResult?.toolsUsed ?? [],
  }).catch((e) => console.warn(e));

  // ── Conversation Monitor (fire-and-forget) ──────────────────────────────
  // Hitung berapa kali berturut-turut fallback dalam sesi ini.
  // Kami perkirakan dari metadata pesan outbound terakhir — bukan state
  // persisten agar tidak menambah latensi ke hot-path.
  deferAfterReply("Autoreply.conversationMonitor", async () => {
    try {
      // Hitung consecutive fallbacks: lihat N pesan outbound terakhir
      const { data: recentOut } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("metadata")
        .eq("thread_id", c.thread_id)
        .eq("direction", "out")
        .order("sent_at", { ascending: false })
        .limit(5);
      let consecutiveFallbacks = 0;
      for (const msg of (recentOut ?? []) as any[]) {
        if ((msg.metadata as any)?.is_fallback) consecutiveFallbacks++;
        else break;
      }
      if (isFallback) consecutiveFallbacks++; // hitung yang baru

      // Ambil guest name dari thread
      const { data: threadRow } = await (supabaseAdmin as any)
        .from("whatsapp_threads")
        .select("display_name, ai_auto")
        .eq("id", c.thread_id)
        .maybeSingle();
      const guestName = (threadRow as any)?.display_name ?? null;
      const aiAutoOn = (threadRow as any)?.ai_auto !== false;

      await checkConversation({
        db: supabaseAdmin as any,
        threadId: c.thread_id,
        phone,
        guestName,
        messages: rollingMessages,
        aiStatus: aiAutoOn ? "auto" : "human",
        isFallback,
        consecutiveFallbacks,
        summaryNeedsHuman: chatSummaryJson?.needs_human === true,
        summaryHandoffReason: chatSummaryJson?.handoff_reason ?? null,
      });
    } catch (e) {
      console.warn("[Autoreply] ConvMonitor check failed (non-fatal):", e);
    }
  });

  // Background summarizer: run AFTER the reply is sent so it never adds
  // latency to the user-visible turn. Perilaku (per keputusan produk):
  //   - Merangkum SESI BERJALAN setiap turn (bukan menunggu batas sesi 15 mnt),
  //     supaya panel admin terisi cepat begitu ada ≥3 pesan.
  //   - Butuh cukup pesan untuk layak dirangkum (SUMMARY_MIN_MESSAGES).
  //   - Cooldown (3 mnt) membatasi biaya; kata kunci penting meng-override-nya.
  //   - Saat tamu sedang mid-booking: TETAP perbarui context JSON (tipe kamar,
  //     status booking) tapi JANGAN timpa ringkasan TEKS — teks "wrap-up" baru
  //     ditulis setelah booking selesai agar tidak basi.
  // Pakai sesi yang sedang berjalan; fallback ke sesi sebelumnya bila perlu.
  const summarizableMessages =
    currentSessionMessages.length >= SUMMARY_MIN_MESSAGES ? currentSessionMessages : previousSession;
  // unresolved_question memaksa regen: begitu agent menjawabnya di turn ini,
  // summary harus segera diperbarui agar field-nya terhapus — tanpa ini,
  // cooldown 3 menit membuat "pertanyaan belum dijawab" basi menempel dan
  // terus disuntikkan ke prompt turn-turn berikutnya.
  const forced = shouldForceSummary(lastMessage) || !!chatSummaryJson?.unresolved_question;
  const summaryTextMissing = !chatSummary.trim();

  // Fallback deterministik: kalau kolom `chat_summary` masih kosong (thread
  // baru, LLM belum tersedia, atau LLM path akan di-skip), tanam seed dari
  // regex sederhana. Regex murni <5 ms. Di produksi waitUntil sering tidak
  // menahan janji ini; cron `/api/cron/wa-summary-refresh` (ditunggu, bukan
  // waitUntil) yang merapikan thread dengan pesan baru.
  if (summaryTextMissing) {
    deferAfterReply("Autoreply.summarySeedFallback", async () => {
      try {
        const { seedMissingThreadSummary } = await import("@/services/whatsapp-summary.service");
        const res = await seedMissingThreadSummary(supabaseAdmin, c.thread_id);
        if (res.updated) {
          console.info(`[SessionSummarizer] seed fallback applied (thread ${c.thread_id.slice(0, 8)})`);
        }
      } catch (e) {
        console.warn("[SessionSummarizer] seed fallback failed:", e);
      }
    });
  }

  if (summarizableMessages.length < SUMMARY_MIN_MESSAGES) {
    // not enough — silent skip (seed fallback di atas sudah menutupi)
  } else if (!llmConfig) {
    console.info(`[SessionSummarizer] summary skipped: no LLM config (thread ${c.thread_id.slice(0, 8)})`);
  } else if (cooldownActive(chatSummaryUpdatedAt) && !forced) {
    console.info(`[SessionSummarizer] summary skipped: cooldown (thread ${c.thread_id.slice(0, 8)})`);
  } else {
    if (forced && cooldownActive(chatSummaryUpdatedAt)) {
      console.info(
        `[SessionSummarizer] cooldown di-override karena pesan penting ` + `(thread ${c.thread_id.slice(0, 8)})`,
      );
    }
    deferAfterReply("Autoreply.sessionSummarizer", async () => {
      try {
        // Kirim hanya yang perlu: pesan baru sejak ringkasan terakhir, atau
        // seluruh sesi bila ringkasan lama sudah tidak layak jadi dasar.
        // `null` = tidak ada pesan baru sama sekali → lewati panggilan LLM.
        const plan = planSummaryWindow({
          messages: summarizableMessages,
          previous: chatSummaryJson,
          summaryUpdatedAt: chatSummaryUpdatedAt,
          existingSummary: chatSummary,
        });
        if (!plan) {
          console.info(
            `[SessionSummarizer] summary skipped: tidak ada pesan baru sejak ringkasan terakhir ` +
              `(thread ${c.thread_id.slice(0, 8)})`,
          );
          return;
        }

        const { data: bs } = await (supabaseAdmin as any).rpc("get_active_booking_state", { p_phone: phone });
        const bookingActive = !!(bs && bs.state && bs.state !== "IDLE");
        const summary = await generateSessionSummary(summarizableMessages, chatSummary, llmConfig, {
          plan,
          previousStructured: chatSummaryJson,
        });
        if (summary) {
          // Saat booking aktif → jsonOnly (jangan timpa teks). Selain itu → full.
          await updateThreadSummary(supabaseAdmin, c.thread_id, summary, {
            jsonOnly: bookingActive,
          });
          console.info(
            `[SessionSummarizer] summary ${bookingActive ? "json-only " : ""}` +
              `generated for ${phone.slice(-6)} ` +
              `(thread ${c.thread_id.slice(0, 8)}, mode=${plan.mode}, ` +
              `${plan.window.length}/${summarizableMessages.length} pesan, ` +
              `${summary.short_summary.length} chars, ` +
              `topic=${summary.last_topic ?? "-"}, room=${summary.room_type ?? "-"}, ` +
              `forced=${forced}, bookingActive=${bookingActive})`,
          );
        }
      } catch (e) {
        console.warn("[SessionSummarizer] Background run failed:", e);
      }
    });
  }


  await flushDeferredAfterReply();

  console.log(
    `[Autoreply] ✓ Sent to ${phone.slice(-6)} ` +
      `(latency=${Date.now() - metrics.workerStartedAt}ms, ` +
      `ai=${buildLatencyMetadata().ai_latency_ms ?? "-"}ms, ` +
      `send=${buildLatencyMetadata().send_latency_ms ?? "-"}ms, ` +
      `fastPath=${orchResult?.fastPath === true}, ack=${metrics.ackSentAt > 0})`,
  );
  return "ok";
}

function cooldownActive(updatedAt: string | null | undefined): boolean {
  if (!updatedAt) return false;
  const ageMs = Date.now() - new Date(updatedAt).getTime();
  return ageMs < SUMMARY_REGEN_COOLDOWN_MS;
}

// Outcomes that must NOT be retried — they are config/permanent, so retrying
// just burns attempts and delays the 'failed' terminal state.
const NON_RETRYABLE_OUTCOMES: ReadonlySet<AutoreplyOutcome> = new Set([
  "skipped_config",
  "no_api_key",
  "ai_credit_exhausted",
]);

const FALLBACK_SENT_MARKER_RE = /\[fallback_sent(?::[^\]]+)?\]/;

function hasFallbackSentMarker(lastError: unknown): boolean {
  return typeof lastError === "string" && FALLBACK_SENT_MARKER_RE.test(lastError);
}

function withFallbackSentMarker(lastError: unknown, marker: "[fallback_sent]" | "[fallback_sent:skipped]" | "[fallback_sent:claimed]" | "[fallback_sent:send_failed]"): string {
  const base = typeof lastError === "string" ? lastError.trim() : "";
  if (FALLBACK_SENT_MARKER_RE.test(base)) return base.slice(0, 500);
  return `${base} ${marker}`.trim().slice(0, 500);
}

/**
 * Poll-based worker: drain all currently-ready queue entries.
 *
 * Each iteration atomically claims the next ready entry (wa_queue_claim_next,
 * FOR UPDATE SKIP LOCKED), generates + sends the reply, then marks the entry
 * complete/failed under the claiming worker_id. The debounce/idle window is
 * enforced entirely by process_after in the DB — this worker never sleeps
 * waiting for it, so it is safe to run on a short interval and across many
 * instances concurrently (each entry is claimed by exactly one worker).
 *
 * Returns how many entries were processed in this invocation.
 */
export async function drainQueue(
  origin: string,
  maxBatch = 1,
  abortSignal?: AbortSignal,
): Promise<{ processed: number }> {
  const workerId = `w-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;

  // 1) Claim up to `maxBatch` entries in parallel. Each claim hits
  // FOR UPDATE SKIP LOCKED so concurrent claims don't collide.
  const claimResults = await Promise.allSettled(
    Array.from({ length: maxBatch }, () => queueClaimNext(supabaseAdmin, workerId)),
  );
  const claims = claimResults
    .map((r) => (r.status === "fulfilled" ? r.value : null))
    .filter((c): c is NonNullable<typeof c> => !!c);

  if (claims.length === 0) return { processed: 0 };

  // 2) Process claims concurrently. Each entry has its own heartbeat so a
  // slow one doesn't starve the others. If `abortSignal` fires we skip
  // starting new work — claims already in-flight finish or fail normally.
  const handleOne = async (claim: (typeof claims)[number]) => {
    const logPhone = claim.phone.slice(-6);
    let outcome: AutoreplyOutcome = "fatal";
    let queueCompleted = false;
    const completeQueue = async (completionResult: string) => {
      if (queueCompleted) return;
      await queueComplete(supabaseAdmin, claim.entryId, workerId, completionResult);
      queueCompleted = true;
    };

    // Kirim heartbeat pertama SEGERA setelah klaim supaya lock langsung
    // di-refresh (jangan menunggu tick pertama). Lalu tick tiap 7 detik —
    // lebih rapat dari TTL 40s (≈5 tick slack) supaya worker yang masih hidup
    // tapi sibuk (LLM + tools) tidak salah ditandai zombie oleh cron cleanup.
    void queueHeartbeat(supabaseAdmin, claim.entryId, workerId).catch(() => {});
    const heartbeatTimer = setInterval(() => {
      void queueHeartbeat(supabaseAdmin, claim.entryId, workerId).catch(() => {});
    }, 7_000);

    // Deadline dinding-jam per klaim: kalau pipeline (orkestrasi + persist +
    // WhatsApp gateway) melewati batas, kita paksa outcome fatal supaya cabang di bawah
    // memanggil queueFail SEBELUM Cloudflare mematikan worker. Tanpa ini,
    // worker mati diam-diam dan entry menjadi zombie (lock expired tanpa
    // completion) yang harus di-cleanup oleh cron dan tidak dapat fallback
    // segera.
    const deadlinePromise = new Promise<AutoreplyOutcome>((resolve) => {
      setTimeout(() => resolve("fatal"), HANDLE_ONE_DEADLINE_MS);
    });

    try {
      const workPromise = (async (): Promise<AutoreplyOutcome> => {
        if (abortSignal?.aborted) return "fatal";

        if (claim.attempt >= 1) {
          // Guard retry basi: kalau entry ini dicoba ulang (mis. setelah
          // zombie_timeout) TAPI sudah ada queue entry lebih baru untuk phone
          // yang sama yang sudah 'sent', balasan kita akan terasa telat/tidak
          // nyambung karena tamu sudah lanjut menanyakan hal lain. Skip.
          try {
            const { data: selfRow } = await (supabaseAdmin as any)
              .from("wa_conversation_queue")
              .select("created_at")
              .eq("id", claim.entryId)
              .maybeSingle();
            const selfCreatedAt = (selfRow as { created_at?: string } | null)?.created_at ?? null;
            if (selfCreatedAt) {
              const { data: newer } = await (supabaseAdmin as any)
                .from("wa_conversation_queue")
                .select("id")
                .eq("phone", claim.phone)
                .eq("status", "sent")
                .gt("created_at", selfCreatedAt)
                .limit(1);
              if (newer && newer.length > 0) {
                console.info(`[Drain] ${logPhone} skip stale retry (entry=${claim.entryId.slice(0, 8)}, attempt=${claim.attempt})`);
                return "skipped_config";
              }
            }
          } catch (guardErr) {
            console.warn(`[Drain] ${logPhone} stale-retry guard failed:`, guardErr);
          }
        }

        return executeAutoreplyForPhone(
          claim.phone,
          origin,
          () => queueHeartbeat(supabaseAdmin, claim.entryId, workerId).then(() => {}),
          claim.entryId,
          () => completeQueue("sent"),
          claim.attempt,
        );
      })();

      outcome = await Promise.race([workPromise, deadlinePromise]);
      if (outcome === "fatal" && !queueCompleted) {
        // Deadline mungkin memicu; catat supaya jelas di log kalau ini bukan
        // fatal biasa melainkan timeout dinding-jam yang mencegah zombie.
        console.warn(`[Drain] ${logPhone} wall-clock deadline hit — forcing queueFail`);
      }
    } catch (e) {
      console.error(`[Drain] ${logPhone} error:`, e);
      outcome = "fatal";
    } finally {
      clearInterval(heartbeatTimer);
    }

    if (outcome === "ok" || NON_RETRYABLE_OUTCOMES.has(outcome)) {
      const completionResult = outcome === "ok" ? "sent" : outcome;
      await completeQueue(completionResult);
    } else {
      await queueFail(supabaseAdmin, claim.entryId, workerId, outcome);
    }

    console.log(`[Drain] ${logPhone} outcome=${outcome} (entry ${claim.entryId.slice(0, 8)})`);
  };

  await Promise.allSettled(claims.map(handleOne));
  return { processed: claims.length };
}

export async function recoverUnqueuedInboundMessages(options?: {
  lookbackMinutes?: number;
  limit?: number;
}): Promise<{ recovered: number }> {
  const lookbackMinutes = options?.lookbackMinutes ?? 30;
  const limit = options?.limit ?? 10;
  const sinceIso = new Date(Date.now() - lookbackMinutes * 60_000).toISOString();

  const { data: inboundRows, error: inboundErr } = await (supabaseAdmin as any)
    .from("whatsapp_messages")
    .select("id, thread_id, body, sent_at")
    .eq("direction", "in")
    .gte("sent_at", sinceIso)
    .order("sent_at", { ascending: false })
    .limit(limit);

  if (inboundErr) {
    console.warn("[QueueRecovery] inbound lookup failed:", inboundErr.message);
    return { recovered: 0 };
  }

  const rows = ((inboundRows ?? []) as Array<{
    id: string;
    thread_id: string;
    body: string | null;
    sent_at: string;
  }>).filter((r) => r.id && r.thread_id && r.sent_at);

  if (rows.length === 0) return { recovered: 0 };

  const threadIds = Array.from(new Set(rows.map((r) => r.thread_id)));
  const { data: threadRows, error: threadErr } = await (supabaseAdmin as any)
    .from("whatsapp_threads")
    .select("id, phone")
    .in("id", threadIds);

  if (threadErr) {
    console.warn("[QueueRecovery] thread lookup failed:", threadErr.message);
    return { recovered: 0 };
  }

  const phoneByThread = new Map(
    ((threadRows ?? []) as Array<{ id: string; phone: string | null }>).map((t) => [t.id, t.phone]),
  );

  let recovered = 0;
  for (const row of rows.reverse()) {
    const phone = phoneByThread.get(row.thread_id);
    if (!phone) {
      logInboundSkip("QueueRecovery", "missing_thread_phone", {
        message_id: row.id,
        thread_id: row.thread_id,
      });
      continue;
    }

    try {
      // Predikat yang sama dengan redelivery webhook. Lewati tanpa log bila
      // sudah ter-cover — fungsi ini berjalan tiap menit dan sebagian besar
      // pesan memang sudah mengantri.
      const coverage = await assessInboundCoverage(supabaseAdmin, {
        messageId: row.id,
        threadId: row.thread_id,
        sentAt: row.sent_at,
        autoReplyEnabled: true,
      });
      if (coverage.action === "skip") continue;

      const { data: ctx, error: ctxErr } = await (supabaseAdmin as any).rpc("get_autoreply_context", {
        p_phone: phone,
      });
      if (ctxErr || !ctx) {
        console.warn(
          `[QueueRecovery] context lookup failed for ${phoneTail(phone)}: ${ctxErr?.message ?? "empty context"}`,
        );
        continue;
      }

      const c = ctx as { auto_reply_enabled?: boolean };
      if (!c.auto_reply_enabled) {
        logInboundSkip("QueueRecovery", "auto_reply_disabled", {
          message_id: row.id,
          phone_tail: phoneTail(phone),
        });
        continue;
      }
      if (!isMetaConfigured()) {
        logInboundSkip("QueueRecovery", "missing_send_token", {
          message_id: row.id,
          phone_tail: phoneTail(phone),
        });
        continue;
      }

      // Cek ulang persis sebelum upsert. Webhook bisa saja sudah mengantri
      // (atau worker sudah membalas) selagi context RPC berjalan. wa_queue_upsert
      // juga mengunci per nomor dan menggabungkan burst pending/waiting, jadi
      // dua upsert bersamaan tidak menjadi dua balasan.
      const again = await assessInboundCoverage(supabaseAdmin, {
        messageId: row.id,
        threadId: row.thread_id,
        sentAt: row.sent_at,
        autoReplyEnabled: true,
      });
      if (again.action === "skip") {
        logInboundSkip("QueueRecovery", again.reason, {
          message_id: row.id,
          phone_tail: phoneTail(phone),
          stage: "recheck",
        });
        continue;
      }

      const entry = await queueUpsert(supabaseAdmin, {
        phone,
        threadId: row.thread_id,
        messageId: row.id,
        body: row.body ?? "",
        delayMs: 0,
        // Beri jendela 30 detik agar worker sempat menjawab; 1s sebelumnya
        // langsung memicu max_wait_exceeded dan fallback "sistem sibuk".
        maxWaitMs: 30_000,
      });


      if (entry?.entryId) {
        recovered++;
        console.warn(
          `[QueueRecovery] recovered inbound ${row.id.slice(0, 8)} ` +
            `for ${phoneTail(phone)} into queue ${entry.entryId.slice(0, 8)}`,
        );
      }
    } catch (e) {
      console.warn(`[QueueRecovery] failed for message ${row.id.slice(0, 8)}:`, e);
    }
  }

  return { recovered };
}

/**
 * Kirim pesan fallback ke tamu untuk entry antrian yang sudah habis semua
 * percobaan (status='failed', biasanya akibat zombie_timeout berulang).
 *
 * Tanpa ini, tamu tidak menerima balasan apapun ketika orchestrator gagal
 * tiga kali — chatbot terlihat "diam". Helper ini menjamin minimal ada
 * acknowledgement, lalu menandai entry agar tidak dikirim ulang.
 *
 * Idempotent: melewati entry yang sudah ada outbound setelah completed_at
 * atau yang last_error-nya sudah berisi marker [fallback_sent].
 */
export async function sendFailureFallbackToGuests(): Promise<{
  notified: number;
}> {
  const sinceIso = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
  // Grace period: jangan kirim fallback langsung setelah entry di-mark
  // failed. Worker bisa saja masih hidup memproses outbound (WhatsApp gateway +
  // persistence) walau heartbeat telat. Tunggu 90 detik sejak completed_at
  // — jika benar-benar mati, fallback akan tetap terkirim. Jika worker
  // sebenarnya berhasil, pengecekan outbound di bawah akan menangkapnya
  // dan kita skip.
  const graceCutoffIso = new Date(Date.now() - 90_000).toISOString();
  const { data: failedEntries } = await (supabaseAdmin as any)
    .from("wa_conversation_queue")
    .select("id, phone, thread_id, created_at, completed_at, last_error, last_message_id, last_message_body")
    .eq("status", "failed")
    .gte("completed_at", sinceIso)
    .lte("completed_at", graceCutoffIso)
    .limit(20);

  if (!failedEntries || failedEntries.length === 0) {
    return { notified: 0 };
  }


  let notified = 0;
  for (const entry of failedEntries as any[]) {
    if (hasFallbackSentMarker(entry.last_error)) {
      continue;
    }

    const managerEntry = await resolveManagerByPhone(entry.phone);
    const isManagerEntry = !!managerEntry && !(await isManagerInGuestMode(entry.phone));
    const fallbackBody = isManagerEntry ? MANAGER_FALLBACK_MESSAGE : TERMINAL_FALLBACK_MESSAGE;

    // Lewati kalau worker sebenarnya sudah mengirim balasan sebelum di-mark zombie/failed,
    // atau ada queue lain yang sudah membalas thread ini.
    try {
      // (a) outbound yang sama queue_entry_id-nya → reply asli sudah terkirim.
      const { data: sameQid } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("id")
        .eq("thread_id", entry.thread_id)
        .eq("direction", "out")
        .eq("metadata->>queue_entry_id", entry.id)
        .limit(1);

      // (b) outbound apa pun setelah queue entry dibuat → percakapan sudah dilayani
      // (entah oleh worker yang sama sebelum zombie, queue lain, atau operator).
      const { data: anyOut } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("id")
        .eq("thread_id", entry.thread_id)
        .eq("direction", "out")
        .gte("sent_at", entry.created_at)
        .limit(1);

      // (c) queue lain yang lebih baru di thread sama → guest sudah lanjut, jangan ganggu.
      const { data: newerQueue } = await (supabaseAdmin as any)
        .from("wa_conversation_queue")
        .select("id")
        .eq("thread_id", entry.thread_id)
        .gt("created_at", entry.created_at)
        .limit(1);

      // (d) queue lock guard: ada worker yang sedang aktif memproses thread
      // ini (status processing/retrying dengan heartbeat masih segar). Kalau
      // ada, JANGAN kirim fallback — worker tersebut sedang menyelesaikan
      // balasan dan fallback akan jadi double-message ke tamu.
      const lockFreshSinceIso = new Date(Date.now() - 30_000).toISOString();
      const { data: activeWorker } = await (supabaseAdmin as any)
        .from("wa_conversation_queue")
        .select("id, status, locked_at")
        .eq("thread_id", entry.thread_id)
        .in("status", ["processing", "retrying"])
        .gte("locked_at", lockFreshSinceIso)
        .limit(1);

      // (e) inbound baru dari guest setelah entry ini → guest sudah lanjut
      // mengirim pesan baru. Kirim fallback hanya akan membingungkan: pesan
      // "sistem sibuk" muncul setelah guest sudah pindah topik. Biarkan
      // burst baru yang menjawab.
      const { data: newerInbound } = await (supabaseAdmin as any)
        .from("whatsapp_messages")
        .select("id")
        .eq("thread_id", entry.thread_id)
        .eq("direction", "in")
        .gt("sent_at", entry.created_at)
        .limit(1);

      if (
        (sameQid ?? []).length > 0 ||
        (anyOut ?? []).length > 0 ||
        (newerQueue ?? []).length > 0 ||
        (activeWorker ?? []).length > 0 ||
        (newerInbound ?? []).length > 0
      ) {
        console.info(
          `[Fallback] skip ${entry.id.slice(0, 8)} — worker_active=${(activeWorker ?? []).length > 0} newer_inbound=${(newerInbound ?? []).length > 0}`,
        );
        await (supabaseAdmin as any)
          .from("wa_conversation_queue")
          .update({ last_error: withFallbackSentMarker(entry.last_error, "[fallback_sent:skipped]") })
          .eq("id", entry.id);
        continue;
      }

    } catch (e) {
      console.warn("[Fallback] outbound lookup failed:", e);
    }

    // Ambil token WhatsApp gateway via context RPC.
    let waToken: string | null = null;
    let autoReplyEnabled = false;
    let fallbackSendTarget = entry.phone;
    try {
      const { data: ctx } = await (supabaseAdmin as any).rpc("get_autoreply_context", {
        p_phone: entry.phone,
      });
      const c = ctx as any;
      waToken = c?.wpp_token ?? null;
      autoReplyEnabled = !!c?.auto_reply_enabled;
      fallbackSendTarget = String(c?.send_target || c?.external_chat_id || entry.phone);
    } catch (e) {
      console.warn("[Fallback] context fetch failed:", e);
    }

    if (!isMetaConfigured() || (!autoReplyEnabled && !isManagerEntry)) {
      // Tandai tetap supaya tidak dicek terus-menerus.
      await (supabaseAdmin as any)
        .from("wa_conversation_queue")
        .update({ last_error: withFallbackSentMarker(entry.last_error, "[fallback_sent:skipped]") })
        .eq("id", entry.id);
      continue;
    }

    if (!isManagerEntry) {
      try {
        const snap = await loadThreadHandoverSnapshot(supabaseAdmin as any, {
          threadId: entry.thread_id,
          phone: entry.phone,
        });
        if (shouldSuppressBotSend(snap)) {
          await (supabaseAdmin as any)
            .from("wa_conversation_queue")
            .update({ last_error: withFallbackSentMarker(entry.last_error, "[fallback_sent:skipped]") })
            .eq("id", entry.id);
          console.info(`[Fallback] skip ${entry.id.slice(0, 8)} — handover active`);
          continue;
        }
      } catch (e) {
        console.warn("[Fallback] handover check failed (non-fatal):", e);
      }
    }

    // ── Atomic claim: tandai entry SEBELUM kirim (idempotency key) ─────────
    // Dua tick cron dapat melihat row 'failed' yang sama sebelum salah satu
    // menyetel marker. Tanpa claim atomik, keduanya akan memanggil WhatsApp gateway
    // dan tamu menerima dua pesan "sistem sibuk". Update bersyarat ini
    // menjamin hanya satu pemanggil yang mendapat baris (`select` akan
    // kosong untuk pemanggil yang kalah race).
    let claimWon = false;
    try {
      const { data: claimed } = await (supabaseAdmin as any)
        .from("wa_conversation_queue")
        .update({ last_error: withFallbackSentMarker(entry.last_error, "[fallback_sent:claimed]") })
        .eq("id", entry.id)
        .or("last_error.is.null,last_error.not.ilike.%[fallback_sent%")
        .select("id");
      claimWon = Array.isArray(claimed) && claimed.length > 0;
    } catch (e) {
      console.warn("[Fallback] claim failed:", e);
    }
    if (!claimWon) {
      console.info(`[Fallback] entry ${entry.id.slice(0, 8)} sudah diklaim worker lain — skip`);
      continue;
    }

    // Persist outbound BEFORE WhatsApp gateway (pola persist-then-send). Jika worker
    // mati setelah WhatsApp gateway tapi sebelum baris ini disimpan, claim di atas
    // sudah mengunci entry sehingga retry tidak akan kirim ulang.
    let outboundRowId: string | null = null;
    try {
      outboundRowId = await saveOutboundMessage(supabaseAdmin, {
        threadId: entry.thread_id,
        body: fallbackBody,
        metadata: {
          agent: "system",
          agent_key: "fallback",
          is_fallback: true,
          queue_entry_id: entry.id,
          send_status: "pending",
          reason: "queue_terminal_failure",
        } as any,
      });
    } catch (e) {
      console.warn("[Fallback] save outbound (pending) failed:", e);
    }

    const { ok, error: sendErr } = await sendWhatsAppMessage(waToken ?? "", fallbackSendTarget, fallbackBody);

    if (!ok) {
      console.warn(`[Fallback] send failed for ${entry.phone.slice(-6)}: ${sendErr}`);
      // Tandai final supaya tidak retry tanpa henti — claim sudah set,
      // tapi kita pertegas dengan marker terminal khusus.
      try {
        if (outboundRowId) {
          await (supabaseAdmin as any)
            .from("whatsapp_messages")
            .update({ metadata: { send_status: "failed", queue_entry_id: entry.id, is_fallback: true } as any })
            .eq("id", outboundRowId);
        }
        await (supabaseAdmin as any)
          .from("wa_conversation_queue")
          .update({ last_error: withFallbackSentMarker(entry.last_error, "[fallback_sent:send_failed]") })
          .eq("id", entry.id);
      } catch (e) {
        console.warn("[Fallback] mark send_failed failed:", e);
      }
      continue;
    }

    // Promote pending → sent.
    if (outboundRowId) {
      try {
        await (supabaseAdmin as any)
          .from("whatsapp_messages")
          .update({
            metadata: {
              agent: "system",
              agent_key: "fallback",
              is_fallback: true,
              queue_entry_id: entry.id,
              send_status: "sent",
              reason: "queue_terminal_failure",
            } as any,
          })
          .eq("id", outboundRowId);
      } catch (e) {
        console.warn("[Fallback] promote pending→sent failed:", e);
      }
    }

    await (supabaseAdmin as any)
      .from("wa_conversation_queue")
      .update({ last_error: withFallbackSentMarker(entry.last_error, "[fallback_sent]") })
      .eq("id", entry.id);
    if (!isManagerEntry) {
      try {
        const { triggerAdminHandoff } = await import("@/services/wa-autoreply/admin-handoff");
        await triggerAdminHandoff(supabaseAdmin as any, {
          phone: entry.phone,
          threadId: entry.thread_id ?? null,
          kind: "ai_unavailable",
          triggerMessage: `${entry.last_message_body ?? ""}\n\n[Antrian gagal: ${entry.last_error ?? "unknown"}]`,
        });
      } catch (e) {
        console.warn("[Fallback] ai_unavailable handoff failed:", e);
      }
    }

    // Eskalasi ke admin: buat handoff ticket supaya percakapan mati tidak
    // hilang dari radar. `createHandoffTicket` idempotent per (phone, open),
    // jadi aman dipanggil setiap tick fallback.
    if (!isManagerEntry) {
      try {
        const { createHandoffTicket } = await import("@/services/frustration-detector");
        const { data: lastInbound } = await (supabaseAdmin as any)
          .from("whatsapp_messages")
          .select("body")
          .eq("thread_id", entry.thread_id)
          .eq("direction", "in")
          .order("sent_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        await createHandoffTicket(supabaseAdmin as any, {
          phone: entry.phone,
          threadId: entry.thread_id,
          kind: "frustrated",
          triggerMessage: String(lastInbound?.body ?? "(pesan tidak tersedia)"),
          context: {
            reason: "queue_terminal_failure",
            queue_entry_id: entry.id,
            last_error: entry.last_error ?? null,
            created_at: entry.created_at,
          },
        });
      } catch (e) {
        console.warn("[Fallback] createHandoffTicket failed:", e);
      }
    }

    notified++;
    console.log(`[Fallback] ✓ Sent terminal-fail fallback to ${entry.phone.slice(-6)}`);
  }


  return { notified };
}

function roomTypeFromConversation(state: {
  last_entity?: Record<string, unknown> | null;
  slots?: Record<string, unknown> | null;
  context?: unknown;
} | null | undefined): string | undefined {
  if (!state) return undefined;
  const asText = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() ? value.trim() : undefined;

  const slots = state.slots ?? {};
  const fromSlots =
    asText(slots.partialRoomType) ??
    asText(slots.roomType) ??
    asText(slots.room_type) ??
    asText(slots.roomName);
  if (fromSlots) return fromSlots;

  const entity = state.last_entity;
  if (entity && typeof entity === "object") {
    const fromEntity =
      asText(entity.label) ??
      asText(entity.name) ??
      asText(entity.roomType) ??
      asText(entity.room_type);
    if (fromEntity) return fromEntity;
  }

  if (state.context && typeof state.context === "object") {
    const bag = state.context as Record<string, unknown>;
    return (
      asText(bag.selectedRoomType) ??
      asText(bag.requestedRoomType) ??
      asText(bag.roomName) ??
      asText(bag.roomType)
    );
  }
  return undefined;
}

function countConsecutiveInbound(messages: Array<{ direction: string; body: string }>): number {
  let count = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].direction === "in") {
      count++;
    } else {
      break;
    }
  }
  return count;
}

function getLastNInboundMessages(messages: Array<{ direction: string; body: string }>, n: number): string[] {
  const result: string[] = [];
  for (let i = messages.length - 1; i >= 0 && result.length < n; i--) {
    if (messages[i].direction === "in") {
      result.unshift(messages[i].body);
    } else {
      break;
    }
  }
  return result;
}
