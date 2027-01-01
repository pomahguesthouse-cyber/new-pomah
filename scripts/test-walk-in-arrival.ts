/**
 * Insiden 31 Des 2026: tamu tanya "Bisa langsung datang tdk ya" setelah
 * Single masih tersedia. Bot tidak boleh hanya mengirim daftar kamar, dan
 * di tengah COLLECTING_DATA tidak boleh menjawab FAQ cara booking.
 *
 * Tidak menyentuh database produksi.
 *
 *   bun run test:walk-in-arrival
 */
import assert from "node:assert/strict";
import {
  formatToolDraftReply,
  recoverReplyAfterLlmFailure,
} from "../src/ai/multi-agent-orchestrator";
import {
  processBookingState,
  type BookingContext,
  type StateRecord,
} from "../src/ai/state-machine/booking-machine";
import { buildPropertyFaqReply } from "../src/services/property-faq";
import {
  answerWalkInArrivalQuestion,
  buildWalkInArrivalReply,
  isWalkInArrivalQuestion,
  walkInSnapshotFromAvailabilityJson,
} from "../src/services/wa-autoreply/walk-in-arrival";
import { frontOfficeAgent } from "../src/ai/agents/front-office.agent";
import type { AgentContext } from "../src/ai/agents/types";

const TODAY = "2026-12-31";
const CHECK_IN = "2026-12-31";
const CHECK_OUT = "2027-01-01";
const WA = "628123000777";
const WALK_IN = "Bisa langsung datang tdk ya";
const WALK_IN_AGAIN = "Apakah bisa langsung datang tdk ya";

const SINGLE = {
  id: "rt-single",
  name: "Single",
  base_rate: 150000,
  capacity: 1,
  extrabed_capacity: 1,
  extrabed_rate: 80000,
};
const DELUXE = {
  id: "rt-deluxe",
  name: "Deluxe",
  base_rate: 230000,
  capacity: 2,
  extrabed_capacity: 1,
  extrabed_rate: 80000,
};

assert.equal(isWalkInArrivalQuestion(WALK_IN), true);
assert.equal(isWalkInArrivalQuestion(WALK_IN_AGAIN), true);
assert.equal(isWalkInArrivalQuestion("bisa walk-in ga kak?"), true);
assert.equal(isWalkInArrivalQuestion("harus datang ke tempat ya?"), false);
assert.equal(isWalkInArrivalQuestion("booking online gapapa kak?"), false);
assert.equal(isWalkInArrivalQuestion("saya mau langsung datang"), false);

const faqMethod = buildPropertyFaqReply({
  message: "harus datang ke tempat ya?",
  property: { name: "Pomah Guesthouse" },
  rooms: [SINGLE, DELUXE] as never[],
  greetingUsed: true,
  mode: "late",
});
assert.equal(faqMethod?.intent, "faq_booking_method");
assert.match(faqMethod?.reply ?? "", /tidak perlu datang ke tempat/);

assert.equal(
  buildPropertyFaqReply({
    message: WALK_IN,
    property: { name: "Pomah Guesthouse" },
    rooms: [SINGLE, DELUXE] as never[],
    greetingUsed: true,
    mode: "late",
  }),
  null,
  "walk-in tidak boleh dijawab FAQ cara booking",
);

const availableJson = JSON.stringify({
  periode: "Kamis–Jumat, 31 Des 2026–1 Jan 2027",
  kamar: [
    { nama: "Single", kamar_tersedia: 1, harga_per_malam: 150000 },
    { nama: "Deluxe", kamar_tersedia: 2, harga_per_malam: 230000 },
  ],
});
const fullJson = JSON.stringify({
  periode: "Kamis–Jumat, 31 Des 2026–1 Jan 2027",
  availability_status: "sold_out",
  reply_to_guest: "Maaf Kak, untuk tanggal tersebut seluruh kamar kami sudah penuh.",
  kamar: [
    { nama: "Single", kamar_tersedia: 0 },
    { nama: "Deluxe", kamar_tersedia: 0 },
  ],
});
const unknownJson = JSON.stringify({
  ok: false,
  availability_unknown: true,
  reply_to_guest: "Mohon maaf, sistem cek kamar kami sedang lambat.",
});

const availableSnap = walkInSnapshotFromAvailabilityJson(availableJson);
assert.equal(availableSnap.status, "available");
const availableReply = buildWalkInArrivalReply({ snapshot: availableSnap });
assert.match(availableReply, /boleh langsung datang/i);
assert.match(availableReply, /booking dulu lewat WhatsApp/i);
assert.doesNotMatch(availableReply, /tidak perlu datang ke tempat/i);
assert.doesNotMatch(availableReply, /Mau pilih kamar yang mana/i);
assert.doesNotMatch(availableReply, /Rp\s?\d/);

const focused = buildWalkInArrivalReply({
  snapshot: availableSnap,
  focusRoomName: "Single",
});
assert.match(focused, /Single masih tersedia/);
assert.match(focused, /boleh langsung datang/i);

const fullSnap = walkInSnapshotFromAvailabilityJson(fullJson);
assert.equal(fullSnap.status, "full");
const fullReply = buildWalkInArrivalReply({ snapshot: fullSnap, focusRoomName: "Single" });
assert.match(fullReply, /penuh/i);
assert.doesNotMatch(fullReply, /boleh langsung datang/i);
assert.match(fullReply, /daftar tunggu/i);

const unknownReply = buildWalkInArrivalReply({
  snapshot: walkInSnapshotFromAvailabilityJson(unknownJson),
});
assert.match(unknownReply, /belum bisa saya pastikan/i);
assert.doesNotMatch(unknownReply, /boleh langsung datang/i);

const needDates = await answerWalkInArrivalQuestion({
  message: WALK_IN,
  today: TODAY,
  rooms: [SINGLE, DELUXE],
  runAvailability: async () => {
    throw new Error("tidak boleh cek ketersediaan tanpa tanggal");
  },
});
assert.equal(needDates?.intent, "walk_in_need_dates");
assert.match(needDates?.reply ?? "", /tanggal berapa/i);
assert.doesNotMatch(needDates?.reply ?? "", /boleh langsung datang/i);

const liveAvailable = await answerWalkInArrivalQuestion({
  message: WALK_IN,
  today: TODAY,
  rooms: [SINGLE, DELUXE],
  slots: { checkIn: CHECK_IN, checkOut: CHECK_OUT },
  runAvailability: async (dates) => {
    assert.equal(dates.checkIn, CHECK_IN);
    assert.equal(dates.checkOut, CHECK_OUT);
    return availableJson;
  },
});
assert.equal(liveAvailable?.intent, "walk_in_available");
assert.match(liveAvailable?.reply ?? "", /boleh langsung datang/i);

const liveFull = await answerWalkInArrivalQuestion({
  message: WALK_IN,
  today: TODAY,
  rooms: [SINGLE, DELUXE],
  slots: { checkIn: CHECK_IN, checkOut: CHECK_OUT },
  runAvailability: async () => fullJson,
});
assert.equal(liveFull?.intent, "walk_in_full");
assert.doesNotMatch(liveFull?.reply ?? "", /boleh langsung datang/i);

// Timeout setelah tool ketersediaan: draf harus menjawab walk-in, bukan daftar kamar.
const timeoutDraft = formatToolDraftReply("check_room_availability", availableJson, WALK_IN);
assert.ok(timeoutDraft);
assert.match(timeoutDraft, /boleh langsung datang/i);
assert.doesNotMatch(timeoutDraft, /Mau pilih kamar yang mana/i);
assert.deepEqual(recoverReplyAfterLlmFailure(timeoutDraft), { reply: timeoutDraft });

const timeoutFull = formatToolDraftReply("check_room_availability", fullJson, WALK_IN_AGAIN);
assert.ok(timeoutFull);
assert.doesNotMatch(timeoutFull, /boleh langsung datang/i);
assert.match(timeoutFull, /penuh/i);

const ordinaryDraft = formatToolDraftReply("check_room_availability", availableJson, "ada kamar?");
assert.match(ordinaryDraft ?? "", /Ketersediaan kamar/);

function makeDb(availability: Array<{ room_type_id: string; available: number }>) {
  const rec = {
    states: [] as Array<{ state: string; context: BookingContext }>,
  };
  const builder = (table: string) => {
    const b: any = {};
    for (const m of ["select", "order", "limit", "eq", "in", "gte", "lt", "gt", "not", "or"]) b[m] = () => b;
    b.maybeSingle = async () => ({ data: null, error: null });
    b.single = async () => ({ data: { id: "row-1" }, error: null });
    b.insert = () => b;
    b.update = () => b;
    b.upsert = async () => ({ error: null });
    b.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null });
    void table;
    return b;
  };
  const db: any = {
    from: (table: string) => builder(table),
    rpc: async (name: string, args: any) => {
      if (name === "update_booking_state") {
        rec.states.push({ state: args.p_state, context: JSON.parse(JSON.stringify(args.p_context)) });
        return { data: null, error: null };
      }
      if (name === "room_type_availability_detail") {
        return { data: availability, error: null };
      }
      return { data: null, error: null };
    },
  };
  return { db, rec };
}

function ctxOf(db: any) {
  return {
    supabaseAdmin: db,
    supabasePublic: db,
    rooms: [SINGLE, DELUXE],
    property: { id: "prop-1" },
    today: TODAY,
    phone: WA,
  };
}

function record(state: StateRecord["state"], context: BookingContext): StateRecord {
  return { phone: WA, state, context, updated_at: "2026-12-31T10:23:00.000Z", slots: {} };
}

const collecting: BookingContext = {
  checkIn: CHECK_IN,
  checkOut: CHECK_OUT,
  roomId: SINGLE.id,
  roomName: "Single",
  pricePerNight: SINGLE.base_rate,
  guestPhone: WA,
  adults: 1,
  rooms: [{ roomTypeId: SINGLE.id, roomTypeName: "Single", quantity: 1, pricePerNight: SINGLE.base_rate }],
};

{
  const { db, rec } = makeDb([
    { room_type_id: SINGLE.id, available: 1 },
    { room_type_id: DELUXE.id, available: 2 },
  ]);
  const result = await processBookingState(
    ctxOf(db) as any,
    WA,
    WALK_IN_AGAIN,
    record("COLLECTING_DATA", collecting),
  );
  assert.equal(result.handled, true);
  assert.match(result.reply ?? "", /boleh langsung datang/i);
  assert.match(result.reply ?? "", /Single masih tersedia/);
  assert.match(result.reply ?? "", /Nama lengkap tamu/);
  assert.doesNotMatch(result.reply ?? "", /tidak perlu datang ke tempat/i);
  assert.doesNotMatch(result.reply ?? "", /Tipe kamar/);
  const saved = rec.states.at(-1);
  assert.equal(saved?.state, "COLLECTING_DATA");
  assert.equal(saved?.context.roomName, "Single");
  assert.equal(saved?.context.checkIn, CHECK_IN);
  assert.equal(saved?.context.guestName, undefined);
}

{
  const { db, rec } = makeDb([
    { room_type_id: SINGLE.id, available: 1 },
    { room_type_id: DELUXE.id, available: 2 },
  ]);
  const named = { ...collecting, guestName: "Sari" };
  const result = await processBookingState(
    ctxOf(db) as any,
    WA,
    WALK_IN,
    record("COLLECTING_DATA", named),
  );
  assert.equal(result.handled, true);
  assert.match(result.reply ?? "", /boleh langsung datang/i);
  assert.doesNotMatch(result.reply ?? "", /Nama lengkap tamu/);
  assert.equal(rec.states.at(-1)?.context.guestName, "Sari");
  assert.equal(rec.states.at(-1)?.state, "COLLECTING_DATA");
}

{
  const { db, rec } = makeDb([
    { room_type_id: SINGLE.id, available: 0 },
    { room_type_id: DELUXE.id, available: 2 },
  ]);
  const result = await processBookingState(
    ctxOf(db) as any,
    WA,
    WALK_IN_AGAIN,
    record("COLLECTING_DATA", collecting),
  );
  assert.equal(result.handled, true);
  assert.match(result.reply ?? "", /penuh/i);
  assert.doesNotMatch(result.reply ?? "", /boleh langsung datang/i);
  assert.match(result.reply ?? "", /Deluxe/);
  assert.equal(rec.states.at(-1)?.state, "COLLECTING_DATA");
  assert.equal(rec.states.at(-1)?.context.roomName, "Single");
}

const prompt = frontOfficeAgent.buildSystemPrompt({
  property: { name: "Pomah Guesthouse" },
  rooms: [SINGLE, DELUXE],
  sopText: "",
  today: TODAY,
} as unknown as AgentContext);
assert.match(prompt, /WALK-IN \/ BISA LANGSUNG DATANG/);
assert.match(prompt, /BUKAN metode booking/);

console.log("walk-in arrival tests passed");
