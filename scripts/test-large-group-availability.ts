/**
 * Insiden 6 Des 2026: 21 tamu, lalu "tgl 25-26 Desember".
 *
 * `check_availability` dengan guests=21 tidak boleh mengembalikan rooms [].
 * Jumlah itu total rombongan. Kombinasi kamar harus non-kosong bila stok
 * muat, harga dari kalender atau harga dasar, dan rombongan kecil yang
 * muat di satu kamar tetap difilter seperti semula.
 *
 * `bun run test:large-group-availability`
 */
import assert from "node:assert/strict";
import { parseGuestCountFollowup } from "../src/services/wa-autoreply/message-parsers";
import { formatAvailabilityForGuestCount } from "../src/services/wa-autoreply/availability-formatters";
import {
  largeGroupBlocksAutoBooking,
  resolveLargeGroupStay,
  withLargeGroupHandoff,
} from "../src/services/wa-autoreply/large-group-availability";
import { replyDefersToStaff } from "../src/services/wa-autoreply/admin-handoff";
import {
  handleCheckAvailability,
  type AvailabilityReader,
  type RoomTypeAvailabilityDetailRow,
  type RoomTypePublicRow,
} from "../src/lib/mcp/tools/check-availability";
import { buildRoomCombinationRecommendations } from "../src/tools/availability.tool";
import { resumePendingSelection } from "../src/ai/state-machine/room-selection";
import {
  recoverReplyAfterLlmFailure,
  shouldAbandonLlmRound,
} from "../src/ai/multi-agent-orchestrator";

const SINGLE: RoomTypePublicRow = {
  id: "rt-single",
  name: "Single",
  slug: "single",
  base_rate: 150_000,
  max_occupancy: 1,
  extrabed_capacity: 1,
  extrabed_rate: 80_000,
};
const DELUXE: RoomTypePublicRow = {
  id: "rt-deluxe",
  name: "Deluxe",
  slug: "deluxe",
  base_rate: 230_000,
  max_occupancy: 2,
  extrabed_capacity: 1,
  extrabed_rate: 80_000,
};
const GRAND: RoomTypePublicRow = {
  id: "rt-grand",
  name: "Grand Deluxe",
  slug: "grand-deluxe",
  base_rate: 300_000,
  max_occupancy: 2,
  extrabed_capacity: 1,
  extrabed_rate: 80_000,
};
const SUITE: RoomTypePublicRow = {
  id: "rt-suite",
  name: "Family Suite 100",
  slug: "family-suite-100",
  base_rate: 500_000,
  max_occupancy: 4,
  extrabed_capacity: 2,
  extrabed_rate: 100_000,
};
const FAMILY: RoomTypePublicRow = {
  id: "rt-family",
  name: "Family Room 222",
  slug: "family-room-222",
  base_rate: 500_000,
  max_occupancy: 4,
  extrabed_capacity: 2,
  extrabed_rate: 100_000,
};

/** 1+3+2+1+1 = 8 unit. Kapasitas standar+extra bed = 2+9+6+6+6 = 29. */
const POMAH = [SINGLE, DELUXE, GRAND, SUITE, FAMILY];
const STOCK: Record<string, number> = {
  [SINGLE.id]: 1,
  [DELUXE.id]: 3,
  [GRAND.id]: 2,
  [SUITE.id]: 1,
  [FAMILY.id]: 1,
};
const CALENDAR_DELUXE = 275_000;
const CALENDAR_DELUXE_EXTRA = 90_000;
const KNOWN_ROOM_RATES = new Set([CALENDAR_DELUXE, 150_000, 300_000, 500_000]);
const KNOWN_EXTRA_RATES = new Set([CALENDAR_DELUXE_EXTRA, 80_000, 100_000]);

type DailyRateFixture = {
  room_type_id: string;
  date: string;
  rate: number;
  extrabed_rate: number | null;
  min_stay: number;
  stop_sell: boolean;
  note: string | null;
};

function row(room_type_id: string, available: number): RoomTypeAvailabilityDetailRow {
  return { room_type_id, total: available, taken: 0, available };
}

function mockClient(opts: {
  rooms: RoomTypePublicRow[];
  availability: RoomTypeAvailabilityDetailRow[];
  dailyRates?: DailyRateFixture[];
}): AvailabilityReader {
  const client = {
    from(table: string) {
      if (table === "room_types") {
        return {
          select() {
            return {
              eq: async () => ({ data: opts.rooms, error: null }),
            };
          },
        };
      }
      if (table === "room_daily_rates") {
        const filters: { ids: string[]; gte?: string; lt?: string } = { ids: [] };
        const run = () => {
          const rows = (opts.dailyRates ?? []).filter((rate) => {
            if (filters.ids.length > 0 && !filters.ids.includes(rate.room_type_id)) return false;
            if (filters.gte && rate.date < filters.gte) return false;
            if (filters.lt && rate.date >= filters.lt) return false;
            return true;
          });
          return { data: rows, error: null };
        };
        const builder = {
          select() {
            return builder;
          },
          in(_column: string, ids: string[]) {
            filters.ids = [...ids];
            return builder;
          },
          gte(_column: string, value: string) {
            filters.gte = value;
            return builder;
          },
          lt(_column: string, value: string) {
            filters.lt = value;
            return Promise.resolve().then(run);
          },
        };
        return builder;
      }
      throw new Error(`unexpected table ${table}`);
    },
    rpc: async () => ({ data: opts.availability, error: null }),
  };
  return client as AvailabilityReader;
}

const fullStock = POMAH.map((room) => row(room.id, STOCK[room.id] ?? 0));
const deluxeCalendar: DailyRateFixture = {
  room_type_id: DELUXE.id,
  date: "2026-12-25",
  rate: CALENDAR_DELUXE,
  extrabed_rate: CALENDAR_DELUXE_EXTRA,
  min_stay: 1,
  stop_sell: false,
  note: null,
};
const client = mockClient({
  rooms: POMAH,
  availability: fullStock,
  dailyRates: [deluxeCalendar],
});
const capacityRooms = POMAH.map((room) => ({
  name: room.name,
  capacity: room.max_occupancy,
  extrabed_capacity: room.extrabed_capacity,
}));

// "12 kamar" bukan jumlah tamu.
{
  const parsed = parseGuestCountFollowup("Kami 21 orang, kira-kira butuh 12 kamar");
  assert.ok(parsed);
  assert.equal(parsed.total, 21);
  assert.equal(parsed.adults, 21);
  assert.equal(parsed.children, 0);
}

// Percakapan insiden: tanggal menyusul, jumlah tamu dari pesan sebelumnya.
{
  const plan = resolveLargeGroupStay({
    message: "tgl 25-26 Desember kak",
    today: "2026-12-06",
    messages: [
      { direction: "in", body: "Kami 21 orang, kira-kira butuh 12 kamar" },
      { direction: "out", body: "Pomah punya 8 unit, kapasitas maksimal 29 orang. Tanggal berapa, Kak?" },
      { direction: "in", body: "tgl 25-26 Desember kak" },
    ],
    rooms: capacityRooms,
  });
  assert.ok(plan);
  assert.equal(plan.checkIn, "2026-12-25");
  assert.equal(plan.checkOut, "2026-12-26");
  assert.equal(plan.guests.total, 21);
  assert.equal(plan.checkoutAssumed, false);
}

// Dua tamu yang muat di Deluxe bukan rombongan besar.
{
  const plan = resolveLargeGroupStay({
    message: "2 orang tgl 25-26 Desember",
    today: "2026-12-06",
    rooms: capacityRooms,
  });
  assert.equal(plan, null);
}

// 7 tamu yang memesan eksplisit tetap masuk alur booking (≤8), bukan fast-path ini.
{
  const plan = resolveLargeGroupStay({
    message: "saya pesan family room 222 dan deluxe tanggal 25-26 Desember",
    today: "2026-12-06",
    rooms: capacityRooms,
  });
  assert.equal(plan, null);
}

// 21 tamu, 25–26 Des, semua tipe tersedia.
{
  const res = await handleCheckAvailability(
    { check_in: "2026-12-25", check_out: "2026-12-26", guests: 21 },
    client,
  );
  assert.equal(res.isError, undefined);
  const body = res.structuredContent;
  assert.ok(body);
  assert.equal(body.party_mode, "multi_room");
  assert.equal(body.can_cover_party, true);
  assert.equal(body.max_units, 8);
  assert.equal(body.max_capacity, 29);
  assert.equal(body.rooms.length, 5, "semua tipe tetap muncul, tidak difilter habis");
  assert.ok(body.rooms.every((room) => room.available && room.units_available > 0));

  const deluxe = body.rooms.find((room) => room.id === DELUXE.id);
  const single = body.rooms.find((room) => room.id === SINGLE.id);
  assert.ok(deluxe && single);
  assert.equal(deluxe.base_rate, 230_000);
  assert.equal(deluxe.nightly_rate, CALENDAR_DELUXE);
  assert.equal(deluxe.price_source, "daily_rate");
  assert.equal(deluxe.extra_bed_rate, CALENDAR_DELUXE_EXTRA);
  assert.equal(single.nightly_rate, single.base_rate);
  assert.equal(single.price_source, "base_rate");

  const combo = body.suggested_combination;
  assert.ok(combo, "kombinasi 21 tamu tidak boleh kosong");
  assert.ok(combo.total_rooms >= 2 && combo.total_rooms <= 8);
  assert.ok(combo.offered_capacity >= 21);
  let summed = 0;
  for (const pick of combo.rooms) {
    assert.ok(KNOWN_ROOM_RATES.has(pick.nightly_rate), `harga di luar kalender/dasar: ${pick.nightly_rate}`);
    assert.ok(KNOWN_EXTRA_RATES.has(pick.extra_bed_rate));
    const expected = pick.quantity * pick.nightly_rate + pick.extra_beds * pick.extra_bed_rate;
    assert.equal(pick.subtotal_per_night, expected);
    summed += expected;
    if (pick.id === DELUXE.id) {
      assert.equal(pick.nightly_rate, CALENDAR_DELUXE);
    }
  }
  assert.equal(combo.total_per_night, summed);
  assert.equal(combo.total_per_night > 0, true);

  const direct = buildRoomCombinationRecommendations(
    body.rooms.filter((room) => room.units_available > 0).map((room) => ({
      room_type_id: room.id,
      nama: room.name,
      jumlah_kamar_tersedia: room.units_available,
      kapasitas_tamu: room.standard_occupancy ?? 1,
      kapasitas_extra_bed: room.extra_bed_capacity ?? 0,
      tarif_extra_bed_per_malam: room.extra_bed_rate ?? 0,
      harga_per_malam: room.nightly_rate ?? room.base_rate,
    })),
    21,
  );
  assert.ok(direct.length > 0);

  const guestReply = formatAvailabilityForGuestCount(
    JSON.stringify({
      periode: "25 Desember 2026 – 26 Desember 2026",
      availability_status: "available",
      rekomendasi_kombinasi_kamar: direct,
      kamar: body.rooms.map((room) => ({
        nama: room.name,
        kamar_tersedia: room.units_available,
        tidak_tersedia: false,
        cocok_untuk_jumlah_tamu: false,
        harga_per_malam: room.nightly_rate,
        kapasitas_tamu: room.standard_occupancy,
        kapasitas_maksimal_dengan_extra_bed: (room.standard_occupancy ?? 0) + (room.extra_bed_capacity ?? 0),
      })),
    }),
    { adults: 21, children: 0, total: 21 },
  );
  assert.ok(guestReply);
  assert.match(guestReply.reply, /21 tamu/);
  assert.match(guestReply.reply, /Rekomendasi hemat|Saran saya/);
  assert.match(guestReply.reply, /Total Rp/);
  assert.match(guestReply.reply, /belum saya buat otomatis/);
  assert.match(guestReply.reply, /teruskan ke staf/);
  assert.equal(replyDefersToStaff(guestReply.reply), true);
  assert.doesNotMatch(guestReply.reply, /Mau saya bantu proses/);
  console.log("\nEXAMPLE_REPLY_21\n" + guestReply.reply + "\n");
}

// 30 tamu tidak muat: sebut 8 unit dan kapasitas 29, jangan kosongkan daftar.
{
  const res = await handleCheckAvailability(
    { check_in: "2026-12-25", check_out: "2026-12-26", guests: 30 },
    client,
  );
  const body = res.structuredContent;
  assert.ok(body);
  assert.equal(body.rooms.length, 5);
  assert.equal(body.can_cover_party, false);
  assert.equal(body.suggested_combination, undefined);
  assert.equal(body.max_units, 8);
  assert.equal(body.max_capacity, 29);
  assert.match(body.guest_note ?? "", /8 unit/);
  assert.match(body.guest_note ?? "", /29/);
}

// Rombongan kecil: filter per kapasitas kamar, tanpa kombinasi, harga dasar tetap.
{
  const res = await handleCheckAvailability(
    { check_in: "2026-12-25", check_out: "2026-12-26", guests: 2 },
    client,
  );
  assert.equal(res.isError, undefined);
  assert.equal(res.structuredContent?.party_mode, undefined);
  assert.equal(res.structuredContent?.suggested_combination, undefined);
  const slugs = (res.structuredContent?.rooms ?? []).map((room) => room.slug);
  assert.deepEqual(slugs, ["deluxe", "grand-deluxe", "family-suite-100", "family-room-222"]);
  const deluxe = res.structuredContent?.rooms.find((room) => room.id === DELUXE.id);
  assert.equal(deluxe?.base_rate, 230_000);
  assert.equal(deluxe?.nightly_rate, undefined);
  assert.equal(deluxe?.price_source, undefined);
  const parsed = JSON.parse(res.content[0].text) as unknown;
  assert.ok(Array.isArray(parsed));
}

// guests=4 yang sama dengan tes MCP lama: hanya Family, termasuk yang penuh.
{
  const legacy = mockClient({
    rooms: [
      { id: "rt-grand", name: "Grand Deluxe", slug: "grand-deluxe", base_rate: 550_000, max_occupancy: 3 },
      { id: "rt-deluxe", name: "Deluxe", slug: "deluxe", base_rate: 350_000, max_occupancy: 2 },
      { id: "rt-family", name: "Family", slug: "family", base_rate: 650_000, max_occupancy: 4 },
    ],
    availability: [
      row("rt-grand", 1),
      row("rt-deluxe", 4),
      { room_type_id: "rt-family", total: 2, taken: 2, available: 0 },
    ],
  });
  const res = await handleCheckAvailability(
    { check_in: "2026-10-16", check_out: "2026-10-17", guests: 4 },
    legacy,
  );
  assert.deepEqual(
    res.structuredContent?.rooms.map((room) => room.slug),
    ["family"],
  );
  assert.equal(res.structuredContent?.rooms[0].available, false);
  assert.equal(res.structuredContent?.party_mode, undefined);
}

// Balasan 2 tamu yang muat di satu kamar tidak berubah jadi handoff.
{
  const small = formatAvailabilityForGuestCount(
    JSON.stringify({
      periode: "25 Desember 2026 – 26 Desember 2026",
      kamar: [
        {
          nama: "Deluxe",
          kamar_tersedia: 3,
          tidak_tersedia: false,
          cocok_untuk_jumlah_tamu: true,
          harga_per_malam: 230_000,
          kapasitas_tamu: 2,
          kapasitas_maksimal_dengan_extra_bed: 3,
        },
      ],
    }),
    { adults: 2, children: 0, total: 2 },
  );
  assert.ok(small);
  assert.equal(small.intent, "deterministic_availability_guest_count");
  assert.match(small.reply, /Deluxe/);
  assert.doesNotMatch(small.reply, /teruskan ke staf/);
  assert.equal(withLargeGroupHandoff("Mau saya bantu proses opsi ini, Kak?", 6).includes("teruskan ke staf"), false);
}

assert.equal(largeGroupBlocksAutoBooking({ adults: 21 }, {}), true);
assert.equal(largeGroupBlocksAutoBooking({ adults: 2 }, { partialAdults: 21 }), false);
assert.equal(largeGroupBlocksAutoBooking({}, { partialAdults: 21 }), true);
assert.equal(largeGroupBlocksAutoBooking({ adults: 2 }, {}), false);

{
  const base = {
    pending: {
      rooms: [{ roomName: "Deluxe", quantity: 2 }],
      checkIn: "2026-12-25",
      checkOut: "2026-12-26",
    },
    message: "iya",
    today: "2026-12-06",
  };
  assert.equal(
    resumePendingSelection({
      ...base,
      slots: { checkIn: "2026-12-25", checkOut: "2026-12-26", partialAdults: 21 },
    }),
    null,
  );
  const small = resumePendingSelection({
    ...base,
    slots: { checkIn: "2026-12-25", checkOut: "2026-12-26", partialAdults: 4 },
  });
  assert.equal(small?.kind, "start");
}

assert.deepEqual(recoverReplyAfterLlmFailure("  Penawaran kamar.  "), { reply: "Penawaran kamar." });
assert.deepEqual(recoverReplyAfterLlmFailure(null), { reply: null, error: "LLM gateway error" });
assert.deepEqual(recoverReplyAfterLlmFailure("   "), { reply: null, error: "LLM gateway error" });
assert.equal(shouldAbandonLlmRound(Date.now() - 1_000), true);
assert.equal(shouldAbandonLlmRound(Date.now() + 60_000), false);
assert.equal(shouldAbandonLlmRound(undefined), false);

console.log("✓ large-group availability (21 tamu, 25-26 Des) passed");
