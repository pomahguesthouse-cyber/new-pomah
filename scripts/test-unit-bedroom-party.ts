/**
 * Insiden 12 Des 2026, Kak Berlian:
 * "1 unit itu 1 kamqr brarti ya? Untuk total 8 orang kak"
 * dengan tanggal 26–27 Desember sudah tersimpan.
 *
 * Balasan harus menjelaskan 1 unit vs kamar tidur dari data kamar,
 * lalu merekomendasikan kombinasi untuk 8 orang dengan harga dari
 * payload ketersediaan. Bukan daftar Single..Family yang ditutup
 * "Mau pilih kamar yang mana, Kak?".
 *
 * `bun run test:unit-bedroom-party`
 */
import assert from "node:assert/strict";
import { buildRoomCombinationRecommendations } from "../src/tools/availability.tool";
import { formatAvailabilityForGuestCount } from "../src/services/wa-autoreply/availability-formatters";
import { resolveLargeGroupStay } from "../src/services/wa-autoreply/large-group-availability";
import {
  isPriceCalculationRequest,
  isUnitBedroomClarification,
  looksLikeBookingInquiry,
  parseGuestCountFollowup,
  shouldUseDeterministicAvailability,
} from "../src/services/wa-autoreply/message-parsers";
import {
  finishUnitBedroomParty,
  formatUnitBedroomAnswer,
  planUnitBedroomParty,
  type UnitBedroomFetchPlan,
  type UnitBedroomRoom,
} from "../src/services/wa-autoreply/unit-bedroom";

const INCIDENT = "1 unit itu 1 kamqr brarti ya? Untuk total 8 orang kak";
const TODAY = "2026-12-12";
const SLOTS = { checkIn: "2026-12-26", checkOut: "2026-12-27" };
const PERIODE = "Sabtu–Minggu, 26–27 Desember 2026";

const ROOMS: UnitBedroomRoom[] = [
  { name: "Single", capacity: 1, max_occupancy: 1, extrabed_capacity: 1, bedrooms: 1, bathrooms: 1 },
  { name: "Deluxe", capacity: 2, max_occupancy: 2, extrabed_capacity: 1, bedrooms: 1, bathrooms: 1 },
  { name: "Grand Deluxe", capacity: 2, max_occupancy: 2, extrabed_capacity: 1, bedrooms: 1, bathrooms: 1 },
  { name: "Family Suite 100", capacity: 4, max_occupancy: 4, extrabed_capacity: 2, bedrooms: 2, bathrooms: 2 },
  { name: "Family Room 222", capacity: 4, max_occupancy: 4, extrabed_capacity: 2, bedrooms: 2, bathrooms: 2 },
];

const RATES: Record<string, number> = {
  Single: 195_000,
  Deluxe: 299_000,
  "Grand Deluxe": 390_000,
  "Family Suite 100": 650_000,
  "Family Room 222": 650_000,
};
const EXTRA: Record<string, number> = {
  Single: 80_000,
  Deluxe: 80_000,
  "Grand Deluxe": 80_000,
  "Family Suite 100": 100_000,
  "Family Room 222": 100_000,
};
const STOCK: Record<string, number> = {
  Single: 1,
  Deluxe: 4,
  "Grand Deluxe": 1,
  "Family Suite 100": 1,
  "Family Room 222": 1,
};

const CAPACITY = ROOMS.map((room) => ({
  name: String(room.name),
  capacity: Number(room.capacity),
  extrabed_capacity: Number(room.extrabed_capacity),
}));

function availabilityPayload(guests: number, markSuitable = false): string {
  const options = ROOMS.map((room) => {
    const name = String(room.name);
    return {
      room_type_id: name,
      nama: name,
      jumlah_kamar_tersedia: STOCK[name] ?? 0,
      kapasitas_tamu: Number(room.capacity),
      kapasitas_extra_bed: Number(room.extrabed_capacity),
      tarif_extra_bed_per_malam: EXTRA[name] ?? 0,
      harga_per_malam: RATES[name] ?? 0,
    };
  });
  const combinations = buildRoomCombinationRecommendations(options, guests);
  assert.ok(combinations.length > 0, `kombinasi ${guests} tamu kosong`);
  assert.ok((combinations[0]?.total_kapasitas_ditawarkan ?? 0) >= guests);
  return JSON.stringify({
    periode: PERIODE,
    availability_status: "available",
    rekomendasi_kombinasi_kamar: combinations,
    kamar: options.map((room) => ({
      room_type_id: room.room_type_id,
      nama: room.nama,
      kamar_tersedia: room.jumlah_kamar_tersedia,
      tidak_tersedia: false,
      harga_per_malam: room.harga_per_malam,
      kapasitas_tamu: room.kapasitas_tamu,
      kapasitas_extra_bed: room.kapasitas_extra_bed,
      kapasitas_maksimal_dengan_extra_bed: room.kapasitas_tamu + room.kapasitas_extra_bed,
      tarif_extra_bed_per_malam: room.tarif_extra_bed_per_malam,
      cocok_untuk_jumlah_tamu:
        markSuitable &&
        room.jumlah_kamar_tersedia > 0 &&
        room.kapasitas_tamu + room.kapasitas_extra_bed >= guests,
    })),
  });
}

function fetchPlan(message: string, slots: Record<string, unknown> | null = SLOTS): UnitBedroomFetchPlan {
  const plan = planUnitBedroomParty({ message, rooms: ROOMS, today: TODAY, slots });
  assert.equal(plan?.kind, "fetch", message);
  assert.ok(plan && plan.kind === "fetch");
  return plan;
}

function assertNotUnguidedList(reply: string): void {
  assert.doesNotMatch(reply, /Mau pilih kamar yang mana, Kak\?/);
  assert.doesNotMatch(reply, /✅/);
  assert.doesNotMatch(reply, /kamar tersedia/);
}

assert.deepEqual(parseGuestCountFollowup(INCIDENT), { adults: 8, children: 0, total: 8 });
assert.equal(parseGuestCountFollowup("untuk total 8 orang")?.total, 8);
assert.equal(parseGuestCountFollowup("untuk 8 orang cocoknya ambil apa?")?.total, 8);
assert.notEqual(parseGuestCountFollowup(INCIDENT)?.total, 1);

assert.equal(isPriceCalculationRequest(INCIDENT), false);
assert.equal(isPriceCalculationRequest("untuk total 8 orang"), false);
assert.equal(isPriceCalculationRequest("totalnya jadi berapa kak?"), true);
assert.equal(isPriceCalculationRequest("deluxe 2 kamar 2 malam harganya berapa"), true);
assert.equal(shouldUseDeterministicAvailability(INCIDENT), false);
assert.equal(isUnitBedroomClarification(INCIDENT), true);
assert.equal(isUnitBedroomClarification("1 unit itu 1 kmr brarti ya?"), true);
assert.equal(isUnitBedroomClarification("1 unit isi berapa kamar?"), true);
assert.equal(isUnitBedroomClarification("bedanya 1 unit sama 1 kamar"), true);
assert.equal(looksLikeBookingInquiry(INCIDENT), false);
assert.equal(looksLikeBookingInquiry("1 unit isi berapa kamar?"), false);
assert.equal(looksLikeBookingInquiry("Harga per malam berapa?"), true);

{
  const plan = fetchPlan(INCIDENT);
  assert.equal(plan.dates.checkIn, "2026-12-26");
  assert.equal(plan.dates.checkOut, "2026-12-27");
  assert.equal(plan.guests.total, 8);
  const raw = availabilityPayload(8);
  const guided = formatAvailabilityForGuestCount(raw, plan.guests);
  assert.equal(guided?.intent, "deterministic_availability_multi_room_combination");
  const done = finishUnitBedroomParty(plan, raw);
  assert.ok(done);
  assert.match(done.reply, /1 unit itu 1 kamar yang disewa/);
  assert.match(done.reply, /1 kamar tidur/);
  assert.match(done.reply, /2 kamar tidur/);
  assert.match(done.reply, /Family Suite 100/);
  assert.match(done.reply, /Family Room 222/);
  assert.match(done.reply, /1 unit = 1 kamar tidur/);
  assert.match(done.reply, /8 orang/);
  assert.ok(guided && done.reply.includes(guided.reply));
  const priced = JSON.parse(raw).rekomendasi_kombinasi_kamar[0].total_per_malam as number;
  assert.ok(priced > 0);
  assert.ok(done.reply.includes(priced.toLocaleString("id-ID")));
  assert.match(done.reply, /26–27 Desember 2026|26-27 Desember 2026/);
  assertNotUnguidedList(done.reply);
  assert.doesNotMatch(done.reply, /teruskan ke staf/);
}

{
  const plan = planUnitBedroomParty({
    message: "1 unit isi berapa kamar?",
    rooms: ROOMS,
    today: TODAY,
    slots: SLOTS,
  });
  assert.equal(plan?.kind, "reply");
  assert.ok(plan && plan.kind === "reply");
  assert.match(plan.reply, /2 kamar tidur/);
  assert.match(plan.reply, /Family Suite 100/);
  assert.match(plan.reply, /1 unit = 1 kamar tidur/);
  assert.doesNotMatch(plan.reply, /Rp/);
  assert.doesNotMatch(plan.reply, /650/);
  assertNotUnguidedList(plan.reply);
}

{
  const plan = fetchPlan("untuk 8 orang cocoknya ambil apa?");
  const raw = availabilityPayload(8);
  const guided = formatAvailabilityForGuestCount(raw, plan.guests);
  const done = finishUnitBedroomParty(plan, raw);
  assert.ok(done && guided);
  assert.ok(done.reply.includes(guided.reply));
  assert.match(done.reply, /2 kamar tidur/);
  assert.match(done.reply, /satu unit belum cukup/i);
  assertNotUnguidedList(done.reply);
}

{
  const plan = fetchPlan("untuk total 8 orang");
  assert.equal(plan.guests.total, 8);
  assert.equal(plan.dates.checkIn, "2026-12-26");
  const stay = resolveLargeGroupStay({
    message: "untuk total 8 orang",
    today: TODAY,
    slots: SLOTS,
    rooms: CAPACITY,
  });
  assert.ok(stay);
  assert.equal(stay.guests.total, 8);
  assert.equal(stay.checkIn, "2026-12-26");
  assert.equal(stay.checkOut, "2026-12-27");
}

{
  const fiveRaw = availabilityPayload(5, true);
  const guided = formatAvailabilityForGuestCount(fiveRaw, { adults: 5, children: 0, total: 5 });
  assert.equal(guided?.intent, "deterministic_availability_multi_room_combination");
  assert.doesNotMatch(guided?.reply ?? "", /Tipe lain yang juga tersedia/);
  const plan = fetchPlan("untuk 5 orang");
  const done = finishUnitBedroomParty(plan, fiveRaw);
  assert.ok(done);
  assert.ok(guided && done.reply.includes(guided.reply));
  assertNotUnguidedList(done.reply);
  const stay = resolveLargeGroupStay({
    message: "untuk 5 orang",
    today: TODAY,
    slots: SLOTS,
    rooms: CAPACITY,
  });
  assert.equal(stay?.guests.total, 5);
}

{
  const plan = fetchPlan("untuk 9 orang");
  const done = finishUnitBedroomParty(plan, availabilityPayload(9));
  assert.ok(done);
  assert.match(done.reply, /belum saya buat otomatis/);
  assert.match(done.reply, /teruskan ke staf/);
  assert.doesNotMatch(done.reply, /Mau saya bantu proses/);
  assertNotUnguidedList(done.reply);
}

{
  const control = "tanggal 26-27 masih ada kamar?";
  assert.equal(shouldUseDeterministicAvailability(control), true);
  assert.equal(isUnitBedroomClarification(control), false);
  assert.equal(
    planUnitBedroomParty({ message: control, rooms: ROOMS, today: TODAY, slots: SLOTS }),
    null,
  );
  assert.equal(
    planUnitBedroomParty({ message: "untuk 2 orang", rooms: ROOMS, today: TODAY, slots: SLOTS }),
    null,
  );
  assert.equal(
    resolveLargeGroupStay({
      message: "untuk 2 orang",
      today: TODAY,
      slots: SLOTS,
      rooms: CAPACITY,
    }),
    null,
  );
  assert.equal(
    planUnitBedroomParty({
      message: "saya pesan family room 222 untuk 7 orang tanggal 26-27 Desember",
      rooms: ROOMS,
      today: TODAY,
      slots: SLOTS,
    }),
    null,
  );
}

{
  const undated = planUnitBedroomParty({
    message: "untuk total 8 orang",
    rooms: ROOMS,
    today: TODAY,
  });
  assert.equal(undated?.kind, "reply");
  assert.ok(undated && undated.kind === "reply");
  assert.match(undated.reply, /tanggal check-in/);
  assert.doesNotMatch(undated.reply, /Rp/);
  assertNotUnguidedList(undated.reply);
}

{
  const fromAmenities = formatUnitBedroomAnswer([
    { name: "Family Suite 100", capacity: 4, amenities: ["2. K. Tidur", "Wi-Fi"] },
    { name: "Deluxe", capacity: 2, bedrooms: 1 },
  ]);
  assert.ok(fromAmenities);
  assert.match(fromAmenities, /Family Suite 100: 1 unit berisi 2 kamar tidur, maksimal 4 tamu/);
  assert.match(fromAmenities, /Deluxe: 1 unit = 1 kamar tidur/);
  assert.equal(formatUnitBedroomAnswer([{ name: "Deluxe", capacity: 2 }]), null);
  assert.equal(
    planUnitBedroomParty({
      message: "1 unit itu 1 kamar?",
      rooms: [{ name: "Deluxe", capacity: 2 }],
      today: TODAY,
      slots: SLOTS,
    }),
    null,
  );
}

console.log("unit-bedroom party ok");
