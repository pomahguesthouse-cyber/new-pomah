/**
 * Regresi thread 5609d945-e983-4606-885e-b8c097946c80 (11 Des 2026, WIB).
 *
 * 09:28 "untuk sabtu tanggal 12 juga penuh ya kak?"
 *       bot menjanjikan daftar kamar, body tersimpan tanpa baris (187 karakter).
 * 09:40 "boleh kakk" → 09:41 daftar lagi kosong (186).
 * 09:42 "pilihannya apa kak? kok ga adaa kak" → kosong lagi (183).
 * 09:43 staf inbox: "AI nya sedang perbaikan".
 * 09:50 bot masih mengirim "berikut pilihan kamar yang tersedia:" (179).
 * 09:52 webhook skip:auto_reply_disabled.
 *
 * Harga di fixture ini adalah hasil tool (kalender / harga dasar), bukan angka
 * yang diketik di balasan.
 */
import assert from "node:assert/strict";
import {
  looksLikeBookingInquiry,
  parseAvailabilityDateRange,
  shouldUseDeterministicAvailability,
} from "../src/services/wa-autoreply/message-parsers";
import { hasExplicitAvailabilityInquiry } from "../src/services/wa-autoreply/room-service-request";
import {
  formatAvailabilityReply,
} from "../src/services/wa-autoreply/availability-formatters";
import { stripUnrequestedPriceList } from "../src/services/wa-autoreply/reply-relevance";
import {
  replaceEmptyRoomListPromise,
  replyPromisesRoomListWithoutItems,
} from "../src/services/wa-autoreply/empty-room-list-guard";
import {
  isStaffOutboundMetadata,
  shouldSuppressGuestSendForStaffPause,
  staffSilenceUntil,
  STAFF_REPLY_SILENCE_MS,
} from "../src/services/wa-autoreply/staff-silence";
import { buildAdminHandoffGuestReply } from "../src/services/wa-autoreply/admin-handoff";

const NOW = new Date("2026-12-11T02:28:00.000Z"); // 11 Des 2026 09:28 WIB
const TODAY = "2026-12-11";
const ASK = "untuk sabtu tanggal 12 juga penuh ya kak?";
const YES = "boleh kakk";
const WHICH = "pilihannya apa kak? kok ga adaa kak";

const STORED = [
  "Ternyata untuk hari Sabtu, 12 Desember 2026, masih tersedia kamar kok Kak. Berikut pilihan kamar yang bisa Kakak pesan untuk 1 malam:\n\nMau saya bantu bookingkan salah satu kamarnya, Kak?",
  "Untuk Sabtu, 12 Desember 2026, kamarnya masih ada kok Kak. berikut pilihan kamar yang masih tersedia:\n\nMau saya bantu bookingkan, Kak?",
  "Baik Kak, berikut pilihan kamar yang bisa Kakak pesan:\n\nMau yang mana, Kak?",
  "Berikut pilihan kamar yang tersedia:",
];

assert.equal(shouldUseDeterministicAvailability(ASK), true, "juga penuh + tanggal harus jalur deterministik");
assert.equal(hasExplicitAvailabilityInquiry(ASK), true);
assert.equal(looksLikeBookingInquiry(ASK), true);
const range = parseAvailabilityDateRange(ASK, TODAY, NOW);
assert.deepEqual(range, { checkIn: "2026-12-12", checkOut: "2026-12-13" });

assert.equal(shouldUseDeterministicAvailability(WHICH), false, "tanpa tanggal, daftar ulang lewat slot");
assert.equal(looksLikeBookingInquiry(WHICH), true);
assert.equal(hasExplicitAvailabilityInquiry(WHICH), true);
assert.equal(shouldUseDeterministicAvailability(YES), false);
assert.equal(looksLikeBookingInquiry(YES), false);

const previouslyFull = JSON.stringify({
  periode: "11 Desember 2026",
  kamar: [
    { nama: "Deluxe", kamar_tersedia: 0, harga_per_malam: 275000, tidak_tersedia: true },
    { nama: "Family Room 222", kamar_tersedia: 0, harga_per_malam: 500000, tidak_tersedia: true },
  ],
});
const saturdayOpen = JSON.stringify({
  periode: "12 Desember 2026",
  kamar: [
    { nama: "Deluxe", kamar_tersedia: 2, harga_per_malam: 275000, nightly_rate: 275000, total_rate: 275000, malam: 1, tidak_tersedia: false },
    { nama: "Family Room 222", kamar_tersedia: 1, harga_per_malam: 500000, nightly_rate: 500000, total_rate: 500000, malam: 1, tidak_tersedia: false },
  ],
});

const fullReply = formatAvailabilityReply(previouslyFull);
assert.ok(fullReply);
assert.equal(fullReply.intent, "deterministic_availability_full");
assert.equal(replyPromisesRoomListWithoutItems(fullReply.reply), false);

const openReply = formatAvailabilityReply(saturdayOpen);
assert.ok(openReply);
assert.match(openReply.reply, /Deluxe: 2 kamar tersedia, Rp275\.000\/malam/);
assert.match(openReply.reply, /Family Room 222: 1 kamar tersedia, Rp500\.000\/malam/);
assert.equal(replyPromisesRoomListWithoutItems(openReply.reply), false, "daftar terisi bukan janji kosong");

const withLines =
  "Ternyata untuk hari Sabtu, 12 Desember 2026, masih tersedia kamar kok Kak. Berikut pilihan kamar yang bisa Kakak pesan untuk 1 malam\n" +
  "- Deluxe: Rp275.000/malam\n- Family Room 222: Rp500.000/malam\n\nMau saya bantu bookingkan salah satu kamarnya, Kak?";
for (const inbound of [ASK, YES, WHICH, "Ditunggu ya kk"]) {
  assert.equal(stripUnrequestedPriceList(withLines, inbound), withLines, inbound);
}

for (const body of STORED) {
  assert.ok(body.length < 220, `body produksi pendek: ${body.length}`);
  assert.equal(replyPromisesRoomListWithoutItems(body), true, body);
  assert.doesNotMatch(body, /Rp\s?[\d.]/);
  const repaired = replaceEmptyRoomListPromise(body, openReply.reply);
  assert.equal(repaired.handoff, false);
  assert.match(repaired.reply, /Rp275\.000\/malam/);
  assert.match(repaired.reply, /Rp500\.000\/malam/);
  assert.equal(replyPromisesRoomListWithoutItems(repaired.reply), false);
}

const unknown = replaceEmptyRoomListPromise(STORED[0]!, null);
assert.equal(unknown.handoff, true);
assert.equal(unknown.reply, buildAdminHandoffGuestReply("unknown_answer"));
assert.equal(replyPromisesRoomListWithoutItems(unknown.reply), false);
assert.match(unknown.reply, /admin Pomah Guesthouse/);

const soldInstead = replaceEmptyRoomListPromise(STORED[3]!, fullReply.reply);
assert.equal(soldInstead.handoff, false);
assert.match(soldInstead.reply, /penuh/);
assert.equal(replyPromisesRoomListWithoutItems(soldInstead.reply), false);

const staffAt = "2026-12-11T02:43:00.000Z";
const sendAt = Date.parse("2026-12-11T02:50:00.000Z");
const adminInbox = { is_manual_admin: true, source: "admin_inbox", send_status: "sent" };
assert.equal(isStaffOutboundMetadata(adminInbox), true);
assert.equal(isStaffOutboundMetadata({ agent: "front-office", agent_key: "front-office", source: "autoreply" }), false);
const silence = staffSilenceUntil(
  [{ direction: "out", sent_at: staffAt, metadata: adminInbox, body: "AI nya sedang perbaikan" }],
  sendAt,
);
assert.equal(silence, new Date(Date.parse(staffAt) + STAFF_REPLY_SILENCE_MS).toISOString());
assert.equal(
  shouldSuppressGuestSendForStaffPause({ aiPausedUntil: silence, now: sendAt }),
  true,
  "09:50 harus batal karena jeda staf 09:43 masih berjalan",
);
assert.equal(
  shouldSuppressGuestSendForStaffPause({
    aiPausedUntil: silence,
    now: sendAt,
    handoffSentenceThisTurn: true,
  }),
  false,
  "kalimat handoff giliran ini tetap boleh",
);
assert.equal(
  shouldSuppressGuestSendForStaffPause({
    aiPausedUntil: silence,
    now: sendAt,
    handoffSentenceThisTurn: true,
    staffSpokeDuringTurn: true,
  }),
  true,
  "staf yang sudah berbicara di tengah giliran membungkam juga kalimat handoff",
);

console.log("✓ thread 11 Des: daftar kamar kosong dan jeda staf 09:50");
