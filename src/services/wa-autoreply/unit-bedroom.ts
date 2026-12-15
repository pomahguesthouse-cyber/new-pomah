/**
 * Jawaban struktur unit vs kamar tidur, plus kombinasi bila rombongan
 * tidak muat di kapasitas standar satu kamar.
 *
 * Insiden 12 Des 2026 (thread Kak Berlian): "1 unit itu 1 kamqr brarti ya?
 * Untuk total 8 orang kak" lolos dari detektor kamar (typo) dan dari
 * fast-path ketersediaan (kata "total"), lalu draf tool mengirim daftar
 * semua tipe. Tanggal menginap sudah tersimpan di booking state.
 *
 * Harga hanya dikutip dari payload ketersediaan (kalender / harga dasar
 * yang sudah dihitung tool). Modul ini tidak mengarang spesifikasi.
 */

import { formatAvailabilityForGuestCount } from "@/services/wa-autoreply/availability-formatters";
import {
  largestStandardOccupancy,
  partyExceedsBookingFlow,
  partyNeedsRoomCombination,
  type CapacityRoom,
} from "@/services/wa-autoreply/large-group-availability";
import {
  availabilityCheckoutWasAssumed,
  isExplicitBookingOrder,
  isUnitBedroomClarification,
  mentionsExplicitDateSignal,
  parseAvailabilityDateRange,
  parseGuestCountFollowup,
  type ParsedGuestCount,
} from "@/services/wa-autoreply/message-parsers";

export type UnitBedroomRoom = {
  name?: unknown;
  bedrooms?: unknown;
  bathrooms?: unknown;
  capacity?: unknown;
  max_occupancy?: unknown;
  extrabed_capacity?: unknown;
  description?: unknown;
  amenities?: unknown;
};

export type StayDates = {
  checkIn: string;
  checkOut: string;
  checkoutAssumed: boolean;
};

export type UnitBedroomReply = {
  reply: string;
  intent: string;
  guests?: ParsedGuestCount;
  dates?: StayDates;
};

export type UnitBedroomFetchPlan = {
  kind: "fetch";
  preface: string;
  guests: ParsedGuestCount;
  dates: StayDates;
  intent: string;
};

export type UnitBedroomReadyPlan = {
  kind: "reply";
  reply: string;
  intent: string;
  guests?: ParsedGuestCount;
};

export type UnitBedroomPlan = UnitBedroomFetchPlan | UnitBedroomReadyPlan;

function wholeNumber(value: unknown, min: number, max: number): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function roomBlob(room: UnitBedroomRoom): string {
  const amenities = Array.isArray(room.amenities) ? room.amenities.map((item) => String(item ?? "")) : [];
  return [room.description, ...amenities]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    .join(" ");
}

function countInBlob(blob: string, kind: "tidur" | "mandi"): number | null {
  const match = blob.match(new RegExp(`(\\d+)\\s*\\.?\\s*(?:kamar\\s*${kind}|k\\.?\\s*${kind})`, "i"));
  if (!match) return null;
  return wholeNumber(match[1], 1, 10);
}

/** Jumlah kamar tidur dari kolom `bedrooms`, atau dari teks fasilitas bila kolom kosong. */
export function bedroomCount(room: UnitBedroomRoom): number | null {
  return wholeNumber(room.bedrooms, 1, 20) ?? countInBlob(roomBlob(room), "tidur");
}

function occupancy(room: UnitBedroomRoom): number | null {
  return wholeNumber(room.max_occupancy, 1, 40) ?? wholeNumber(room.capacity, 1, 40);
}

function asCapacityRoom(room: UnitBedroomRoom): CapacityRoom {
  return {
    name: String(room.name ?? ""),
    capacity: occupancy(room),
    extrabed_capacity: wholeNumber(room.extrabed_capacity, 0, 20) ?? 0,
  };
}

type BedroomRow = { name: string; bedrooms: number; occupancy: number | null };

function bedroomRows(rooms: UnitBedroomRoom[]): BedroomRow[] {
  const rows: BedroomRow[] = [];
  for (const room of rooms) {
    const name = String(room.name ?? "").trim();
    const bedrooms = bedroomCount(room);
    if (!name || !bedrooms) continue;
    rows.push({ name, bedrooms, occupancy: occupancy(room) });
  }
  return rows;
}

export function formatUnitBedroomAnswer(rooms: UnitBedroomRoom[]): string | null {
  const rows = bedroomRows(rooms);
  if (!rows.length) return null;
  const lines = rows.map((row) => {
    const tidur = row.bedrooms === 1 ? "1 kamar tidur" : `${row.bedrooms} kamar tidur`;
    const cap = row.occupancy ? `, maksimal ${row.occupancy} tamu` : "";
    return `- ${row.name}: 1 unit berisi ${tidur}${cap}`;
  });
  const multi = rows.filter((row) => row.bedrooms > 1);
  const single = rows.filter((row) => row.bedrooms === 1);
  const parts = [
    "Iya Kak, 1 unit itu 1 kamar yang disewa. Jumlah kamar tidur di dalamnya mengikuti data kamar, tidak selalu 1.",
    "",
    ...lines,
  ];
  if (multi.length) {
    const multiText = multi.map((row) => `${row.name} (1 unit = ${row.bedrooms} kamar tidur)`).join(" dan ");
    let closing = `Jadi ${multiText}.`;
    if (single.length === 1) {
      closing += ` ${single[0]!.name}: 1 unit = 1 kamar tidur.`;
    } else if (single.length > 1) {
      const names = single.map((row) => row.name);
      const last = names.pop();
      closing += ` ${names.join(", ")}, dan ${last}: 1 unit = 1 kamar tidur.`;
    }
    parts.push("", closing);
  }
  return parts.join("\n");
}

function capacityPreface(guests: ParsedGuestCount, rooms: UnitBedroomRoom[]): string {
  const largest = largestStandardOccupancy(rooms.map(asCapacityRoom));
  if (largest <= 0) return `Untuk ${guests.total} orang, satu kamar saja belum tentu cukup.`;
  return `Untuk ${guests.total} orang, satu unit belum cukup. Kapasitas standar terbesar di data kamar adalah ${largest} tamu per unit.`;
}

function multiBedroomHint(rooms: UnitBedroomRoom[]): string {
  const multi = bedroomRows(rooms).filter((row) => row.bedrooms > 1);
  if (!multi.length) return "";
  return `Yang tercatat lebih dari 1 kamar tidur per unit: ${multi
    .map((row) => `${row.name} (${row.bedrooms} kamar tidur)`)
    .join(", ")}.`;
}

function resolveStayDates(params: {
  message: string;
  today: string;
  now?: Date | string;
  slots?: Record<string, unknown> | null;
  summary?: { check_in?: unknown; check_out?: unknown } | null;
}): StayDates | null {
  const explicit = parseAvailabilityDateRange(params.message, params.today, params.now);
  if (!explicit && mentionsExplicitDateSignal(params.message)) return null;
  const slotIn = typeof params.slots?.checkIn === "string" ? params.slots.checkIn : null;
  const slotOut = typeof params.slots?.checkOut === "string" ? params.slots.checkOut : null;
  const summaryIn = typeof params.summary?.check_in === "string" ? params.summary.check_in : null;
  const summaryOut = typeof params.summary?.check_out === "string" ? params.summary.check_out : null;
  const checkIn = explicit?.checkIn ?? slotIn ?? summaryIn;
  const checkOut = explicit?.checkOut ?? slotOut ?? summaryOut;
  if (!checkIn || !checkOut || checkOut <= checkIn || checkIn < params.today) return null;
  const checkoutAssumed = explicit
    ? availabilityCheckoutWasAssumed(params.message, params.today, params.now)
    : params.slots?.checkoutAssumed === true;
  return { checkIn, checkOut, checkoutAssumed };
}

export function planUnitBedroomParty(params: {
  message: string;
  rooms: UnitBedroomRoom[];
  today: string;
  now?: Date | string;
  slots?: Record<string, unknown> | null;
  summary?: { check_in?: unknown; check_out?: unknown } | null;
}): UnitBedroomPlan | null {
  const message = String(params.message ?? "").trim();
  if (!message) return null;
  const rooms = params.rooms ?? [];
  const unitAsk = isUnitBedroomClarification(message);
  const fromMessage = parseGuestCountFollowup(message);
  const capacityRooms = rooms.map(asCapacityRoom);
  const exceeds = !!fromMessage && partyNeedsRoomCombination(fromMessage.total, capacityRooms);
  if (!unitAsk && !exceeds) return null;
  if (
    exceeds &&
    fromMessage &&
    !partyExceedsBookingFlow(fromMessage.total) &&
    isExplicitBookingOrder(message, rooms)
  ) {
    return null;
  }

  const structure = unitAsk ? (formatUnitBedroomAnswer(rooms) ?? "") : "";
  if (unitAsk && !structure && !exceeds) return null;
  if (!exceeds || !fromMessage) {
    if (!structure) return null;
    return {
      kind: "reply",
      reply: structure,
      intent: "unit_bedroom_clarification",
      guests: fromMessage ?? undefined,
    };
  }

  const preface = (
    unitAsk
      ? [structure, capacityPreface(fromMessage, rooms)]
      : [capacityPreface(fromMessage, rooms), multiBedroomHint(rooms)]
  )
    .filter(Boolean)
    .join("\n\n");
  const dates = resolveStayDates(params);
  if (!dates) {
    return {
      kind: "reply",
      reply: [preface, "Boleh tahu tanggal check-in dan check-outnya, Kak? Nanti saya susun kombinasi kamar beserta harganya."].filter(Boolean).join("\n\n"),
      intent: "unit_bedroom_need_dates",
      guests: fromMessage,
    };
  }
  return {
    kind: "fetch",
    preface,
    guests: fromMessage,
    dates,
    intent: unitAsk ? "unit_bedroom_party" : "deterministic_multi_room_party",
  };
}

export function finishUnitBedroomParty(
  plan: UnitBedroomFetchPlan,
  availabilityRaw: string,
): UnitBedroomReply | null {
  const formatted = formatAvailabilityForGuestCount(availabilityRaw, plan.guests);
  const body = formatted?.reply?.trim() ?? "";
  if (!body && !plan.preface) return null;
  return {
    reply: [plan.preface, body].filter(Boolean).join("\n\n"),
    intent: plan.intent,
    guests: plan.guests,
    dates: plan.dates,
  };
}
