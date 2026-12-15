/**
 * Regresi Alya, 5 Des 2026 WIB, thread 3eedb4fd-45f2-4572-af26-e087552dec69,
 * tamu 6289501432132. Family Suite 100, 5–6 Des, 5 tamu, tanpa extra bed,
 * bayar di tempat, Rp500.000. Booking akhir PG-3M4JJ.
 *
 * 11:26:49 "Kak saya datang ke Semarang nya sekitar jam 7 malam ya kak"
 * dibaca sebagai koreksi ("Bagian mana yang perlu diperbaiki?") karena
 * isBookingNegationOrCorrection menganggap angka apa pun dan kata "malam"
 * sebagai ubah slot.
 *
 * Harapan:
 *   - ETA di langkah konfirmasi di-ack (check-in 14.00, datang malam boleh)
 *     dan ringkasan tidak dicetak ulang.
 *   - "Oke kak" / "siap" / "baik kak" / "iya" / "betul" / "benar" = satu write,
 *     sama dengan "Ya".
 *   - "Terima kasih" sendiri bukan konfirmasi.
 *   - "bukan tgl 5", "ganti jadi 2 kamar", "salah nama" tetap minta koreksi.
 *
 * Tidak menyentuh database produksi.
 */
import assert from "node:assert/strict";
import {
  isArrivalTimeNote,
  isBookingConfirmationMessage,
  isBookingNegationOrCorrection,
  isThanksOnlyMessage,
  SUMMARY_AFFIRMATIVE_WORDS,
  processBookingState,
  type BookingContext,
  type StateRecord,
} from "../src/ai/state-machine/booking-machine";
import { snapshotFromStay } from "../src/ai/state-machine/booking-stay-guard";
import { createBooking } from "../src/tools/booking.tool";

const WA = "6289501432132";
const CHECK_IN = "2026-12-05";
const CHECK_OUT = "2026-12-06";
const QUOTED = 500_000;
const ALYA_ETA = "Kak saya datang ke Semarang nya sekitar jam 7 malam ya kak";

const FAMILY = {
  id: "rt-family-suite-100",
  name: "Family Suite 100",
  base_rate: QUOTED,
  capacity: 4,
  bed_type: null,
  description: null,
  extrabed_capacity: 2,
  extrabed_rate: 100_000,
};

const ETA_MESSAGES = [
  ALYA_ETA,
  "datang jam 7 malam",
  "sampai sore",
  "nyampe sekitar jam 9",
  "check in agak malam",
  "saya datang kurang lebih jam 7 malam",
];

const AFFIRMATIVES = [
  "Ya",
  "oke",
  "ok kak",
  "Oke kak",
  "oke kak",
  "siap",
  "baik kak",
  "iya",
  "betul",
  "benar",
  "sudah sesuai",
];

const CORRECTIONS = ["bukan tgl 5", "ganti jadi 2 kamar", "salah nama", "belum sesuai kak"];

function makeDb() {
  const rec = {
    states: [] as Array<{ state: string; context: BookingContext }>,
  };
  const builder = () => {
    const b: any = {};
    for (const m of ["select", "order", "limit", "eq", "in", "gte", "lt", "gt", "not", "or"]) b[m] = () => b;
    b.maybeSingle = async () => ({ data: null, error: null });
    b.single = async () => ({ data: { id: "ticket-1" }, error: null });
    b.insert = () => b;
    b.upsert = () => Promise.resolve({ error: null });
    b.update = () => {
      const u: any = { eq: () => u, then: (r: any) => r({ error: null }) };
      return u;
    };
    b.then = (r: any) => r({ data: [], error: null });
    return b;
  };
  const db: any = {
    from: () => builder(),
    rpc: (name: string, args: any) => {
      if (name === "update_booking_state") {
        rec.states.push({ state: args.p_state, context: JSON.parse(JSON.stringify(args.p_context)) });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { db, rec };
}

function makeCtx(db: any): any {
  return {
    supabaseAdmin: db,
    supabasePublic: db,
    rooms: [FAMILY],
    property: { id: "prop-1", bank_account: "BCA 123" },
    today: CHECK_IN,
    phone: WA,
    llmConfig: undefined,
  };
}

function alyaContext(over: Partial<BookingContext> = {}): BookingContext {
  const rooms = [
    { roomTypeId: FAMILY.id, roomTypeName: FAMILY.name, quantity: 1, pricePerNight: QUOTED },
  ];
  const lastSummary = snapshotFromStay({
    checkIn: CHECK_IN,
    checkOut: CHECK_OUT,
    rooms,
    adults: 5,
    children: 0,
    total: QUOTED,
  });
  return {
    adults: 5,
    children: 0,
    extraBeds: 0,
    extraBedsDeclined: true,
    checkIn: CHECK_IN,
    checkOut: CHECK_OUT,
    datesConfirmed: true,
    guestName: "Alya",
    guestPhone: WA,
    roomId: FAMILY.id,
    roomName: FAMILY.name,
    pricePerNight: QUOTED,
    totalPrice: QUOTED,
    quotedTotal: QUOTED,
    paymentType: "onsite",
    rooms,
    lastSummary: lastSummary ?? undefined,
    ...over,
  };
}

function record(context: BookingContext, state: StateRecord["state"] = "CONFIRMING_BOOKING"): StateRecord {
  return { phone: WA, state, context, updated_at: "2026-12-05T04:26:04.000Z", slots: {} };
}

function makeFakeWriter() {
  const calls: any[] = [];
  const impl = (async (args: any) => {
    calls.push(args);
    return JSON.stringify({
      ok: true,
      reference_code: "PG-3M4JJ",
      total: QUOTED,
      guest: { full_name: "Alya" },
    });
  }) as typeof createBooking;
  return { impl, calls };
}

async function run(msg: string, over: Partial<BookingContext> = {}) {
  const { db, rec } = makeDb();
  const w = makeFakeWriter();
  const res = await processBookingState(makeCtx(db), WA, msg, record(alyaContext(over)), {
    createBookingImpl: w.impl,
  });
  return { res, rec, w };
}

function assertNoSummaryReprint(reply: string, label: string) {
  assert.doesNotMatch(reply, /•\s*Nama/i, `${label}: ringkasan tidak dicetak ulang`);
  assert.doesNotMatch(reply, /•\s*Total/i, `${label}: total tidak dicetak ulang`);
  assert.doesNotMatch(reply, /Bagian mana yang perlu diperbaiki/i, `${label}: bukan prompt koreksi`);
}

async function main() {
  assert.ok(SUMMARY_AFFIRMATIVE_WORDS.includes("oke"));
  assert.ok(SUMMARY_AFFIRMATIVE_WORDS.includes("siap"));
  assert.ok(SUMMARY_AFFIRMATIVE_WORDS.includes("baik"));
  assert.ok(SUMMARY_AFFIRMATIVE_WORDS.includes("iya"));
  assert.ok(SUMMARY_AFFIRMATIVE_WORDS.includes("betul"));
  assert.ok(SUMMARY_AFFIRMATIVE_WORDS.includes("benar"));
  assert.equal(SUMMARY_AFFIRMATIVE_WORDS.includes("terima kasih" as never), false);

  for (const msg of ETA_MESSAGES) {
    assert.equal(isArrivalTimeNote(msg), true, `ETA: ${msg}`);
    assert.equal(isBookingNegationOrCorrection(msg), false, `ETA bukan koreksi: ${msg}`);
    assert.equal(isBookingConfirmationMessage(msg), false, `ETA bukan konfirmasi: ${msg}`);
  }

  for (const msg of AFFIRMATIVES) {
    assert.equal(isBookingConfirmationMessage(msg), true, `afirmasi: ${msg}`);
    assert.equal(isBookingNegationOrCorrection(msg), false, `afirmasi bukan koreksi: ${msg}`);
    assert.equal(isArrivalTimeNote(msg), false, `afirmasi bukan ETA: ${msg}`);
  }

  for (const msg of ["Terima kasih", "Makasih", "Terima kasih kak", "thanks"]) {
    assert.equal(isThanksOnlyMessage(msg), true, msg);
    assert.equal(isBookingConfirmationMessage(msg), false, `terima kasih bukan konfirmasi: ${msg}`);
  }
  assert.equal(isBookingConfirmationMessage("oke terima kasih"), true);

  for (const msg of CORRECTIONS.concat(["ya check in tgl 12", "ya 2 malam", "iya, jumlah tamu 5"])) {
    assert.equal(isBookingNegationOrCorrection(msg), true, `koreksi: ${msg}`);
    assert.equal(isBookingConfirmationMessage(msg), false, `koreksi bukan konfirmasi: ${msg}`);
    assert.equal(isArrivalTimeNote(msg), false, `koreksi bukan ETA: ${msg}`);
  }

  assert.equal(
    isBookingNegationOrCorrection("Sudah betul, bayar di lokasi nanti saat check in"),
    false,
  );
  assert.equal(
    isBookingConfirmationMessage("Sudah betul, bayar di lokasi nanti saat check in"),
    true,
  );

  for (const msg of ETA_MESSAGES) {
    const { res, w, rec } = await run(msg);
    assert.equal(w.calls.length, 0, `ETA tidak menulis: ${msg}`);
    assert.notEqual(res.followUp, "send_invoice");
    assert.equal(res.handled, true, msg);
    const reply = res.reply ?? "";
    assert.match(reply, /14\.00/, msg);
    assert.match(reply, /malam tidak masalah|tidak masalah/i, msg);
    assert.match(reply, /Ya|sudah sesuai/, msg);
    assertNoSummaryReprint(reply, msg);
    const saved = rec.states.at(-1);
    assert.equal(saved?.state, "CONFIRMING_BOOKING", msg);
    assert.match(saved?.context.specialRequests ?? "", /Perkiraan kedatangan:/, msg);
    assert.equal(saved?.context.checkIn, CHECK_IN, msg);
    assert.equal(saved?.context.quotedTotal, QUOTED, msg);
    assert.equal(saved?.context.paymentType, "onsite", msg);
  }

  {
    const { db, rec } = makeDb();
    const w = makeFakeWriter();
    const ctx = makeCtx(db);
    const eta = await processBookingState(ctx, WA, ALYA_ETA, record(alyaContext()), {
      createBookingImpl: w.impl,
    });
    assertNoSummaryReprint(eta.reply ?? "", "urutan Alya");
    const afterEta = rec.states.at(-1)!;
    assert.match(afterEta.context.specialRequests ?? "", /jam 7 malam/i);

    const thanks = await processBookingState(
      ctx,
      WA,
      "Terima kasih",
      record(afterEta.context),
      { createBookingImpl: w.impl },
    );
    assert.equal(w.calls.length, 0, "terima kasih setelah ETA tidak menulis");
    assert.match(thanks.reply ?? "", /sudah sesuai|Ya/i);
    assert.doesNotMatch(thanks.reply ?? "", /diperbaiki|belum saya proses/i);

    const oke = await processBookingState(ctx, WA, "Oke kak", record(afterEta.context), {
      createBookingImpl: w.impl,
    });
    assert.equal(w.calls.length, 1, "Oke kak = satu write");
    assert.equal(oke.followUp, "send_invoice");
    assert.match(oke.reply ?? "", /PG-3M4JJ/);
    assert.equal(w.calls[0].room_type, "Family Suite 100");
    assert.equal(w.calls[0].check_in, CHECK_IN);
    assert.equal(w.calls[0].check_out, CHECK_OUT);
    assert.equal(w.calls[0].adults, 5);
    assert.equal(w.calls[0].extra_beds, 0);
    assert.equal(w.calls[0].payment_type, "onsite");
    assert.equal(w.calls[0].expected_total, QUOTED);
    assert.match(String(w.calls[0].special_requests ?? ""), /jam 7 malam/i);
    assert.equal(rec.states.at(-1)?.state, "PAYMENT_PENDING");
    assert.equal(rec.states.at(-1)?.context.bookingCode, "PG-3M4JJ");

    await processBookingState(
      ctx,
      WA,
      "Sudah sesuai",
      record({ ...afterEta.context, bookingCode: "PG-3M4JJ", specialRequests: afterEta.context.specialRequests }),
      { createBookingImpl: w.impl },
    );
    assert.equal(w.calls.length, 1, "konfirmasi kedua tidak menulis lagi");
  }

  for (const msg of AFFIRMATIVES) {
    const { res, w } = await run(msg);
    assert.equal(w.calls.length, 1, `satu write: ${msg}`);
    assert.equal(res.followUp, "send_invoice", msg);
    assert.equal(w.calls[0].payment_type, "onsite", msg);
    assert.equal(w.calls[0].adults, 5, msg);
    assert.equal(w.calls[0].extra_beds, 0, msg);
    assert.equal(w.calls[0].check_in, CHECK_IN, msg);
    assert.equal(w.calls[0].expected_total, QUOTED, msg);
  }

  for (const msg of ["Terima kasih", "Terima kasih kak"]) {
    const { res, w, rec } = await run(msg);
    assert.equal(w.calls.length, 0, msg);
    assert.notEqual(res.followUp, "send_invoice");
    assert.match(res.reply ?? "", /sudah sesuai|Ya/i, msg);
    assert.doesNotMatch(res.reply ?? "", /diperbaiki|belum saya proses/i, msg);
    assertNoSummaryReprint(res.reply ?? "", msg);
    assert.equal(rec.states.at(-1)?.context.guestName, "Alya");
    assert.equal(rec.states.at(-1)?.context.checkIn, CHECK_IN);
  }

  for (const msg of CORRECTIONS) {
    const { res, w, rec } = await run(msg);
    assert.equal(w.calls.length, 0, `koreksi tidak menulis: ${msg}`);
    assert.notEqual(res.followUp, "send_invoice");
    assert.match(res.reply ?? "", /belum saya proses|diperbaiki/i, msg);
    assert.equal(rec.states.at(-1)?.context.checkIn, CHECK_IN, msg);
    assert.equal(rec.states.at(-1)?.context.roomName, "Family Suite 100", msg);
    assert.equal(rec.states.at(-1)?.context.adults, 5, msg);
    assert.ok(!rec.states.some((s) => s.state === "PAYMENT_PENDING"), msg);
  }

  {
    const { res, w } = await run("halo");
    assert.equal(w.calls.length, 0);
    assertNoSummaryReprint(res.reply ?? "", "halo");
    assert.match(res.reply ?? "", /sudah sesuai|Ya/i);
  }

  console.log("test-alya-confirm-eta: OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
