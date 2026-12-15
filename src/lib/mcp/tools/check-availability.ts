import { defineTool } from "@lovable.dev/mcp-js";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { fmtDateID } from "@/lib/date";
import {
  getDailyRatesForRange,
  resolveRoomNightlyRates,
} from "@/services/pricing/daily-rate.service";
import { buildRoomCombinationRecommendations } from "@/tools/availability.tool";
import { partyExceedsLargestRoom } from "@/services/wa-autoreply/large-group-availability";

/**
 * Klien minimal yang dipakai tool. Client anon (publishable key) boleh
 * membaca `room_types` yang published, membaca `room_daily_rates`
 * (policy public read), dan memanggil RPC `room_type_availability_detail`
 * (SECURITY DEFINER). Jangan baca `bookings` / `booking_rooms` langsung:
 * RLS anon mengosongkan hasil, dan error yang diabaikan membuat semua
 * tipe terlihat tersedia.
 */
export type RoomTypePublicRow = {
  id: string;
  name: string;
  slug: string;
  base_rate: number;
  max_occupancy: number | null;
  extrabed_capacity?: number | null;
  extrabed_rate?: number | null;
};

export type RoomTypeAvailabilityDetailRow = {
  room_type_id: string;
  total: number;
  taken: number;
  available: number;
};

type QueryError = { message: string };

export type AvailabilityReader = {
  from(table: "room_types"): {
    select(columns: string): {
      eq(
        column: "is_published",
        value: boolean,
      ): PromiseLike<{ data: RoomTypePublicRow[] | null; error: QueryError | null }>;
    };
  };
  rpc(
    fn: "room_type_availability_detail",
    args: { p_check_in: string; p_check_out: string },
  ): PromiseLike<{
    data: RoomTypeAvailabilityDetailRow[] | null;
    error: QueryError | null;
  }>;
};

export type CheckAvailabilityInput = {
  check_in: string;
  check_out: string;
  guests?: number;
};

export type CheckAvailabilityRoom = {
  id: string;
  name: string;
  slug: string;
  base_rate: number;
  max_occupancy: number | null;
  units_available: number;
  available: boolean;
  /** True when any night in [check_in, check_out) has room_daily_rates.stop_sell. */
  stop_sell?: boolean;
  /** Nights blocked by stop_sell. Present only when `stop_sell` is true. */
  stop_sell_dates?: string[];
  /** Human-readable block reason. Present only when `stop_sell` is true. */
  reason?: string;
  /** Kapasitas standar. Hanya pada mode rombongan (tamu > kamar terbesar). */
  standard_occupancy?: number;
  extra_bed_capacity?: number;
  extra_bed_rate?: number;
  /** Kalender harga bila ada, selain itu `base_rate`. Hanya mode rombongan. */
  nightly_rate?: number;
  price_source?: "daily_rate" | "base_rate";
};

export type SuggestedRoomCombination = {
  rooms: Array<{
    id: string;
    name: string;
    quantity: number;
    standard_capacity: number;
    offered_capacity: number;
    extra_beds: number;
    nightly_rate: number;
    extra_bed_rate: number;
    subtotal_per_night: number;
  }>;
  total_rooms: number;
  offered_capacity: number;
  total_per_night: number;
};

export type CheckAvailabilityResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
  structuredContent?: {
    check_in: string;
    check_out: string;
    guests?: number;
    rooms: CheckAvailabilityRoom[];
    /** Hadir hanya bila `guests` lebih besar dari kapasitas satu kamar. */
    party_mode?: "multi_room";
    can_cover_party?: boolean;
    max_units?: number;
    max_capacity?: number;
    suggested_combination?: SuggestedRoomCombination;
    guest_note?: string;
  };
};

function fail(message: string): CheckAvailabilityResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

type DailyRateClient = Parameters<typeof getDailyRatesForRange>[0];

function stopSellReason(dates: string[]): string {
  const listed = dates.map((date) => fmtDateID(date)).join(", ");
  return `Kamar ini tidak dijual (stop_sell, bukan karena terbooking) untuk tanggal ${listed}.`;
}

/**
 * Hitung ketersediaan tipe kamar published.
 * `units_available` hanya dari RPC, lalu dipotong oleh `room_daily_rates.stop_sell`
 * lewat helper yang sama dengan bot WhatsApp (`getDailyRatesForRange` +
 * `resolveRoomNightlyRates`). Satu malam stop_sell di [check_in, check_out)
 * membuat tipe itu `units_available = 0` / `available: false`, dengan
 * `stop_sell`, `stop_sell_dates`, dan `reason` supaya pemanggil tahu ini
 * blokir kalender, bukan kamar terbooking.
 * Tipe yang tidak ada di hasil RPC dianggap 0 (jangan fallback ke `total_units`).
 * Error RPC atau gagal baca tarif harian mengembalikan kegagalan — tidak pernah
 * diasumsikan semua kamar tersedia.
 * Tipe yang lolos filter tamu tetap dikembalikan, termasuk yang penuh,
 * dengan `available: false`. Bila `guests` lebih besar dari kapasitas satu
 * kamar (standar + extra bed), filter itu tidak dipakai: semua tipe
 * dikembalikan plus kombinasi kamar untuk seluruh rombongan.
 */
export async function handleCheckAvailability(
  input: CheckAvailabilityInput,
  supabase: AvailabilityReader,
): Promise<CheckAvailabilityResult> {
  const { check_in, check_out, guests } = input;
  if (new Date(check_out) <= new Date(check_in)) {
    return fail("check_out must be after check_in");
  }

  let rooms: RoomTypePublicRow[] | null;
  let roomsError: QueryError | null;
  let rows: RoomTypeAvailabilityDetailRow[] | null;
  let availError: QueryError | null;
  try {
    const [typesResult, availResult] = await Promise.all([
      supabase
        .from("room_types")
        .select("id, name, slug, base_rate, max_occupancy, extrabed_capacity, extrabed_rate")
        .eq("is_published", true),
      supabase.rpc("room_type_availability_detail", {
        p_check_in: check_in,
        p_check_out: check_out,
      }),
    ]);
    rooms = typesResult.data;
    roomsError = typesResult.error;
    rows = availResult.data;
    availError = availResult.error;
  } catch (e) {
    const message = e instanceof Error ? e.message : "availability check failed";
    return fail(message);
  }

  if (roomsError) return fail(roomsError.message);
  // Jangan lanjut dengan stok kosong palsu bila agregat ketersediaan gagal.
  if (availError) return fail(availError.message);
  if (!Array.isArray(rows)) {
    return fail("room_type_availability_detail returned an invalid payload");
  }

  const availableByType = new Map<string, number>();
  for (const row of rows) {
    const units = Number(row.available);
    if (!row.room_type_id || row.available == null || !Number.isFinite(units)) {
      return fail("room_type_availability_detail returned an invalid payload");
    }
    availableByType.set(row.room_type_id, units);
  }

  const published = rooms ?? [];
  let overridesByRoom: Awaited<ReturnType<typeof getDailyRatesForRange>>;
  try {
    // strict: query gagal harus isError, bukan "tidak ada stop_sell".
    overridesByRoom = await getDailyRatesForRange(
      supabase as unknown as DailyRateClient,
      published.map((room) => room.id),
      check_in,
      check_out,
      { strict: true },
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "room_daily_rates query failed";
    return fail(message);
  }

  const enriched = published.map((r) => {
    const inventory = Math.max(0, availableByType.get(r.id) ?? 0);
    const resolved = resolveRoomNightlyRates(
      {
        id: r.id,
        name: r.name,
        base_rate: r.base_rate,
        capacity: r.max_occupancy,
        bed_type: null,
        description: null,
        extrabed_rate: r.extrabed_rate ?? null,
      },
      check_in,
      check_out,
      overridesByRoom.get(r.id),
    );
    const blocked = resolved.has_stop_sell;
    const unitsAvailable = blocked ? 0 : inventory;
    const standard = Math.max(0, Math.floor(Number(r.max_occupancy ?? 0) || 0));
    const extraCap = Math.max(0, Math.floor(Number(r.extrabed_capacity ?? 0) || 0));
    const extraRate = resolved.nightly.length > 0
      ? Math.round(resolved.nightly.reduce((sum, night) => sum + night.extrabed_rate, 0) / resolved.nightly.length)
      : Math.max(0, Number(r.extrabed_rate ?? 0) || 0);
    const nightlyRate = resolved.nights > 0
      ? Math.round(resolved.total / resolved.nights)
      : Math.max(0, Number(r.base_rate ?? 0) || 0);
    const priceSource: "daily_rate" | "base_rate" =
      resolved.nights > 0 && !resolved.all_base ? "daily_rate" : "base_rate";
    const room: CheckAvailabilityRoom = {
      id: r.id,
      name: r.name,
      slug: r.slug,
      base_rate: r.base_rate,
      max_occupancy: r.max_occupancy,
      units_available: unitsAvailable,
      available: unitsAvailable > 0,
      ...(blocked
        ? {
            stop_sell: true,
            stop_sell_dates: resolved.stop_sell_dates,
            reason: stopSellReason(resolved.stop_sell_dates),
          }
        : {}),
    };
    return { room, standard, extraCap, extraRate, nightlyRate, priceSource };
  });

  // Tamu yang masih muat di satu tipe tetap difilter per kapasitas kamar
  // (perilaku lama). Rombongan di atas kamar terbesar adalah total orang,
  // bukan syarat kapasitas tiap unit — kalau difilter, hasilnya [] dan
  // pemanggil mengira properti kosong (insiden 6 Des 2026, 21 tamu).
  const largeParty = typeof guests === "number" && partyExceedsLargestRoom(
    guests,
    enriched.map((row) => ({ capacity: row.standard, extrabed_capacity: row.extraCap })),
  );

  if (!largeParty) {
    const filtered = enriched
      .filter((row) => !guests || (row.room.max_occupancy ?? 0) >= guests)
      .map((row) => row.room);
    return {
      content: [{ type: "text", text: JSON.stringify(filtered, null, 2) }],
      structuredContent: { check_in, check_out, guests, rooms: filtered },
    };
  }

  const listedRooms: CheckAvailabilityRoom[] = enriched.map((row) => ({
    ...row.room,
    standard_occupancy: row.standard,
    extra_bed_capacity: row.extraCap,
    extra_bed_rate: row.extraRate,
    nightly_rate: row.nightlyRate,
    price_source: row.priceSource,
  }));
  const sellable = listedRooms.filter((room) => room.available && room.units_available > 0);
  const maxUnits = sellable.reduce((sum, room) => sum + room.units_available, 0);
  const maxCapacity = sellable.reduce(
    (sum, room) => sum + room.units_available * ((room.standard_occupancy ?? 0) + (room.extra_bed_capacity ?? 0)),
    0,
  );
  const combinations = buildRoomCombinationRecommendations(
    sellable.map((room) => ({
      room_type_id: room.id,
      nama: room.name,
      jumlah_kamar_tersedia: room.units_available,
      kapasitas_tamu: Math.max(1, room.standard_occupancy ?? room.max_occupancy ?? 1),
      kapasitas_extra_bed: room.extra_bed_capacity ?? 0,
      tarif_extra_bed_per_malam: room.extra_bed_rate ?? 0,
      harga_per_malam: room.nightly_rate ?? room.base_rate,
    })),
    guests,
  );
  const best = combinations[0];
  const suggested = best
    ? {
        rooms: best.kamar.map((pick) => ({
          id: pick.room_type_id,
          name: pick.nama,
          quantity: pick.jumlah_kamar,
          standard_capacity: pick.kapasitas_standar,
          offered_capacity: pick.kapasitas_ditawarkan,
          extra_beds: pick.extra_bed,
          nightly_rate: pick.jumlah_kamar > 0
            ? Math.round(pick.harga_kamar_per_malam / pick.jumlah_kamar)
            : 0,
          extra_bed_rate: pick.tarif_extra_bed_per_malam,
          subtotal_per_night: pick.subtotal_per_malam,
        })),
        total_rooms: best.total_kamar,
        offered_capacity: best.total_kapasitas_ditawarkan,
        total_per_night: best.total_per_malam,
      }
    : undefined;
  const guestNote = suggested
    ? `Untuk ${guests} tamu perlu ${suggested.total_rooms} kamar (kapasitas ${suggested.offered_capacity}). Total ${suggested.total_per_night}/malam dari kalender harga atau harga dasar. Pemesanan belum dibuat otomatis.`
    : `Inventori tidak cukup untuk ${guests} tamu. Maksimal ${maxUnits} unit dengan kapasitas ${maxCapacity} orang.`;
  const payload = {
    rooms: listedRooms,
    party_mode: "multi_room" as const,
    guests,
    can_cover_party: !!suggested,
    max_units: maxUnits,
    max_capacity: maxCapacity,
    suggested_combination: suggested,
    guest_note: guestNote,
  };

  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: {
      check_in,
      check_out,
      guests,
      rooms: listedRooms,
      party_mode: "multi_room",
      can_cover_party: !!suggested,
      max_units: maxUnits,
      max_capacity: maxCapacity,
      suggested_combination: suggested,
      guest_note: guestNote,
    },
  };
}

export default defineTool({
  name: "check_availability",
  title: "Check room availability",
  description:
    "Check published room types at Pomah Guesthouse for a check-in / check-out range (YYYY-MM-DD). Each room includes units_available and available (false when none are left, including sold-out types). If guests fit in one room, only types with max_occupancy >= guests are returned. If guests exceed the largest room (standard + extra bed), guests is the whole party: every type is returned with counts and capacities, plus a suggested multi-room combination priced from the rate calendar when a row exists, otherwise room_types.base_rate. If the inventory cannot cover the party, rooms stay listed and guest_note states the unit count and max capacity. If any night in the stay has room_daily_rates.stop_sell, that type is not available (units_available 0) and includes stop_sell, stop_sell_dates, and reason — a calendar block, not a booking. A failed inventory or daily-rate lookup is an error and must not be treated as free rooms.",
  inputSchema: {
    check_in: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .describe("Check-in date, format YYYY-MM-DD."),
    check_out: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .describe("Check-out date, format YYYY-MM-DD."),
    guests: z.number().int().positive().optional().describe("Number of guests (optional)."),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ check_in, check_out, guests }) => {
    const supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      {
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
    return handleCheckAvailability(
      { check_in, check_out, guests },
      supabase as unknown as AvailabilityReader,
    );
  },
});
