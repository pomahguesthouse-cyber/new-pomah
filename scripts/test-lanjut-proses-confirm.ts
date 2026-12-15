/**
 * Regresi Henry Bagaskara / Aska, 12 Des 2026 WIB,
 * thread dfa60ced-e473-478a-88ec-e64432e96294.
 *
 * Ringkasan sudah tampil (1x Deluxe, 12–13 Des 2026, 2 dewasa, Rp207.000).
 * Bot bertanya apakah data boleh dilanjutkan. Tamu membalas "Lanjut proses".
 * Bot menjawab "Baik Kak, saya tunggu kabarnya…" karena "proses" bukan
 * partikel di daftar afirmasi singkat (PR #160), jadi bukan persetujuan.
 *
 * Harapan:
 *   - "Lanjut proses" dan frasa lanjut/proses yang utuh = satu write, sama dengan "Ya".
 *   - "gas" / "boleh" / "bisa" sendiri tetap bukan konfirmasi.
 *   - Negasi, penundaan, dan pertanyaan tidak menulis booking.
 *   - Konfirmasi nomor WhatsApp dan cetak ulang ringkasan tidak berubah.
 *
 * Tidak menyentuh database produksi dan tidak mengirim WhatsApp.
 */
import assert from "node:assert/strict";
import {
  isBookingConfirmationMessage,
  isBookingNegationOrCorrection,
  processBookingState,
  SUMMARY_AFFIRMATIVE_WORDS,
  type BookingContext,
  type StateRecord,
} from "../src/ai/state-machine/booking-machine";
import { isExplicitManagerConfirmation } from "../src/services/manager-chat/confirm";
import { createBooking } from "../src/tools/booking.tool";

const WA = "6285727832858";
const CHECK_IN = "2026-12-12";
const CHECK_OUT = "2026-12-13";
const QUOTED = 207_000;
const WAIT_REPLY =
  'Baik Kak, saya tunggu kabarnya. Kalau datanya sudah sesuai, balas "Ya" atau "sudah sesuai" ya.';

const DELUXE = {
  id: "10000000-0000-0000-0000-0000000000d1",
  name: "Deluxe",
  base_rate: QUOTED,
  capacity: 2,
  bed_type: null,
  description: null,
  extrabed_capacity: 1,
  extrabed_rate: 50_000,
};

const PROCEED = [
  "Lanjut proses",
  "lanjut proses",
  "LANJUT PROSES",
  "Lanjut proses.",
  "Lanjut proses!",
  "lanjut proses kak",
  "lanjut proses ya",
  "lanjut",
  "lanjutkan",
  "lanjut booking",
  "lanjut kak",
  "lanjutkan proses",
  "lanjutkan booking",
  "proses kak",
  "proses aja",
  "proses",
  "silakan proses",
  "Silakan proses",
  "silahkan proses",
  "diproses",
  "gas proses",
  "bisa lanjut",
  "boleh lanjut",
  "bisa lanjut kak",
  "boleh lanjutkan",
  "oke, lanjut proses",
  "ya lanjut proses",
  "langsung proses",
  "lanjut proses, makasih",
  "lanjut proses, bayar di tempat",
];

const STILL_YES = [
  "ya",
  "iya",
  "ok",
  "oke kak",
  "sudah sesuai",
  "sudah sesuai kak",
  "lanjutkan kak",
  "ok, lanjut",
  "Ya, sudah benar 🙏",
  "oke terima kasih",
  "Sudah betul, bayar di lokasi nanti saat check in",
];

const NOT_YES = [
  "jangan lanjut",
  "belum lanjut",
  "tunda dulu",
  "nanti dulu",
  "nunggu dulu",
  "jangan diproses",
  "batal",
  "tidak jadi",
  "ubah tanggal",
  "ganti kamar",
  "kalau lanjut proses bayar DP dulu?",
  "kalau lanjut proses harus DP?",
  "kalau lanjut proses harus DP",
  "lanjut proses?",
  "gas",
  "boleh",
  "bisa",
  "boleh kak",
  "mantap",
  "cocok",
  "fix",
  "deal",
  "monggo",
  "correct",
  "terima kasih",
  "halo",
  "datang jam 7 malam",
  "ya 2 malam",
  "ya tapi ganti deluxe",
  "ulangi ringkasannya",
  "detail booking",
  "iya, jumlah tamu 5",
];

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
      const u: any = { eq: () => u, in: () => u, then: (r: any) => r({ error: null }) };
      return u;
    };
    b.delete = () => b;
    b.then = (r: any) => r({ data: [], error: null });
    return b;
  };
  const db: any = {
    from: () => builder(),
    rpc: () => Promise.resolve({ data: null, error: null }),
  };
  db.rpc = (name: string, args: any) => {
    if (name === "update_booking_state") {
      rec.states.push({ state: args.p_state, context: JSON.parse(JSON.stringify(args.p_context)) });
    }
    return Promise.resolve({ data: null, error: null });
  };
  return { db, rec };
}

function makeCtx(db: any): any {
  return {
    supabaseAdmin: db,
    supabasePublic: db,
    rooms: [DELUXE],
    property: { id: "prop-1", bank_account: "BCA 123" },
    today: "2026-12-12",
    phone: WA,
    llmConfig: undefined,
  };
}

function henryContext(over: Partial<BookingContext> = {}): BookingContext {
  return {
    adults: 2,
    children: 0,
    checkIn: CHECK_IN,
    checkOut: CHECK_OUT,
    datesConfirmed: true,
    guestName: "Henry Bagaskara",
    guestPhone: WA,
    roomId: DELUXE.id,
    roomName: "Deluxe",
    pricePerNight: QUOTED,
    totalPrice: QUOTED,
    quotedTotal: QUOTED,
    rooms: [{ roomTypeId: DELUXE.id, roomTypeName: "Deluxe", quantity: 1, pricePerNight: QUOTED }],
    lastSummary: {
      adults: 2,
      children: 0,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms: [{ roomTypeId: DELUXE.id, quantity: 1 }],
      total: QUOTED,
    },
    ...over,
  };
}

function record(state: StateRecord["state"], context: BookingContext): StateRecord {
  return { phone: WA, state, context, updated_at: "2026-12-12T09:19:00.000Z", slots: {} };
}

function makeFakeWriter() {
  const calls: any[] = [];
  const impl = (async (args: any) => {
    calls.push(args);
    return JSON.stringify({
      ok: true,
      reference_code: "PG-L4NJT",
      total: QUOTED,
      guest: { full_name: "Henry Bagaskara" },
    });
  }) as typeof createBooking;
  return { impl, calls };
}

async function run(msg: string, over: Partial<BookingContext> = {}) {
  const { db, rec } = makeDb();
  const w = makeFakeWriter();
  const res = await processBookingState(makeCtx(db), WA, msg, record("CONFIRMING_BOOKING", henryContext(over)), {
    createBookingImpl: w.impl,
  });
  return { res, rec, w };
}

function assertNoWrite(label: string, w: { calls: any[] }, res: { followUp?: string }) {
  assert.equal(w.calls.length, 0, `${label}: tidak boleh menulis booking`);
  assert.notEqual(res.followUp, "send_invoice", label);
}

async function main() {
  assert.equal(SUMMARY_AFFIRMATIVE_WORDS.includes("gas" as never), false);
  assert.equal(SUMMARY_AFFIRMATIVE_WORDS.includes("boleh" as never), false);
  assert.equal(SUMMARY_AFFIRMATIVE_WORDS.includes("bisa" as never), false);
  assert.ok(SUMMARY_AFFIRMATIVE_WORDS.includes("lanjut"));
  assert.ok(SUMMARY_AFFIRMATIVE_WORDS.includes("ya"));

  for (const msg of PROCEED.concat(STILL_YES)) {
    assert.equal(isBookingConfirmationMessage(msg), true, `persetujuan: ${msg}`);
    assert.equal(isBookingNegationOrCorrection(msg), false, `bukan koreksi: ${msg}`);
  }

  for (const msg of NOT_YES) {
    assert.equal(isBookingConfirmationMessage(msg), false, `bukan persetujuan: ${msg}`);
  }

  for (const msg of ["jangan lanjut", "belum lanjut", "jangan diproses", "batal", "tidak jadi", "ubah tanggal", "ganti kamar"]) {
    assert.equal(isBookingNegationOrCorrection(msg), true, `negasi/koreksi: ${msg}`);
  }
  for (const msg of ["tunda dulu", "nanti dulu", "nunggu dulu", "Lanjut proses", "boleh lanjut"]) {
    assert.equal(isBookingNegationOrCorrection(msg), false, `bukan koreksi slot: ${msg}`);
  }

  assert.equal(isExplicitManagerConfirmation("Lanjut proses"), false);
  assert.equal(isExplicitManagerConfirmation("boleh lanjut"), false);
  assert.equal(isExplicitManagerConfirmation("YA"), true);
  assert.equal(isExplicitManagerConfirmation("ok"), false);
  assert.equal(isExplicitManagerConfirmation("iya, jumlah tamu 5"), false);

  {
    const { res, w } = await run("Lanjut proses");
    assert.equal(w.calls.length, 1, "Lanjut proses harus menulis booking");
    assert.equal(res.followUp, "send_invoice");
    assert.equal(res.handled, true);
    assert.doesNotMatch(res.reply ?? "", /saya tunggu kabarnya/i);
    assert.match(res.reply ?? "", /PG-L4NJT/);
    assert.equal(w.calls[0].full_name, "Henry Bagaskara");
    assert.equal(w.calls[0].check_in, CHECK_IN);
    assert.equal(w.calls[0].check_out, CHECK_OUT);
    assert.equal(w.calls[0].adults, 2);
    assert.equal(w.calls[0].room_type, "Deluxe");
    assert.equal(w.calls[0].phone, WA);
    assert.equal(w.calls[0].expected_total, QUOTED);
  }

  for (const msg of ["lanjutkan proses", "boleh lanjut", "gas proses", "silakan proses", "diproses", "proses kak", "bisa lanjut", "lanjut booking", "ya", "sudah sesuai", "oke kak", "lanjut"]) {
    const { res, w } = await run(msg);
    assert.equal(w.calls.length, 1, `persetujuan harus menulis: ${msg}`);
    assert.equal(res.followUp, "send_invoice", msg);
    assert.doesNotMatch(res.reply ?? "", /saya tunggu kabarnya/i, msg);
    assert.equal(w.calls[0].check_in, CHECK_IN, msg);
    assert.equal(w.calls[0].adults, 2, msg);
  }

  {
    const { res, w } = await run("lanjut proses, bayar di tempat");
    assert.equal(w.calls.length, 1, "lanjut + bayar di tempat tetap satu write");
    assert.equal(w.calls[0].payment_type, "onsite");
    assert.equal(res.followUp, "send_invoice");
  }

  for (const msg of ["gas", "boleh", "bisa", "boleh kak", "mantap", "tunda dulu", "nanti dulu", "nunggu dulu"]) {
    const { res, w } = await run(msg);
    assertNoWrite(msg, w, res);
    assert.equal(res.handled, true, msg);
    assert.equal(res.reply, WAIT_REPLY, msg);
  }

  for (const msg of ["jangan lanjut", "belum lanjut", "jangan diproses"]) {
    const { res, w } = await run(msg);
    assertNoWrite(msg, w, res);
    assert.match(res.reply ?? "", /belum saya proses|diperbaiki/i, msg);
    assert.doesNotMatch(res.reply ?? "", /saya tunggu kabarnya/i, msg);
  }

  for (const msg of ["ubah tanggal", "ganti kamar", "ya tapi ganti deluxe", "iya, jumlah tamu 5"]) {
    const { res, w } = await run(msg);
    assertNoWrite(msg, w, res);
  }

  for (const msg of ["batal", "tidak jadi"]) {
    const { res, w, rec } = await run(msg);
    assertNoWrite(msg, w, res);
    assert.match(res.reply ?? "", /hentikan|tidak apa-apa/i, msg);
    assert.equal(rec.states.at(-1)?.state, "IDLE", msg);
  }

  for (const msg of ["kalau lanjut proses bayar DP dulu?", "kalau lanjut proses harus DP?", "lanjut proses?"]) {
    const { res, w } = await run(msg);
    assertNoWrite(msg, w, res);
    assert.doesNotMatch(res.reply ?? "", /PG-L4NJT/, msg);
  }

  {
    const { res, w } = await run("ulangi ringkasannya");
    assertNoWrite("ulangi ringkasannya", w, res);
    assert.match(res.reply ?? "", /Nama:|Total/i, "cetak ulang ringkasan");
    assert.doesNotMatch(res.reply ?? "", /saya tunggu kabarnya/i);
  }

  {
    const { res, w } = await run("Lanjut proses", { pendingPhone: "6281111111111" });
    assertNoWrite("nomor menunggu konfirmasi", w, res);
    assert.match(res.reply ?? "", /aktif WhatsApp/i);
    assert.doesNotMatch(res.reply ?? "", /PG-L4NJT/);
  }

  {
    const { res, w } = await run("ya", { pendingPhone: "6281111111111" });
    assertNoWrite("ya pada nomor lain", w, res);
    assert.match(res.reply ?? "", /6281111111111/);
    assert.match(res.reply ?? "", /Nama:|Total/i);
  }

  {
    const { res, w } = await run("Lanjut proses", { availabilityBlocked: true });
    assertNoWrite("kamar penuh", w, res);
    assert.match(res.reply ?? "", /belum tersedia/i);
  }

  {
    const { res, w } = await run("Lanjut proses", { checkoutAssumed: true, datesConfirmed: false });
    assertNoWrite("tanggal belum dikunci", w, res);
    assert.match(res.reply ?? "", /Nama:|Total/i, "kunci tanggal lalu cetak ringkasan, belum write");
    assert.doesNotMatch(res.reply ?? "", /saya tunggu kabarnya/i);
  }

  console.log("test-lanjut-proses-confirm: OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
