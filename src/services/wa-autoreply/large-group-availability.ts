/**
 * Rombongan yang tidak muat di satu kamar.
 *
 * Insiden 6 Des 2026: tamu 21 orang lalu "tgl 25-26 Desember". Tool
 * ketersediaan menyaring tiap tipe dengan kapasitas satu kamar, hasilnya
 * kosong, dan LLM mengulang panggilan sampai anggaran habis (`ai_no_reply`,
 * fallback "LLM gateway error").
 *
 * Jumlah tamu di sini adalah total rombongan. Kombinasi kamar memakai
 * `buildRoomCombinationRecommendations` (extra bed termurah dulu, sama
 * seperti tool WhatsApp). Booking chat memotong jumlah tamu di 8
 * (`cappedCount` di start_booking) — rombongan di atas itu ditawarkan lalu
 * diserahkan ke staf, tidak dibuat otomatis.
 */

import {
  availabilityCheckoutWasAssumed,
  guestsFromStoredSlots,
  isExplicitBookingOrder,
  mentionsExplicitDateSignal,
  parseAvailabilityDateRange,
  parseGuestCountFollowup,
  type ParsedGuestCount,
} from "@/services/wa-autoreply/message-parsers";

/** Batas `cappedCount` di start_booking_details. Di atas ini jumlah tamu terpotong. */
export const BOOKING_FLOW_MAX_GUESTS = 8;

export type CapacityRoom = {
  name?: string;
  capacity?: number | null;
  max_occupancy?: number | null;
  extrabed_capacity?: number | null;
};

/**
 * Kalimat penutup yang cocok dengan `replyDefersToStaff`, supaya tiket
 * handoff yang sudah ada yang membuka (bukan jalur handoff baru).
 */
export const LARGE_GROUP_STAFF_HANDOFF_LINE =
  "Penawarannya kami teruskan ke staf supaya dicatat ya, Kak.";

export function largestRoomCapacity(rooms: CapacityRoom[]): number {
  let max = 0;
  for (const room of rooms) {
    const standard = Math.max(0, Math.floor(Number(room.capacity ?? 0) || 0));
    const extra = Math.max(0, Math.floor(Number(room.extrabed_capacity ?? 0) || 0));
    max = Math.max(max, standard + extra);
  }
  return max;
}

/** Kapasitas standar satu kamar, tanpa extra bed. `capacity` menang; `max_occupancy` cadangan. */
export function standardRoomCapacity(room: CapacityRoom): number {
  const raw = room.capacity ?? room.max_occupancy ?? 0;
  const n = Math.floor(Number(raw) || 0);
  return n > 0 ? n : 0;
}

export function largestStandardOccupancy(rooms: CapacityRoom[]): number {
  let max = 0;
  for (const room of rooms) max = Math.max(max, standardRoomCapacity(room));
  return max;
}

/** True bila rombongan melebihi kapasitas standar kamar terbesar (extra bed tidak dihitung). */
export function partyExceedsStandardRoom(guestTotal: number, rooms: CapacityRoom[]): boolean {
  if (!Number.isFinite(guestTotal) || guestTotal <= 0) return false;
  const largest = largestStandardOccupancy(rooms);
  return largest > 0 && guestTotal > largest;
}

/**
 * Perlu rekomendasi kombinasi, bukan daftar tipe polos.
 * Termasuk 5–8 tamu yang masih muat di satu kamar hanya kalau ditambah extra bed
 * (kamar terbesar Pomah kapasitas standar 4).
 */
export function partyNeedsRoomCombination(guestTotal: number, rooms: CapacityRoom[]): boolean {
  return partyExceedsStandardRoom(guestTotal, rooms) || partyExceedsLargestRoom(guestTotal, rooms);
}

/** True bila satu kamar (standar + extra bed) tidak cukup untuk seluruh rombongan. */
export function partyExceedsLargestRoom(guestTotal: number, rooms: CapacityRoom[]): boolean {
  if (!Number.isFinite(guestTotal) || guestTotal <= 0) return false;
  const largest = largestRoomCapacity(rooms);
  return largest > 0 && guestTotal > largest;
}

/** True bila alur booking chat tidak bisa mencatat jumlah tamu ini tanpa memotongnya. */
export function partyExceedsBookingFlow(guestTotal: number): boolean {
  return Number.isFinite(guestTotal) && guestTotal > BOOKING_FLOW_MAX_GUESTS;
}

export function withLargeGroupHandoff(reply: string, guestTotal: number): string {
  if (!partyExceedsBookingFlow(guestTotal)) return reply;
  const stripped = reply
    .replace(/\n*Mau saya bantu proses opsi ini, Kak\?\s*$/i, "")
    .replace(/\n*Kakak mau saya bantu proses opsi \d+ kamar ini\?\s*$/i, "")
    .replace(/\n*Kakak mau pilih tipe kamar yang mana, atau butuh lebih dari 1 kamar\?\s*$/i, "")
    .trim();
  if (/teruskan ke staf/i.test(stripped)) return stripped;
  const lead =
    "Pemesanan untuk rombongan ini belum saya buat otomatis. " + LARGE_GROUP_STAFF_HANDOFF_LINE;
  return `${stripped}\n\n${lead}`;
}

function unboundedCount(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

/**
 * Tolak start_booking bila jumlah yang AKAN dicatat melebihi batas alur chat.
 * Angka eksplisit di argumen menang atas slot lama, supaya koreksi "2 orang"
 * tidak tertahan oleh rombongan sebelumnya.
 */
export function largeGroupBlocksAutoBooking(
  args: { adults?: unknown; children?: unknown },
  stored?: Record<string, unknown> | null,
): boolean {
  const adultsGiven = args.adults !== undefined && args.adults !== null && args.adults !== "";
  const childrenGiven = args.children !== undefined && args.children !== null && args.children !== "";
  const party = adultsGiven || childrenGiven
    ? unboundedCount(args.adults) + unboundedCount(args.children)
    : unboundedCount(stored?.partialAdults ?? stored?.adults) +
      unboundedCount(stored?.partialChildren ?? stored?.children);
  return partyExceedsBookingFlow(party);
}

export type LargeGroupStayPlan = {
  checkIn: string;
  checkOut: string;
  checkoutAssumed: boolean;
  guests: ParsedGuestCount;
};

/**
 * Tanggal + jumlah tamu untuk jalur cepat, tanpa LLM.
 * Pesan yang tidak membawa tanggal atau jumlah rombongan (mis. "wifi nya?")
 * tidak ikut, walaupun slot lama masih menyimpan keduanya.
 */
export function resolveLargeGroupStay(params: {
  message: string;
  today: string;
  messages?: Array<{ direction: string; body?: string }>;
  slots?: Record<string, unknown> | null;
  summary?: { check_in?: unknown; check_out?: unknown } | null;
  rooms: CapacityRoom[];
  now?: Date | string;
}): LargeGroupStayPlan | null {
  const message = params.message ?? "";
  const fromMessage = parseGuestCountFollowup(message);
  const fromSlots = guestsFromStoredSlots(params.slots);
  let fromHistory: ParsedGuestCount | null = null;
  for (const row of [...(params.messages ?? [])].slice(-8).reverse()) {
    if (row.direction !== "in") continue;
    const parsed = parseGuestCountFollowup(row.body ?? "");
    if (parsed) {
      fromHistory = parsed;
      break;
    }
  }
  const guests = fromMessage ?? fromSlots ?? fromHistory;
  if (!guests || !partyNeedsRoomCombination(guests.total, params.rooms)) return null;

  // Rombongan yang masih muat di alur booking (≤8) dan sedang memesan
  // eksplisit tetap masuk state machine — jangan timpa dengan daftar kamar.
  if (!partyExceedsBookingFlow(guests.total) && isExplicitBookingOrder(message, params.rooms)) {
    return null;
  }

  const explicit = parseAvailabilityDateRange(message, params.today, params.now);
  if (!explicit && mentionsExplicitDateSignal(message)) return null;

  const suppliesDate = !!explicit;
  const suppliesParty = !!fromMessage && partyNeedsRoomCombination(fromMessage.total, params.rooms);
  if (!suppliesDate && !suppliesParty) return null;

  const slotCheckIn = typeof params.slots?.checkIn === "string" ? params.slots.checkIn : null;
  const slotCheckOut = typeof params.slots?.checkOut === "string" ? params.slots.checkOut : null;
  const summaryCheckIn = typeof params.summary?.check_in === "string" ? params.summary.check_in : null;
  const summaryCheckOut = typeof params.summary?.check_out === "string" ? params.summary.check_out : null;
  const checkIn = explicit?.checkIn ?? slotCheckIn ?? summaryCheckIn;
  const checkOut = explicit?.checkOut ?? slotCheckOut ?? summaryCheckOut;
  if (!checkIn || !checkOut || checkOut <= checkIn || checkIn < params.today) return null;

  const checkoutAssumed = explicit
    ? availabilityCheckoutWasAssumed(message, params.today, params.now)
    : params.slots?.checkoutAssumed === true;

  return { checkIn, checkOut, checkoutAssumed, guests };
}
