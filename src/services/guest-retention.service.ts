/**
 * Retensi calon tamu: daftar tunggu saat penuh, tindak lanjut setelah harga,
 * pengingat pembayaran, dan sinyal permintaan tinggi untuk tarif puncak.
 *
 * Analisa log 2 Nov – 7 Des 2026: dari 57 tamu yang menanyakan kamar/harga,
 * 32 percakapan berakhir "penuh" (tanggal wisuda/libur) dan 27 diam setelah
 * bot memberi harga tanpa tindak lanjut; 2 booking WA kedaluwarsa tanpa bayar.
 *
 * Modul ini MURNI (tanpa IO) supaya semua keputusan teruji —
 * `scripts/test-guest-retention.ts`. IO-nya di
 * `routes/api.cron.guest-retention.ts` dan hook di `wa-autoreply.service.ts`.
 *
 * Batas Meta: pesan bebas ke tamu hanya sampai bila tamu chat dalam 24 jam
 * terakhir. Tindak lanjut dan pengingat jatuh di dalam jendela itu. Kabar
 * daftar tunggu bisa datang berhari-hari kemudian, jadi bila ditolak Meta,
 * staf dapat push untuk menghubungi tamu sendiri.
 */
import { formatStayEcho } from "@/lib/id-date";
import { isClearThanks } from "@/ai/router/message-gates";
import { allowsDeposit, isOnsitePaymentMethod, requiredDepositAmount } from "@/lib/deposit-policy";
import { isGuestCompletedPaymentStatement } from "@/ai/state-machine/booking-inline-answers";

const HOUR = 60 * 60_000;
const MINUTE = 60_000;
const WIB_OFFSET_MS = 7 * HOUR;

/* ------------------------------------------------------------------ */
/* Umum                                                                */
/* ------------------------------------------------------------------ */

export interface RetentionMessage {
  direction: "in" | "out";
  body: string | null;
  sent_at: string;
  metadata?: Record<string, unknown> | null;
}

/** Jam tenang WIB (21.00–08.00): tidak mengirim pesan yang tidak mendesak. */
export const QUIET_START_HOUR_WIB = 21;
export const QUIET_END_HOUR_WIB = 8;

export function isQuietHourWIB(nowMs: number): boolean {
  const hour = new Date(nowMs + WIB_OFFSET_MS).getUTCHours();
  return hour >= QUIET_START_HOUR_WIB || hour < QUIET_END_HOUR_WIB;
}

const SOLD_OUT_RE =
  /sudah penuh|seluruh kamar|semua kamar kami|kamar kami sudah penuh|sudah terisi/i;
const PRICE_RE = /\bRp\.?\s?\d/i;
const BOOKED_RE =
  /kode booking|booking-?nya sudah kami buat|reservasi anda telah berhasil|\bPG-[A-Z0-9]{4,}\b/i;
const SHORT_ACK_RE =
  /^(?:ok+|oke+|okay|okey|sip|siap|baik(?:lah)?|iya+|ya+|noted|hmm+|oh+|o+h? begitu|nanti(?: dulu)?|nanti (?:saya |aku )?(?:kabari|kabarin|diskusi|tanya)\w*.*|saya (?:diskusikan|tanya|kabari)\w*.*)(?:\s+(?:kak|ka|kk|kakak|min|ya|yah|dulu|deh|dong|nih))*[\s.!,🙏👍😊]*$/iu;

/** Balasan bot yang memuat harga dan bukan kabar penuh. */
export function isPriceQuote(body: string | null | undefined): boolean {
  const text = String(body ?? "");
  return PRICE_RE.test(text) && !SOLD_OUT_RE.test(text);
}

export function isSoldOutReply(body: string | null | undefined): boolean {
  return SOLD_OUT_RE.test(String(body ?? ""));
}

/** "Terima kasih", "ok kak", "nanti saya kabari" — penutup, bukan pertanyaan baru. */
export function isClosingSmallTalk(body: string | null | undefined): boolean {
  const text = String(body ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.includes("?") || text.length > 80) return false;
  return isClearThanks(text) || SHORT_ACK_RE.test(text);
}

function metaString(m: RetentionMessage, key: string): string {
  const v = m.metadata?.[key];
  return typeof v === "string" ? v : "";
}

function isManualAdmin(m: RetentionMessage): boolean {
  return m.direction === "out" && m.metadata?.is_manual_admin === true;
}

function isRetentionMessage(m: RetentionMessage, agentPrefix: string): boolean {
  return m.direction === "out" && metaString(m, "agent").startsWith(agentPrefix);
}

function ms(iso: string | null | undefined): number {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? t : NaN;
}

/* ------------------------------------------------------------------ */
/* 1a. Daftar tunggu                                                   */
/* ------------------------------------------------------------------ */

export const WAITLIST_TAG_PREFIX = "daftar-tunggu";
export const WAITLIST_NOTIFIED_TAG_PREFIX = "daftar-tunggu-dikabari";

/** Kalimat di balasan "penuh". Dipakai juga sebagai penanda untuk mendaftarkan tamu. */
export const WAITLIST_SOLD_OUT_NOTE =
  "Nomor Kakak kami catat di daftar tunggu untuk tanggal tersebut. Kalau ada kamar yang kosong (misalnya ada pembatalan), kami kabari lewat chat ini 🙏";

export function soldOutReplyWithWaitlist(periode: string): string {
  return `Maaf Kak, untuk tanggal ${periode} seluruh kamar kami sudah penuh.\n\n${WAITLIST_SOLD_OUT_NOTE}`;
}

export function mentionsWaitlist(reply: string | null | undefined): boolean {
  return String(reply ?? "").includes("daftar tunggu");
}

/** Konfirmasi singkat hanya merujuk janji daftar tunggu pada balasan bot terakhir. */
export function buildWaitlistAcknowledgement(messages: readonly { direction: string; body?: string | null }[]): string | null {
  const reversedInbound = [...messages].reverse().findIndex((message) => message.direction === "in");
  if (reversedInbound < 0) return null;
  const lastInbound = messages.length - 1 - reversedInbound;
  const inbound = messages[lastInbound]?.body ?? "";
  const previousBot = messages.slice(0, lastInbound).reverse().find((message) => message.direction === "out")?.body;
  if (!mentionsWaitlist(previousBot)) return null;
  const text = inbound.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!text || text.length > 100) return null;
  const acknowledgement = /^(?:(?:baik(?:lah)?|ok+|oke+|iya|ya|siap|sip|boleh|terima kasih|makasih|kabari|kabarin|dikabari|tolong|mohon|nanti|ditunggu|kak|kakak|kk|ka|eh+e*|he+|hehe+|dong|deh)\s*)+$/i;
  if (!acknowledgement.test(text)) return null;
  return "Baik Kak, nomor Kakak sudah tercatat di daftar tunggu untuk tanggal tersebut. Kami kabari lewat chat ini bila ada kamar kosong ya, Kak 🙏 Kalau ada tanggal alternatif, boleh disampaikan agar kami cekkan.";
}

export interface WaitlistEntry {
  checkIn: string;
  checkOut: string;
  /** 0 = jumlah tamu belum diketahui. */
  guests: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Label di `whatsapp_threads.tags`: "daftar-tunggu 2026-12-11→2026-12-12 4 tamu". Terlihat di inbox admin. */
export function buildWaitlistTag(entry: WaitlistEntry, prefix = WAITLIST_TAG_PREFIX): string {
  const guests = entry.guests > 0 ? ` ${Math.floor(entry.guests)} tamu` : "";
  return `${prefix} ${entry.checkIn}→${entry.checkOut}${guests}`;
}

export function parseWaitlistTag(tag: string, prefix = WAITLIST_TAG_PREFIX): WaitlistEntry | null {
  const re = new RegExp(
    `^${prefix} (\\d{4}-\\d{2}-\\d{2})→(\\d{4}-\\d{2}-\\d{2})(?: (\\d{1,3}) tamu)?$`,
  );
  const m = String(tag ?? "").match(re);
  if (!m) return null;
  const [, checkIn, checkOut, guests] = m;
  if (!ISO_DATE_RE.test(checkIn) || !ISO_DATE_RE.test(checkOut) || checkOut <= checkIn) return null;
  return { checkIn, checkOut, guests: guests ? Number(guests) : 0 };
}

/**
 * Tag baru setelah tamu didaftarkan. Rentang yang sama tidak digandakan;
 * rentang lain untuk tamu yang sama tetap disimpan (tamu bisa menanyakan dua tanggal).
 */
export function addWaitlistTag(tags: string[] | null | undefined, entry: WaitlistEntry): string[] {
  const current = (tags ?? []).filter(Boolean);
  const kept = current.filter((t) => {
    const parsed = parseWaitlistTag(t);
    return !(parsed && parsed.checkIn === entry.checkIn && parsed.checkOut === entry.checkOut);
  });
  return [...kept, buildWaitlistTag(entry)];
}

/**
 * Entri daftar tunggu dari slot percakapan (`wa_booking_states.slots`).
 * Jumlah tamu: `adults`/`guestCount`, atau sebagian (`partialAdults` + `partialChildren`).
 */
export function waitlistEntryFromSlots(
  slots: Record<string, unknown> | null | undefined,
  todayIso: string,
): WaitlistEntry | null {
  const s = slots ?? {};
  const checkIn = typeof s.checkIn === "string" ? s.checkIn : "";
  const checkOut = typeof s.checkOut === "string" ? s.checkOut : "";
  if (!ISO_DATE_RE.test(checkIn) || !ISO_DATE_RE.test(checkOut) || checkOut <= checkIn) return null;
  if (checkIn < todayIso) return null;
  const n = (v: unknown) =>
    Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0;
  const full = n(s.adults ?? s.guestCount) + n(s.children);
  const partial = n(s.partialAdults) + n(s.partialChildren);
  return { checkIn, checkOut, guests: Math.min(99, full || partial) };
}

export interface RoomTypeAvailability {
  name: string;
  available: number;
  /** Tamu maksimal per kamar, termasuk extra bed. */
  maxGuestsPerRoom: number;
}

export interface WaitlistCheck {
  tag: string;
  entry: WaitlistEntry;
  /** Hasil RPC ketersediaan untuk rentang ini. */
  availability: RoomTypeAvailability[];
}

export type WaitlistAction =
  | { kind: "notify"; tag: string; entry: WaitlistEntry; open: RoomTypeAvailability[] }
  | { kind: "drop"; tag: string; reason: "past" };

/** Kamar terbuka bila ada stok dan kapasitas total cukup untuk jumlah tamu. */
export function planWaitlist(checks: WaitlistCheck[], todayIso: string): WaitlistAction[] {
  const actions: WaitlistAction[] = [];
  for (const c of checks) {
    if (c.entry.checkIn < todayIso) {
      actions.push({ kind: "drop", tag: c.tag, reason: "past" });
      continue;
    }
    const open = c.availability.filter((r) => r.available > 0);
    if (open.length === 0) continue;
    const capacity = open.reduce(
      (sum, r) => sum + r.available * Math.max(1, r.maxGuestsPerRoom),
      0,
    );
    if (c.entry.guests > 0 && capacity < c.entry.guests) continue;
    actions.push({ kind: "notify", tag: c.tag, entry: c.entry, open });
  }
  return actions;
}

export function buildWaitlistOpenMessage(
  entry: WaitlistEntry,
  open: RoomTypeAvailability[],
): string {
  const lines = open.map((r) => `- ${r.name}: ${r.available} kamar`).join("\n");
  return (
    `Halo Kak 😊 Kabar baik dari Pomah Guesthouse: untuk tanggal ${formatStayEcho(entry.checkIn, entry.checkOut)} ` +
    `yang Kakak tanyakan, sekarang ada kamar yang kosong:\n${lines}\n\n` +
    "Kamarnya belum kami tahan. Kalau masih berminat, balas pesan ini ya, Kak, nanti langsung kami bantu proses bookingnya."
  );
}

/** Ganti tag daftar tunggu dengan tag "sudah dikabari" supaya tidak dikirim dua kali. */
export function markWaitlistNotified(tags: string[] | null | undefined, tag: string): string[] {
  const entry = parseWaitlistTag(tag);
  const rest = (tags ?? []).filter((t) => t !== tag);
  return entry ? [...rest, buildWaitlistTag(entry, WAITLIST_NOTIFIED_TAG_PREFIX)] : rest;
}

/* ------------------------------------------------------------------ */
/* 1b. Permintaan tinggi → tarif puncak                                */
/* ------------------------------------------------------------------ */

/** Minimal tamu berbeda yang menanyakan satu malam. */
export const DEMAND_MIN_GUESTS = 3;
/** Alert hanya bila sisa kamar malam itu sedikit (dari 8 kamar). */
export const DEMAND_MAX_AVAILABLE_ROOMS = 3;
/** Pertanyaan yang dihitung: 14 hari terakhir. */
export const DEMAND_LOOKBACK_MS = 14 * 24 * HOUR;
/** Malam yang dipantau: 90 hari ke depan. */
export const DEMAND_HORIZON_DAYS = 90;

export interface AskedStay {
  phone: string;
  checkIn: string;
  checkOut: string;
  askedAt: string;
}

/** Jumlah tamu berbeda per malam (check-in ≤ malam < check-out). */
export function countDemandByNight(
  stays: AskedStay[],
  nowMs: number,
  todayIso: string,
): Map<string, number> {
  const horizonEnd = addDaysIso(todayIso, DEMAND_HORIZON_DAYS);
  const byNight = new Map<string, Set<string>>();
  for (const s of stays) {
    if (!ISO_DATE_RE.test(s.checkIn) || !ISO_DATE_RE.test(s.checkOut) || s.checkOut <= s.checkIn)
      continue;
    const asked = ms(s.askedAt);
    if (!Number.isFinite(asked) || nowMs - asked > DEMAND_LOOKBACK_MS) continue;
    let night = s.checkIn;
    for (let i = 0; i < 31 && night < s.checkOut; i += 1) {
      if (night >= todayIso && night < horizonEnd) {
        const set = byNight.get(night) ?? new Set<string>();
        set.add(s.phone);
        byNight.set(night, set);
      }
      night = addDaysIso(night, 1);
    }
  }
  return new Map([...byNight].map(([night, set]) => [night, set.size]));
}

export interface DemandAlert {
  night: string;
  guests: number;
  availableRooms: number;
  totalRooms: number;
}

export function planDemandAlerts(
  demand: Map<string, number>,
  availabilityByNight: Map<string, { available: number; total: number }>,
): DemandAlert[] {
  const alerts: DemandAlert[] = [];
  for (const [night, guests] of [...demand].sort(([a], [b]) => a.localeCompare(b))) {
    if (guests < DEMAND_MIN_GUESTS) continue;
    const a = availabilityByNight.get(night);
    if (!a || a.available > DEMAND_MAX_AVAILABLE_ROOMS) continue;
    alerts.push({ night, guests, availableRooms: a.available, totalRooms: a.total });
  }
  return alerts;
}

export function buildDemandAlertMessage(
  alert: DemandAlert,
  fmtNight: (iso: string) => string,
): string {
  const stock =
    alert.availableRooms === 0
      ? "sudah penuh"
      : `sisa ${alert.availableRooms} dari ${alert.totalRooms} kamar`;
  return (
    `📈 PERMINTAAN TINGGI ${fmtNight(alert.night)}\n` +
    `Tamu yang menanyakan malam ini (14 hari terakhir): ${alert.guests}\n` +
    `Stok: ${stock}\n` +
    "Pertimbangkan menaikkan tarif malam ini dan tanggal event serupa (Admin → Harga, atau perintah ubah harga lewat WA)."
  );
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* 2. Ajakan booking + satu tindak lanjut                              */
/* ------------------------------------------------------------------ */

export const LEAD_FOLLOWUP_AGENT = "lead-followup";
/** Tunggu sejak pesan terakhir sebelum menindaklanjuti. */
export const LEAD_FOLLOWUP_AFTER_MS = 2 * HOUR;
/** Batas aman jendela 24 jam Meta, dihitung dari pesan tamu terakhir. */
export const LEAD_FOLLOWUP_WINDOW_MS = 22 * HOUR;

/** Penutup "terima kasih" sesudah harga: tambahkan satu ajakan booking. */
export const THANKS_WITH_BOOKING_CTA_REPLY =
  "Sama-sama, Kak 🙏 Kalau mau lanjut booking, cukup balas tipe kamar yang Kakak pilih, nanti langsung kami bantu proses ya.";

/**
 * True bila sejak harga terakhir dari bot belum ada booking dan tamu hanya
 * menutup dengan basa-basi. Dipakai untuk memilih penutup dengan ajakan.
 */
export function hasOpenQuote(
  messages: Array<{ direction: string; body?: string | null }>,
): boolean {
  let quoteIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.direction === "out" && isPriceQuote(m.body)) {
      quoteIdx = i;
      break;
    }
  }
  if (quoteIdx < 0) return false;
  for (const m of messages.slice(quoteIdx + 1)) {
    if (m.direction === "out" && BOOKED_RE.test(String(m.body ?? ""))) return false;
    if (m.direction === "out" && String(m.body ?? "") === THANKS_WITH_BOOKING_CTA_REPLY)
      return false;
  }
  return true;
}

/** Bot terakhir sudah menutup ("Sama-sama, Kak …"): jangan kirim penutup kedua. */
export function lastBotReplyWasClosing(
  messages: Array<{ direction: string; body?: string | null }>,
): boolean {
  const last = [...messages]
    .reverse()
    .find((m) => m.direction === "out" && String(m.body ?? "").trim());
  return /^sama-sama,? kak\b/i.test(String(last?.body ?? "").trim());
}

export interface LeadFollowupInput {
  /** Pesan thread, urut naik, minimal 24 jam terakhir. */
  messages: RetentionMessage[];
  nowMs: number;
  /** Booking dibuat untuk tamu ini setelah harga dikirim. */
  bookedSinceQuote: boolean;
  /** Tiket handoff terbuka / antrian aktif. */
  blocked: boolean;
  aiPausedUntil?: string | null;
  /** State mesin booking; selain IDLE berarti alur booking lain sedang berjalan. */
  bookingState?: string | null;
}

export type LeadFollowupDecision =
  | { send: true; quoteAt: string }
  | {
      send: false;
      reason:
        | "no_quote"
        | "already_followed_up"
        | "cta_sent"
        | "admin_engaged"
        | "guest_continued"
        | "too_soon"
        | "window_closed"
        | "quiet_hours"
        | "booked"
        | "blocked"
        | "ai_paused"
        | "booking_flow_active";
    };

export function planLeadFollowup(input: LeadFollowupInput): LeadFollowupDecision {
  const msgs = [...input.messages].sort((a, b) => ms(a.sent_at) - ms(b.sent_at));

  let quoteIdx = -1;
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m.direction === "out" && !isManualAdmin(m) && isPriceQuote(m.body)) {
      quoteIdx = i;
      break;
    }
  }
  if (quoteIdx < 0) return { send: false, reason: "no_quote" };
  const quote = msgs[quoteIdx];

  // Satu tindak lanjut per percakapan: sekali terkirim, tidak diulang sampai tamu chat lagi.
  const lastInboundIdx = msgs.map((m) => m.direction).lastIndexOf("in");
  if (
    msgs.slice(Math.max(0, lastInboundIdx)).some((m) => isRetentionMessage(m, LEAD_FOLLOWUP_AGENT))
  ) {
    return { send: false, reason: "already_followed_up" };
  }

  const after = msgs.slice(quoteIdx + 1);
  if (after.some(isManualAdmin)) return { send: false, reason: "admin_engaged" };
  if (after.some((m) => m.direction === "out" && BOOKED_RE.test(String(m.body ?? "")))) {
    return { send: false, reason: "booked" };
  }
  if (after.some((m) => m.direction === "in" && !isClosingSmallTalk(m.body))) {
    return { send: false, reason: "guest_continued" };
  }
  // Tamu sudah menutup dan bot sudah mengajak booking di penutupnya: cukup sekali.
  if (
    after.some(
      (m) => m.direction === "out" && String(m.body ?? "").trim() === THANKS_WITH_BOOKING_CTA_REPLY,
    )
  ) {
    return { send: false, reason: "cta_sent" };
  }

  const last = msgs[msgs.length - 1];
  if (input.nowMs - ms(last.sent_at) < LEAD_FOLLOWUP_AFTER_MS)
    return { send: false, reason: "too_soon" };

  const lastInbound = lastInboundIdx >= 0 ? msgs[lastInboundIdx] : null;
  if (!lastInbound || input.nowMs - ms(lastInbound.sent_at) > LEAD_FOLLOWUP_WINDOW_MS) {
    return { send: false, reason: "window_closed" };
  }

  if (input.bookedSinceQuote) return { send: false, reason: "booked" };
  if (input.blocked) return { send: false, reason: "blocked" };
  if (input.aiPausedUntil && ms(input.aiPausedUntil) > input.nowMs)
    return { send: false, reason: "ai_paused" };
  const state = String(input.bookingState ?? "IDLE").toUpperCase();
  if (state && state !== "IDLE") return { send: false, reason: "booking_flow_active" };
  if (isQuietHourWIB(input.nowMs)) return { send: false, reason: "quiet_hours" };

  return { send: true, quoteAt: quote.sent_at };
}

export function buildLeadFollowupMessage(
  stay?: { checkIn?: string | null; checkOut?: string | null } | null,
): string {
  const ci = stay?.checkIn ?? "";
  const co = stay?.checkOut ?? "";
  const when =
    ISO_DATE_RE.test(ci) && ISO_DATE_RE.test(co) && co > ci
      ? ` untuk ${formatStayEcho(ci, co)}`
      : "";
  return (
    `Halo Kak 😊 Mau memastikan saja, jadi menginap di Pomah Guesthouse${when}? ` +
    "Kalau mau lanjut, cukup balas tipe kamar yang Kakak pilih, nanti kami cek lagi dan bantu proses bookingnya. " +
    "Kalau rencananya berubah, tidak apa-apa ya, Kak 🙏"
  );
}

/* ------------------------------------------------------------------ */
/* 3. Pengingat pembayaran                                             */
/* ------------------------------------------------------------------ */

export const PAYMENT_REMINDER_AGENT = "payment-reminder";
/** Kirim saat sisa waktu ≤ 25 menit (batas bayar 1 jam). */
export const PAYMENT_REMINDER_BEFORE_MS = 25 * MINUTE;
/** Terlalu mepet: jangan kirim pengingat yang langsung disusul pembatalan. */
export const PAYMENT_REMINDER_MIN_REMAINING_MS = 3 * MINUTE;

export interface ReminderBooking {
  id: string;
  reference_code: string | null;
  status: string | null;
  payment_status: string | null;
  payment_method: string | null;
  expires_at: string | null;
  check_in: string | null;
  check_out: string | null;
  total_amount: number | string | null;
}

export function shouldRemindPayment(
  b: ReminderBooking,
  nowMs: number,
  alreadyReminded: boolean,
): boolean {
  if (alreadyReminded) return false;
  if (String(b.status ?? "") !== "pending") return false;
  if (String(b.payment_status ?? "") !== "unpaid") return false;
  if (isOnsitePaymentMethod(b.payment_method)) return false;
  const deadline = ms(b.expires_at);
  if (!Number.isFinite(deadline)) return false;
  const remaining = deadline - nowMs;
  return remaining <= PAYMENT_REMINDER_BEFORE_MS && remaining > PAYMENT_REMINDER_MIN_REMAINING_MS;
}

export interface PaymentSignalMessage {
  body: string | null;
  metadata: Record<string, unknown> | null;
}

/**
 * Tamu sudah mengirim lampiran bukti transfer atau menyatakan sudah transfer
 * sejak booking dibuat. Pesan yang dikirim harus pesan MASUK setelah booking dibuat.
 */
export function guestSignalledPayment(messages: PaymentSignalMessage[]): boolean {
  return messages.some(
    (m) =>
      m.metadata?.payment_proof_candidate === true ||
      isGuestCompletedPaymentStatement(String(m.body ?? "")),
  );
}

export type PaymentReminderPlan = "remind" | "staff_check" | "skip";

/**
 * Tamu yang sudah mengirim bukti / menyatakan transfer tidak diingatkan lagi:
 * yang belum beres adalah pencatatan di sisi kami, jadi staf yang dikabari.
 */
export function planPaymentReminder(
  b: ReminderBooking,
  nowMs: number,
  alreadyReminded: boolean,
  signalledPayment: boolean,
): PaymentReminderPlan {
  if (!shouldRemindPayment(b, nowMs, alreadyReminded)) return "skip";
  return signalledPayment ? "staff_check" : "remind";
}

export function buildUnrecordedPaymentStaffAlert(b: ReminderBooking, guestName?: string | null): string {
  const code = b.reference_code ?? "tanpa kode";
  const name = (guestName ?? "").trim() || "Tamu";
  return (
    `⚠️ PEMBAYARAN BELUM DICATAT\n\n` +
    `${name} sudah mengirim bukti / menyatakan sudah transfer untuk booking ${code}, ` +
    `tetapi statusnya masih belum dibayar.\n` +
    `Batas pembayaran pukul ${clockWIB(String(b.expires_at))}. ` +
    `Booking akan ditahan sampai staf menandai lunas atau membatalkan. Mohon cek mutasi rekening dan catat pembayarannya.`
  );
}

function nightsBetween(ci: string | null, co: string | null): number | null {
  const a = ms(`${ci}T00:00:00Z`);
  const b = ms(`${co}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  return Math.round((b - a) / (24 * HOUR));
}

function rupiah(n: number): string {
  return `Rp${Math.round(n).toLocaleString("id-ID")}`;
}

function clockWIB(iso: string): string {
  const d = new Date(ms(iso) + WIB_OFFSET_MS);
  return `${String(d.getUTCHours()).padStart(2, "0")}.${String(d.getUTCMinutes()).padStart(2, "0")} WIB`;
}

export function buildPaymentReminderMessage(b: ReminderBooking): string {
  const total = Number(b.total_amount ?? 0);
  const nights = nightsBetween(b.check_in, b.check_out);
  const code = b.reference_code ?? "booking Kakak";
  let amountLine = "";
  if (Number.isFinite(total) && total > 0) {
    amountLine = allowsDeposit(nights)
      ? `Minimal DP ${rupiah(requiredDepositAmount(nights, total))} (total ${rupiah(total)}).`
      : `Total yang perlu ditransfer ${rupiah(total)}.`;
  }
  return (
    `Halo Kak 😊 Mengingatkan, booking ${code} kami tahan sampai ${clockWIB(String(b.expires_at))}. ` +
    (amountLine ? `${amountLine} ` : "") +
    "Kalau sudah transfer, kirim foto bukti transfernya di chat ini ya. " +
    "Lewat dari jam tersebut, booking otomatis batal dan kamarnya kami lepas untuk tamu lain 🙏"
  );
}
