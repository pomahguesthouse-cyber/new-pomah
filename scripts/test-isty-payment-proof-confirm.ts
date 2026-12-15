/**
 * Regresi Isty Yuliana, 15 Des 2026 WIB.
 * Telepon 6282134166676, thread 69239898-358f-4c85-947e-ef9c65f0a226.
 *
 * 18:31 bot mengirim ringkasan Family Suite 100, 16–17 Apr 2027, 6 tamu,
 * 2 extra bed, total Rp900.000, state menunggu konfirmasi.
 * 18:32 tamu mengirim struk BCA Rp900.000 ke 0095584379 FAIZAL ABDURACHMAN,
 * bukan kata "ya". Bot mengaku bukti transfer lalu handoff mengosongkan
 * state ke IDLE, sehingga booking tidak pernah dibuat (OCR: no_pending_booking).
 *
 * Pagi yang sama, screenshot chat harga (bukan struk) juga dibalas seolah
 * bukti transfer, sebelum OCR.
 *
 * In-process. Tidak memanggil Meta, tidak menulis database produksi,
 * tidak mengirim WhatsApp.
 */
import assert from "node:assert/strict";
import {
  processBookingState,
  type BookingContext,
  type StateRecord,
} from "../src/ai/state-machine/booking-machine";
import { markHumanHandoff } from "../src/services/frustration-detector";
import { triggerAdminHandoff } from "../src/services/wa-autoreply/admin-handoff";
import {
  evaluateAutoApplyEligibility,
} from "../src/services/payment-auto-apply";
import {
  matchProofToCandidates,
  type PaymentMatchCandidate,
  type PaymentProofOcrInput,
} from "../src/services/payment-proof-match";
import {
  ocrConfirmsTransferReceipt,
  PAYMENT_PROOF_ACK_REPLY,
  PAYMENT_PROOF_PLACEHOLDER,
  PAYMENT_PROOF_STAFF_CHECK_REPLY,
  planPaymentProofGuestReply,
  processInboundMedia,
  type InboundMediaDeps,
  type PaymentProofStaffNotice,
} from "../src/services/wa-inbound-media";
import {
  confirmAwaitingBookingFromProof,
  decidePaymentProofTurn,
  PAYMENT_PROOF_CONFIRM_HOLD_REPLY,
  PAYMENT_PROOF_NOT_TRANSFER_CONFIRM_REPLY,
  proofMayConfirmBooking,
} from "../src/services/payment-proof-confirm";
import { isBookingConfirmationMessage } from "../src/ai/state-machine/booking-machine";

const PHONE = "6282134166676";
const CHECK_IN = "2027-04-16";
const CHECK_OUT = "2027-04-17";
const QUOTED = 900_000;
const BASE_RATE = 500_000;
const ROOM_ID = "10000000-0000-4000-8000-000000000100";

const FAMILY = {
  id: ROOM_ID,
  name: "Family Suite 100",
  base_rate: BASE_RATE,
  capacity: 4,
  bed_type: null,
  description: null,
  extrabed_capacity: 2,
  extrabed_rate: 100_000,
};

const PRICE_SCREENSHOT: PaymentProofOcrInput = {
  nominal: 500_000,
  raw_text: "Family Suite 100\nRp500.000 / malam\n16 April 2027",
};

const TRANSFER: PaymentProofOcrInput = {
  bank_pengirim: "BCA",
  bank_tujuan: "BCA",
  nominal: 900_000,
  nama_penerima: "FAIZAL ABDURACHMAN",
  rekening_tujuan: "0095584379",
  nomor_referensi: "TRX900001",
  raw_text: "Transfer BCA berhasil Rp900.000 ke 0095584379 FAIZAL ABDURACHMAN. 1 malam tgl 16 April 27",
};

function istyContext(over: Partial<BookingContext> = {}): BookingContext {
  return {
    adults: 6,
    children: 0,
    checkIn: CHECK_IN,
    checkOut: CHECK_OUT,
    datesConfirmed: true,
    guestName: "Isty Yuliana",
    guestPhone: PHONE,
    roomId: ROOM_ID,
    roomName: "Family Suite 100",
    pricePerNight: 700_000,
    extraBeds: 2,
    extraBedRate: 100_000,
    totalPrice: QUOTED,
    quotedTotal: QUOTED,
    rooms: [{ roomTypeId: ROOM_ID, roomTypeName: "Family Suite 100", quantity: 1, pricePerNight: 700_000 }],
    lastSummary: {
      adults: 6,
      children: 0,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms: [{ roomTypeId: ROOM_ID, quantity: 1 }],
      total: QUOTED,
    },
    ...over,
  };
}

function record(state: StateRecord["state"], context: BookingContext): StateRecord {
  return { phone: PHONE, state, context, updated_at: "2026-12-15T11:31:46.000Z", slots: {} };
}

function makeDb() {
  const rec = { states: [] as Array<{ state: string; context: BookingContext }> };
  const builder = () => {
    const b: any = {};
    for (const m of ["select", "order", "limit", "eq", "in", "gte", "lt", "gt", "not", "or"]) b[m] = () => b;
    b.maybeSingle = async () => ({ data: null, error: null });
    b.single = async () => ({ data: { id: "ticket-isty" }, error: null });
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
    rpc: (name: string, args: any) => {
      if (name === "update_booking_state") {
        rec.states.push({ state: args.p_state, context: JSON.parse(JSON.stringify(args.p_context)) });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { db, rec };
}

function makeCtx(db: any) {
  return {
    supabaseAdmin: db,
    supabasePublic: db,
    rooms: [FAMILY],
    property: { id: "prop-pomah", bank_name: "BCA", bank_account: "0095584379", bank_holder: "FAIZAL ABDURACHMAN" },
    today: "2026-12-15",
    phone: PHONE,
  };
}

function makeWriter(result: Record<string, unknown>) {
  const calls: any[] = [];
  const impl = (async (args: any) => {
    calls.push(args);
    return JSON.stringify(result);
  }) as NonNullable<Parameters<typeof processBookingState>[4]>["createBookingImpl"];
  return { impl: impl!, calls };
}

function noIdle(rec: { states: Array<{ state: string }> }, label: string) {
  assert.equal(rec.states.some((row) => row.state === "IDLE"), false, `${label}: state tidak boleh IDLE`);
}

async function confirm(ocr: PaymentProofOcrInput, over: Partial<BookingContext> = {}, writerResult?: Record<string, unknown>) {
  const { db, rec } = makeDb();
  const writer = makeWriter(writerResult ?? {
    ok: true,
    reference_code: "PG-ISTY1",
    total: QUOTED,
    guest: { full_name: "Isty Yuliana" },
  });
  const state = record("CONFIRMING_BOOKING", istyContext(over));
  const outcome = await confirmAwaitingBookingFromProof({
    ctx: makeCtx(db) as any,
    phone: PHONE,
    stateRecord: state,
    ocr,
    createBookingImpl: writer.impl,
  });
  return { outcome, rec, writer, state };
}

const BOOKING: PaymentMatchCandidate = {
  bookingCode: "PG-ISTY1",
  total: QUOTED,
  paid: 0,
  nights: 1,
  checkIn: CHECK_IN,
  checkOut: CHECK_OUT,
  status: "pending",
  paymentStatus: "unpaid",
  roomTypes: ["Family Suite 100"],
  source: "booking",
};

async function main() {
  assert.equal(isBookingConfirmationMessage(PAYMENT_PROOF_PLACEHOLDER), false);
  assert.equal(isBookingConfirmationMessage("ya"), true);
  assert.equal(ocrConfirmsTransferReceipt(PRICE_SCREENSHOT), false);
  assert.equal(ocrConfirmsTransferReceipt(TRANSFER), true);

  // Screenshot harga, sebelum dan sesudah OCR: jangan bilang bukti transfer diterima.
  assert.equal(
    planPaymentProofGuestReply({
      body: PAYMENT_PROOF_PLACEHOLDER,
      mediaType: "image",
      mimeType: "image/jpeg",
      paymentProofCandidate: true,
      staffSilenceActive: false,
    }),
    null,
  );
  assert.equal(
    decidePaymentProofTurn({
      body: PAYMENT_PROOF_PLACEHOLDER,
      mediaType: "image",
      mimeType: "image/jpeg",
      paymentProofCandidate: true,
      staffSilenceActive: false,
      ocrStatus: "ok",
      ocr: PRICE_SCREENSHOT,
      bookingState: "CONFIRMING_BOOKING",
      context: istyContext(),
    }).kind,
    "not_transfer",
  );
  const screenshot = decidePaymentProofTurn({
    body: PAYMENT_PROOF_PLACEHOLDER,
    mediaType: "image",
    paymentProofCandidate: true,
    staffSilenceActive: false,
    ocrStatus: "ok",
    ocr: PRICE_SCREENSHOT,
    bookingState: "CONFIRMING_BOOKING",
    context: istyContext(),
  });
  assert.equal(screenshot.kind, "not_transfer");
  if (screenshot.kind === "not_transfer") {
    assert.equal(screenshot.reply, PAYMENT_PROOF_NOT_TRANSFER_CONFIRM_REPLY);
    assert.doesNotMatch(screenshot.reply, /bukti transfernya sudah kami terima/i);
  }
  assert.equal(
    decidePaymentProofTurn({
      body: PAYMENT_PROOF_PLACEHOLDER,
      mediaType: "image",
      paymentProofCandidate: true,
      staffSilenceActive: false,
      bookingState: "CONFIRMING_BOOKING",
      context: istyContext(),
    }).kind,
    "wait_for_ocr",
  );
  assert.equal(
    decidePaymentProofTurn({
      body: PAYMENT_PROOF_PLACEHOLDER,
      mediaType: "image",
      paymentProofCandidate: true,
      staffSilenceActive: true,
      ocrStatus: "ok",
      ocr: TRANSFER,
      bookingState: "CONFIRMING_BOOKING",
      context: istyContext(),
    }).kind,
    "none",
  );

  // Struk pas saat menunggu konfirmasi: satu tulis, bukan IDLE, harga dari kutipan sistem.
  {
    const gate = proofMayConfirmBooking({ state: "CONFIRMING_BOOKING", context: istyContext(), ocr: TRANSFER });
    assert.equal(gate.ok, true);
    const { outcome, rec, writer, state } = await confirm(TRANSFER);
    assert.equal(writer.calls.length, 1);
    assert.equal(outcome.created, true);
    assert.equal(outcome.bookingCode, "PG-ISTY1");
    assert.equal(outcome.action, "proceed_confirm");
    assert.match(outcome.reply ?? "", /PG-ISTY1/);
    assert.match(outcome.reply ?? "", /bukti transfernya sudah kami terima/i);
    assert.equal(writer.calls[0].expected_total, QUOTED);
    assert.notEqual(writer.calls[0].expected_total, BASE_RATE);
    assert.equal(writer.calls[0].room_type, "Family Suite 100");
    assert.equal(writer.calls[0].check_in, CHECK_IN);
    assert.equal(writer.calls[0].check_out, CHECK_OUT);
    assert.equal(writer.calls[0].adults, 6);
    assert.equal(writer.calls[0].extra_beds, 2);
    assert.equal(writer.calls[0].full_name, "Isty Yuliana");
    assert.equal(writer.calls[0].payment_type, "full", "1 malam tidak boleh jadi DP");
    assert.equal(writer.calls[0].dp_amount ?? 0, 0);
    assert.equal(state.context.bookingCode, "PG-ISTY1");
    assert.equal(rec.states.at(-1)?.state, "PAYMENT_PENDING");
    assert.equal(rec.states.at(-1)?.context.guestName, "Isty Yuliana");
    assert.equal(rec.states.at(-1)?.context.checkIn, CHECK_IN);
    assert.equal(rec.states.at(-1)?.context.quotedTotal, QUOTED);
    noIdle(rec, "struk cocok");

    const again = await confirmAwaitingBookingFromProof({
      ctx: makeCtx(makeDb().db) as any,
      phone: PHONE,
      stateRecord: record("PAYMENT_PENDING", rec.states.at(-1)!.context),
      ocr: TRANSFER,
      createBookingImpl: writer.impl,
    });
    assert.equal(writer.calls.length, 1, "percobaan kedua tidak menulis booking baru");
    assert.equal(again.alreadyCreated, true);
    assert.equal(again.created, false);
  }

  // Nominal tidak sama dengan kutipan: jangan buat booking, jangan klaim tercatat.
  {
    const short = { ...TRANSFER, nominal: 500_000, raw_text: TRANSFER.raw_text };
    const gate = proofMayConfirmBooking({ state: "CONFIRMING_BOOKING", context: istyContext(), ocr: short });
    assert.equal(gate.ok, false);
    if (!gate.ok) assert.equal(gate.reason, "price_mismatch");
    const { outcome, rec, writer } = await confirm(short);
    assert.equal(writer.calls.length, 0);
    assert.equal(outcome.created, false);
    assert.equal(outcome.action, "staff_check");
    assert.equal(outcome.reply, PAYMENT_PROOF_CONFIRM_HOLD_REPLY);
    assert.match(outcome.reply ?? "", /belum saya catat/i);
    assert.doesNotMatch(outcome.reply ?? "", /berhasil dibuat|sudah lunas|sudah tercatat/i);
    assert.equal(rec.states.length, 0);
  }

  {
    const { outcome, writer, rec } = await confirm(TRANSFER, { guestName: "  " });
    assert.equal(writer.calls.length, 0);
    assert.equal(outcome.reason, "missing_name");
    assert.equal(outcome.created, false);
    assert.equal(rec.states.length, 0);
  }

  {
    const { outcome, writer, rec } = await confirm(TRANSFER, { availabilityBlocked: true });
    assert.equal(writer.calls.length, 0);
    assert.equal(outcome.reason, "unavailable");
    assert.doesNotMatch(outcome.reply ?? "", /berhasil dibuat/i);
    assert.match(outcome.reply ?? "", /belum saya catat/i);
    assert.equal(rec.states.length, 0, "kamar yang sudah ditandai tidak tersedia tidak mengubah state");
  }

  // Sebelum booking ada, pencocokan no_pending. Setelah satu booking, cocok dan lolos syarat catat otomatis.
  const before = matchProofToCandidates(TRANSFER, []);
  assert.equal(before.status, "no_pending_booking");
  const after = matchProofToCandidates(TRANSFER, [BOOKING]);
  assert.equal(after.status, "matched_full");
  assert.equal(after.booking_code, "PG-ISTY1");
  assert.equal(after.destination_ok, true);
  assert.equal(after.candidate_fit_count, 1);
  const eligible = evaluateAutoApplyEligibility(TRANSFER, after);
  assert.equal(eligible.eligible, true);
  assert.equal(eligible.kind, "full");
  const ambiguous = matchProofToCandidates(TRANSFER, [BOOKING, { ...BOOKING, bookingCode: "PG-LAIN" }]);
  assert.notEqual(evaluateAutoApplyEligibility(TRANSFER, ambiguous).eligible, true);
  const wrongDest = matchProofToCandidates(
    { ...TRANSFER, rekening_tujuan: "123", nama_penerima: "ORANG LAIN", raw_text: "Transfer Mandiri ke 123456 ORANG LAIN", bank_tujuan: "Mandiri" },
    [BOOKING],
  );
  assert.equal(wrongDest.destination_ok, false);
  assert.equal(evaluateAutoApplyEligibility(TRANSFER, { ...after, destination_ok: false }).eligible, false);

  // Handoff bukti saat konfirmasi tidak boleh memaksa IDLE.
  {
    const calls: any[] = [];
    const db = {
      rpc: async (name: string, args: any) => {
        calls.push({ name, args });
        return { data: null, error: null };
      },
    };
    await markHumanHandoff(db, PHONE, istyContext(), { state: "CONFIRMING_BOOKING" });
    assert.equal(calls[0].args.p_state, "CONFIRMING_BOOKING");
    assert.equal(calls[0].args.p_context.guestName, "Isty Yuliana");
    assert.equal(calls[0].args.p_context.handoff, true);
    assert.equal(calls[0].args.p_context.checkIn, CHECK_IN);
    await markHumanHandoff(db, PHONE, { guestName: "Isty Yuliana" });
    assert.equal(calls[1].args.p_state, "IDLE");
  }

  {
    const writes: any[] = [];
    const db: any = {
      from() {
        const b: any = {};
        for (const m of ["select", "eq", "limit", "order"]) b[m] = () => b;
        b.maybeSingle = async () => ({ data: { ai_paused_until: null }, error: null });
        b.update = () => {
          const u: any = { eq: () => Promise.resolve({ error: null }) };
          return u;
        };
        return b;
      },
      rpc: async (name: string, args: any) => {
        if (name === "get_active_booking_state") {
          return { data: { state: "CONFIRMING_BOOKING", context: istyContext() }, error: null };
        }
        if (name === "update_booking_state") writes.push(args);
        return { data: null, error: null };
      },
    };
    await triggerAdminHandoff(db, {
      phone: PHONE,
      threadId: "69239898-358f-4c85-947e-ef9c65f0a226",
      kind: "payment_proof",
      triggerMessage: PAYMENT_PROOF_PLACEHOLDER,
      guestName: "Isty Yuliana",
      context: istyContext(),
      notify: false,
      pauseMs: 0,
      preserveBookingState: true,
    }, {
      createTicket: async () => ({ id: "ticket-isty" }),
      notify: async () => {},
    });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].p_state, "CONFIRMING_BOOKING");
    assert.equal(writes[0].p_context.guestName, "Isty Yuliana");
    assert.equal(writes[0].p_context.quotedTotal, QUOTED);
    assert.notEqual(writes[0].p_state, "IDLE");
  }

  // Job media: buat booking dulu, baru cocokkan. Screenshot tidak memanggil konfirmasi.
  {
    const order: string[] = [];
    const meta = new Map<string, Record<string, unknown>>();
    const notices: PaymentProofStaffNotice[] = [];
    const applied: any[] = [];
    const deps: InboundMediaDeps = {
      download: async () => ({ ok: true, bytes: Uint8Array.from([1, 2, 3]), mime: "image/jpeg", size: 3 }),
      upload: async () => ({ ok: true }),
      readMetadata: async (id) => meta.get(id) ?? null,
      saveMetadata: async (id, patch) => {
        meta.set(id, { ...(meta.get(id) ?? {}), ...patch });
      },
      analyze: async () => ({
        ok: true,
        ocr: TRANSFER as any,
        match: matchProofToCandidates(TRANSFER, []),
      }),
      loadPaymentContext: async () => ({ awaiting: false, bookingRef: null, guestName: "Isty Yuliana" }),
      confirmAwaitingBooking: async () => {
        order.push("confirm");
        return {
          created: true,
          alreadyCreated: false,
          rematch: true,
          reply: "Terima kasih 🙏 Bukti transfernya sudah kami terima.\n\nPemesanan berhasil dibuat dengan kode PG-ISTY1.",
          bookingCode: "PG-ISTY1",
          reason: null,
          action: "proceed_confirm",
        };
      },
      rematch: async () => {
        order.push("rematch");
        return matchProofToCandidates(TRANSFER, [BOOKING]);
      },
      autoApply: async (input) => {
        order.push("autoApply");
        applied.push(input.result.match);
        return { status: "applied" };
      },
      claimNotice: async (notice) => {
        notices.push(notice);
        return "sent";
      },
    };
    const result = await processInboundMedia({
      phone: PHONE,
      guestName: "Isty Yuliana",
      messageId: "msg-isty",
      threadId: "69239898-358f-4c85-947e-ef9c65f0a226",
      sentAt: "2026-12-15T11:32:48.000Z",
      now: new Date("2026-12-15T11:32:56.000Z"),
      media: { mediaId: "media-isty", mediaType: "image", mimeType: "image/jpeg", fileName: null },
    }, deps);
    assert.equal(result.ocrStatus, "ok");
    assert.deepEqual(order, ["confirm", "rematch", "autoApply"]);
    assert.equal(applied[0].status, "matched_full");
    assert.equal(applied[0].booking_code, "PG-ISTY1");
    assert.equal(meta.get("msg-isty")?.payment_proof_guest_action, "proceed_confirm");
    assert.match(String(notices[0]?.message ?? ""), /PG-ISTY1|Cocok/);

    const shotOrder: string[] = [];
    await processInboundMedia({
      phone: PHONE,
      messageId: "msg-price",
      threadId: "69239898-358f-4c85-947e-ef9c65f0a226",
      sentAt: "2026-12-15T03:20:00.000Z",
      now: new Date("2026-12-15T03:21:00.000Z"),
      media: { mediaId: "media-price", mediaType: "image", mimeType: "image/jpeg", fileName: null },
    }, {
      ...deps,
      analyze: async () => ({ ok: true, ocr: PRICE_SCREENSHOT as any, match: matchProofToCandidates(PRICE_SCREENSHOT, []) }),
      confirmAwaitingBooking: async () => {
        shotOrder.push("confirm");
        throw new Error("screenshot harga tidak boleh membuat booking");
      },
    });
    assert.deepEqual(shotOrder, []);
    const shotAck = planPaymentProofGuestReply({
      body: PAYMENT_PROOF_PLACEHOLDER,
      mediaType: "image",
      paymentProofCandidate: true,
      ocrStatus: "ok",
      ocr: PRICE_SCREENSHOT,
      hasOpenBooking: false,
    });
    assert.equal(shotAck, null);
    assert.notEqual(shotAck, PAYMENT_PROOF_ACK_REPLY);
    assert.notEqual(shotAck, PAYMENT_PROOF_STAFF_CHECK_REPLY);
  }

  console.log("test-isty-payment-proof-confirm: OK");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
