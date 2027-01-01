/**
 * Pertanyaan tamu "bisa langsung datang?" (walk-in).
 *
 * Insiden 31 Des 2026: tamu sudah melihat Single masih tersedia, lalu bertanya
 * "Bisa langsung datang tdk ya". Bot hanya mengirim ulang daftar kamar, dan
 * saat pengumpulan data menjawab FAQ cara booking ("tidak perlu datang ke
 * tempat"). Walk-in dipisah dari "harus datang ke tempat untuk booking?".
 *
 * Jawaban memakai ketersediaan live. Kamar penuh atau status tidak pasti
 * tidak boleh dijanjikan bisa datang.
 */

import { formatStayEcho } from "@/lib/id-date";
import { WAITLIST_SOLD_OUT_NOTE } from "@/services/guest-retention.service";
import { detectFocusRoomName } from "@/services/wa-autoreply/availability-formatters";
import { parseAvailabilityDateRange } from "@/services/wa-autoreply/message-parsers";

export type WalkInRoomStock = {
  name: string;
  available: number | null;
  unavailable?: boolean;
};

export type WalkInSnapshot =
  | { status: "need_dates" }
  | { status: "unknown" }
  | {
      status: "available" | "full";
      period: string;
      rooms: WalkInRoomStock[];
    };

export type WalkInStayDates = { checkIn: string; checkOut: string };

const BOOKING_METHOD_RE =
  /\b(cara\s+(?:booking|pesan|order|reservasi)|gimana\s+(?:cara\s+)?(?:booking|pesan)|bagaimana\s+cara\s+(?:booking|pesan)|booking\s+(?:online|lewat\s+wa|via\s+wa|dari\s+sini|di\s*sini)|pesan\s+online|harus\s+(?:datang|ke\s+(?:tempat|lokasi))|datang\s+ke\s+tempat|datang\s+ke\s+lokasi)\b/i;

const WALK_IN_RE =
  /\b(?:walk[\s-]?in|langsung\s+datang|datang\s+langsung|datang\s+sekarang|langsung\s+ke\s+(?:tempat|lokasi|penginapan|pomah))\b/i;

const WALK_IN_ASK_RE =
  /\?|\b(?:bisa|boleh|apakah|apa|bisakah|bolehkah|tdk|tidak|gak|ga|nggak|ngga)\b/i;

function normalize(message: string): string {
  return String(message ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** True bila tamu menanyakan apakah boleh datang langsung / walk-in. */
export function isWalkInArrivalQuestion(message: string): boolean {
  const text = normalize(message);
  if (!text) return false;
  if (BOOKING_METHOD_RE.test(text) && !WALK_IN_RE.test(text)) return false;
  if (!WALK_IN_RE.test(text)) return false;
  return WALK_IN_ASK_RE.test(text);
}

function isoDate(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/** Tanggal pesan, lalu draft booking, slot percakapan, lalu ringkasan sesi. */
export function resolveWalkInStayDates(input: {
  message: string;
  today: string;
  context?: { checkIn?: string | null; checkOut?: string | null } | null;
  slots?: Record<string, unknown> | null;
  summary?: { check_in?: unknown; check_out?: unknown } | null;
}): WalkInStayDates | null {
  const fromMessage = parseAvailabilityDateRange(input.message, input.today);
  if (fromMessage) return fromMessage;

  const contextIn = isoDate(input.context?.checkIn);
  const contextOut = isoDate(input.context?.checkOut);
  if (contextIn && contextOut && contextOut > contextIn) {
    return { checkIn: contextIn, checkOut: contextOut };
  }

  const slotIn = isoDate(input.slots?.checkIn) ?? isoDate(input.slots?.check_in);
  const slotOut = isoDate(input.slots?.checkOut) ?? isoDate(input.slots?.check_out);
  if (slotIn && slotOut && slotOut > slotIn) {
    return { checkIn: slotIn, checkOut: slotOut };
  }

  const summaryIn = isoDate(input.summary?.check_in);
  const summaryOut = isoDate(input.summary?.check_out);
  if (summaryIn && summaryOut && summaryOut > summaryIn) {
    return { checkIn: summaryIn, checkOut: summaryOut };
  }

  return null;
}

function roomStock(room: WalkInRoomStock): number | null {
  if (room.unavailable) return 0;
  if (room.available == null || !Number.isFinite(room.available)) return null;
  return Math.max(0, Math.floor(room.available));
}

function findFocusRoom(rooms: WalkInRoomStock[], focusRoomName?: string | null): WalkInRoomStock | null {
  const focus = String(focusRoomName ?? "")
    .trim()
    .toLowerCase();
  if (!focus) return null;
  return rooms.find((room) => room.name.trim().toLowerCase() === focus) ?? null;
}

function availableRooms(rooms: WalkInRoomStock[]): Array<WalkInRoomStock & { available: number }> {
  return rooms
    .map((room) => ({ ...room, available: roomStock(room) }))
    .filter((room): room is WalkInRoomStock & { available: number } => room.available != null && room.available > 0);
}

function formatAlternatives(rooms: Array<WalkInRoomStock & { available: number }>): string {
  return rooms.map((room) => `- ${room.name}: ${room.available} kamar tersedia`).join("\n");
}

function withContinuation(reply: string, continuation?: string | null): string {
  const extra = continuation?.trim();
  return extra ? `${reply}\n\n${extra}` : reply;
}

/** Susun jawaban walk-in dari snapshot ketersediaan. Tidak menyebut harga. */
export function buildWalkInArrivalReply(input: {
  snapshot: WalkInSnapshot;
  focusRoomName?: string | null;
  continuation?: string | null;
}): string {
  const continuation = input.continuation ?? null;
  if (input.snapshot.status === "need_dates") {
    return withContinuation(
      "Untuk memastikan Kakak bisa langsung datang, saya perlu cek ketersediaan kamar dulu. Rencana menginap tanggal berapa, Kak?",
      continuation,
    );
  }
  if (input.snapshot.status === "unknown") {
    return withContinuation(
      "Ketersediaan kamar untuk datang langsung belum bisa saya pastikan saat ini, Kak. Saya tidak bisa menjanjikan walk-in sebelum stok kamar dicek. Kami cek terlebih dahulu ya, Kak.",
      continuation,
    );
  }

  const period = input.snapshot.period;
  const rooms = input.snapshot.rooms;
  const known = rooms.filter((room) => roomStock(room) != null);
  if (known.length === 0) {
    return buildWalkInArrivalReply({ ...input, snapshot: { status: "unknown" } });
  }

  const open = availableRooms(rooms);
  const focus = findFocusRoom(rooms, input.focusRoomName);
  const focusStock = focus ? roomStock(focus) : null;

  if (focus && focusStock == null) {
    return buildWalkInArrivalReply({ ...input, snapshot: { status: "unknown" } });
  }

  if (focus && focusStock === 0) {
    const alts = open.filter((room) => room.name !== focus.name);
    const altText =
      alts.length > 0
        ? `\n\nMasih ada tipe lain:\n${formatAlternatives(alts)}\n\nKalau Kakak mau, sebutkan tipe penggantinya ya.`
        : `\n\n${WAITLIST_SOLD_OUT_NOTE}`;
    return withContinuation(
      `Mohon maaf Kak, ${focus.name} untuk ${period} sudah penuh, jadi belum bisa kami janjikan datang langsung untuk tipe itu.${altText}`,
      continuation,
    );
  }

  if (focus && focusStock != null && focusStock > 0) {
    return withContinuation(
      `Bisa Kak, ${focus.name} masih tersedia untuk ${period}. Kakak boleh langsung datang. Supaya kamarnya aman, lebih baik booking dulu lewat WhatsApp ini ya.`,
      continuation,
    );
  }

  if (open.length === 0) {
    return withContinuation(
      `Mohon maaf Kak, untuk ${period} kamar sudah penuh, jadi belum bisa kami janjikan datang langsung.\n\n${WAITLIST_SOLD_OUT_NOTE}`,
      continuation,
    );
  }

  const names = open.map((room) => room.name).join(", ");
  return withContinuation(
    `Bisa Kak, Kakak boleh langsung datang. Untuk ${period}, masih ada kamar tersedia: ${names}. Supaya kamarnya aman, lebih baik booking dulu lewat WhatsApp ini ya.`,
    continuation,
  );
}

export function walkInSnapshotFromAvailabilityJson(
  raw: string,
  dates?: WalkInStayDates | null,
): WalkInSnapshot {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { status: "unknown" };
  }

  if (data.need_dates === true) return { status: "need_dates" };
  if (data.availability_unknown === true || data.ok === false) return { status: "unknown" };

  const kamar = Array.isArray(data.kamar) ? data.kamar : null;
  if (!kamar) {
    if (typeof data.reply_to_guest === "string" && /penuh|sold_out/i.test(String(data.status ?? data.reply_to_guest))) {
      const period =
        (typeof data.periode === "string" && data.periode) ||
        (dates ? formatStayEcho(dates.checkIn, dates.checkOut) : "tanggal tersebut");
      return { status: "full", period, rooms: [] };
    }
    return { status: "unknown" };
  }

  const rooms: WalkInRoomStock[] = kamar.map((row) => {
    const item = row as Record<string, unknown>;
    const availableRaw = item.kamar_tersedia;
    const available =
      availableRaw == null || availableRaw === ""
        ? null
        : Number.isFinite(Number(availableRaw))
          ? Number(availableRaw)
          : null;
    return {
      name: String(item.nama ?? "kamar"),
      available,
      unavailable: item.tidak_tersedia === true,
    };
  });

  const period =
    (typeof data.periode === "string" && data.periode) ||
    (typeof data.tanggal === "string" && data.tanggal) ||
    (dates ? formatStayEcho(dates.checkIn, dates.checkOut) : "tanggal tersebut");

  const stocks = rooms.map(roomStock);
  if (stocks.every((stock) => stock == null)) return { status: "unknown" };
  if (stocks.some((stock) => stock == null) && !stocks.some((stock) => (stock ?? 0) > 0)) {
    return { status: "unknown" };
  }
  const anyOpen = stocks.some((stock) => (stock ?? 0) > 0);
  return { status: anyOpen ? "available" : "full", period, rooms };
}

export function walkInSnapshotFromAvailabilityMap(input: {
  rooms: Array<{ id: string; name: string }>;
  availability: Map<string, number | null> | null;
  checkIn: string;
  checkOut: string;
}): WalkInSnapshot {
  if (!input.availability) return { status: "unknown" };
  const rooms: WalkInRoomStock[] = input.rooms.map((room) => ({
    name: room.name,
    available: input.availability?.has(room.id) ? (input.availability.get(room.id) ?? null) : null,
  }));
  const stocks = rooms.map(roomStock);
  if (stocks.every((stock) => stock == null)) return { status: "unknown" };
  const anyOpen = stocks.some((stock) => (stock ?? 0) > 0);
  if (!anyOpen && stocks.some((stock) => stock == null)) return { status: "unknown" };
  return {
    status: anyOpen ? "available" : "full",
    period: formatStayEcho(input.checkIn, input.checkOut),
    rooms,
  };
}

export function resolveWalkInFocusRoom(input: {
  message: string;
  roomNames: string[];
  selectedRoomName?: string | null;
}): string | null {
  return detectFocusRoomName(input.message, input.roomNames) ?? (input.selectedRoomName?.trim() || null);
}

/** Jawaban timeout: pakai hasil tool live, jangan daftar kamar generik. */
export function rewriteAvailabilityDraftForWalkIn(
  guestMessage: string,
  toolName: string,
  output: string,
  fallbackDraft: string | null,
  focusRoomName?: string | null,
): string | null {
  if (!isWalkInArrivalQuestion(guestMessage)) return fallbackDraft;
  if (toolName !== "check_room_availability") return fallbackDraft;
  const snapshot = walkInSnapshotFromAvailabilityJson(output);
  return buildWalkInArrivalReply({ snapshot, focusRoomName });
}

export async function answerWalkInArrivalQuestion(input: {
  message: string;
  today: string;
  rooms: Array<{ id?: string; name?: string | null }>;
  context?: { checkIn?: string | null; checkOut?: string | null; roomName?: string | null } | null;
  slots?: Record<string, unknown> | null;
  summary?: { check_in?: unknown; check_out?: unknown } | null;
  continuation?: string | null;
  runAvailability: (dates: WalkInStayDates) => Promise<string>;
}): Promise<{ reply: string; intent: string } | null> {
  if (!isWalkInArrivalQuestion(input.message)) return null;

  const dates = resolveWalkInStayDates(input);
  const roomNames = input.rooms.map((room) => String(room.name ?? "")).filter(Boolean);
  const focusRoomName = resolveWalkInFocusRoom({
    message: input.message,
    roomNames,
    selectedRoomName: input.context?.roomName,
  });

  if (!dates) {
    return {
      reply: buildWalkInArrivalReply({
        snapshot: { status: "need_dates" },
        continuation: input.continuation,
      }),
      intent: "walk_in_need_dates",
    };
  }

  let raw: string;
  try {
    raw = await input.runAvailability(dates);
  } catch {
    return {
      reply: buildWalkInArrivalReply({
        snapshot: { status: "unknown" },
        focusRoomName,
        continuation: input.continuation,
      }),
      intent: "walk_in_unknown",
    };
  }

  const snapshot = walkInSnapshotFromAvailabilityJson(raw, dates);
  return {
    reply: buildWalkInArrivalReply({
      snapshot,
      focusRoomName,
      continuation: input.continuation,
    }),
    intent:
      snapshot.status === "available"
        ? "walk_in_available"
        : snapshot.status === "full"
          ? "walk_in_full"
          : snapshot.status === "need_dates"
            ? "walk_in_need_dates"
            : "walk_in_unknown",
  };
}
