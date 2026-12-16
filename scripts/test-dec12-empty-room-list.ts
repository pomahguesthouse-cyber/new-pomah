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
  parseAutoPauseMinutes,
  resolveStaffSilenceMs,
  shouldSuppressGuestSendForStaffPause,
  effectivePauseForTurn,
  staffSilenceMsFromMinutes,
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

const ONE_GUEST = "1 orang si kak, kalo adanya yang untuk 2 orang gapapa";
const PRICE_LINE_RE = /^\s*(?:[•\-*]|\d+[.)])\s*[^:\n]{2,40}:\s*Rp\s?[\d.]+/i;
function legacyStripPriceLines(reply: string): string {
  const lines = reply.split("\n");
  const drop = new Set(lines.map((line, i) => (PRICE_LINE_RE.test(line) ? i : -1)).filter((i) => i >= 0));
  return lines.filter((_, i) => !drop.has(i)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const listed =
  "Ternyata untuk hari Sabtu, 12 Desember 2026, masih tersedia kamar kok Kak.\n\n" +
  "Berikut pilihan kamar yang bisa Kakak pesan untuk 1 malam:\n" +
  "- Deluxe: Rp275.000/malam\n- Single: Rp175.000/malam\n- Family Room 222: Rp500.000/malam\n\n" +
  "Mau saya bantu bookingkan salah satu kamarnya, Kak?";
const blankWhereListWas = legacyStripPriceLines(listed);
assert.match(blankWhereListWas, /1 malam:\n\nMau saya bantu bookingkan/);
assert.doesNotMatch(blankWhereListWas, /Rp|Deluxe|Single/);
assert.equal(stripUnrequestedPriceList(listed, ASK), listed);
assert.equal(stripUnrequestedPriceList(listed, YES), listed);
assert.equal(stripUnrequestedPriceList(listed, WHICH), listed);
assert.equal(stripUnrequestedPriceList(listed, ONE_GUEST), listed);

const adminInbox = { is_manual_admin: true, source: "admin_inbox", send_status: "sent" };
assert.equal(isStaffOutboundMetadata(adminInbox), true);
assert.equal(isStaffOutboundMetadata({ agent: "front-office", agent_key: "front-office", source: "autoreply" }), false);
const staffRows = [
  { direction: "out", sent_at: "2026-12-11T02:43:08.000Z", metadata: adminInbox, body: "moho ditunggu kak" },
  { direction: "out", sent_at: "2026-12-11T02:43:17.000Z", metadata: adminInbox, body: "AI nya sedang perbaikan" },
  { direction: "out", sent_at: "2026-12-11T02:44:19.000Z", metadata: adminInbox, body: "kakak rencana berapq orang" },
];
const guestAt = Date.parse("2026-12-11T02:49:44.000Z");
assert.equal(
  staffSilenceUntil(staffRows, guestAt, 60_000),
  null,
  "jendela 1 menit sudah lewat pada 02:49:44",
);
const oneMinutePause = new Date(Date.parse("2026-12-11T02:44:19.000Z") + 60_000).toISOString();
assert.ok(Date.parse(oneMinutePause) < guestAt, "ai_paused_until +1 menit sudah lewat, enqueue tidak tertahan");
assert.equal(shouldSuppressGuestSendForStaffPause({ aiPausedUntil: oneMinutePause, now: guestAt }), false);
assert.equal(parseAutoPauseMinutes(1), 1);
assert.equal(staffSilenceMsFromMinutes(1), STAFF_REPLY_SILENCE_MS);
const fakeDb = {
  from: () => ({
    select: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { ai_lab_config: { humanTakeover: { autoPauseMinutes: 1 } } } }) }) }) }),
  }),
};
assert.equal(await resolveStaffSilenceMs(fakeDb), STAFF_REPLY_SILENCE_MS);
const held = staffSilenceUntil(staffRows, guestAt, STAFF_REPLY_SILENCE_MS);
assert.equal(held, new Date(Date.parse("2026-12-11T02:44:19.000Z") + STAFF_REPLY_SILENCE_MS).toISOString());
assert.ok(held && Date.parse(held) > guestAt);
assert.equal(shouldSuppressGuestSendForStaffPause({ aiPausedUntil: held, now: guestAt }), true);
assert.equal(
  shouldSuppressGuestSendForStaffPause({
    aiPausedUntil: held,
    now: guestAt,
    handoffSentenceThisTurn: true,
  }),
  false,
  "kalimat handoff giliran ini tetap boleh",
);
assert.equal(
  shouldSuppressGuestSendForStaffPause({
    aiPausedUntil: held,
    now: guestAt,
    handoffSentenceThisTurn: true,
    staffSpokeDuringTurn: true,
  }),
  true,
  "staf yang sudah berbicara di tengah giliran membungkam juga kalimat handoff",
);

// Konfirmasi booking yang dilewatkan dari jeda staf tidak dibatalkan jeda yang sama.
assert.equal(effectivePauseForTurn(held, null), held, "tanpa bypass, jeda tetap berlaku");
assert.equal(effectivePauseForTurn(held, held), null, "jeda staf yang sudah dilewati tidak menahan lagi");
const staffSendPause = new Date(Date.parse(held!) + 20_000).toISOString();
assert.equal(effectivePauseForTurn(staffSendPause, held), null, "selisih jam kirim inbox masih jeda yang sama");
assert.equal(
  shouldSuppressGuestSendForStaffPause({ aiPausedUntil: effectivePauseForTurn(staffSendPause, held), now: guestAt }),
  false,
  "balasan konfirmasi booking tetap terkirim",
);
const handoffPause = new Date(Date.parse(held!) + 5 * 60 * 60 * 1000).toISOString();
assert.equal(effectivePauseForTurn(handoffPause, held), handoffPause, "jeda serah-terima admin tetap berlaku");
assert.equal(
  shouldSuppressGuestSendForStaffPause({
    aiPausedUntil: effectivePauseForTurn(held, held),
    now: guestAt,
    staffSpokeDuringTurn: true,
  }),
  true,
  "staf yang menulis di tengah giliran tetap membatalkan",
);
console.log("✓ thread 11 Des: daftar kamar kosong dan jeda staf 09:50");
