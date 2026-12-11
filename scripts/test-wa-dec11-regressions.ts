import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripUnrequestedPriceList } from "../src/services/wa-autoreply/reply-relevance";
import { buildWaitlistAcknowledgement, soldOutReplyWithWaitlist, WAITLIST_SOLD_OUT_NOTE } from "../src/services/guest-retention.service";
import { buildPropertyFaqReply } from "../src/services/property-faq";
import { isGuestCompletedPaymentStatement, isGuestPaymentQuestion, COMPLETED_PAYMENT_PROOF_REQUEST } from "../src/ai/state-machine/booking-inline-answers";
import { planPaymentProofGuestReply, PAYMENT_PROOF_ACK_REPLY } from "../src/services/wa-inbound-media";
import { notifyStaffAction } from "../src/services/manager-notifier.service";

// Daftar kamar tidak boleh hilang setelah hasil ketersediaan.
const roomList = "Masih tersedia kamar Kak.\n\nBerikut pilihan kamar yang bisa Kakak pesan untuk 1 malam:\n\n- Single: Rp150.000/malam\n- Deluxe: Rp230.000/malam\n- Grand Deluxe: Rp300.000/malam\n\nMau saya bantu bookingkan?";
for (const inbound of [
  "untuk sabtu tanggal 12 juga penuh ya kak?", "Kak untuk 11 12 udh penuh ya",
  "full ya?", "ready?", "masih ada?", "sisa?", "avail?", "Sabtu", "tanggal 12", "tgl 12", "besok",
]) assert.equal(stripUnrequestedPriceList(roomList, inbound), roomList, inbound);
for (const tool of ["check_room_availability", "Room Availability"]) {
  assert.equal(stripUnrequestedPriceList(roomList, "iya kak", [tool]), roomList, tool);
}
assert.equal(stripUnrequestedPriceList(roomList, "Ditunggu ya kk"), roomList, "pengantar pilihan kamar tidak boleh kosong");
const unsolicited = "Ini daftar harga kamar:\n\n- Single: Rp150.000\n- Deluxe: Rp230.000\n- Grand Deluxe: Rp300.000\n\nDapur bersama tersedia Kak.";
assert.equal(stripUnrequestedPriceList(unsolicited, "Ditunggu ya kk"), "Dapur bersama tersedia Kak.");
assert.equal(stripUnrequestedPriceList(unsolicited, "Ditunggu ya kk", ["sop-knowledge"]), "Dapur bersama tersedia Kak.");

// Persetujuan daftar tunggu tidak boleh menarik janji bot atau mengganti tanggal.
const waitlistHistory = [
  { direction: "in", body: "tanggal 12 penuh kak?" },
  { direction: "out", body: soldOutReplyWithWaitlist("12–13 Desember 2026") },
  { direction: "in", body: "baik kak, kabari ya kak ehhe" },
];
assert.ok(waitlistHistory[1]?.body.includes(WAITLIST_SOLD_OUT_NOTE));
const acknowledgement = buildWaitlistAcknowledgement(waitlistHistory);
assert.ok(acknowledgement);
assert.doesNotMatch(acknowledgement, /belum bisa mengabari|tidak punya/i);
assert.match(acknowledgement, /sudah tercatat.*tanggal tersebut/i);
assert.match(acknowledgement, /kabari lewat chat ini.*bila ada kamar kosong/i);
for (const message of ["iya kak", "baik kak", "tolong kabari ya kak", "ditunggu ya kk"]) {
  assert.ok(buildWaitlistAcknowledgement([...waitlistHistory.slice(0, 2), { direction: "in", body: message }]), message);
}
for (const message of ["tidak usah kak", "kabari untuk tanggal 14 ya", "baik kak tapi harga berapa?", "halo kak"]) {
  assert.equal(buildWaitlistAcknowledgement([...waitlistHistory.slice(0, 2), { direction: "in", body: message }]), null, message);
}
assert.equal(buildWaitlistAcknowledgement([{ direction: "out", body: "Kami cek kamar dulu." }, waitlistHistory[2] ?? { direction: "in", body: "baik kak" }]), null);
assert.equal(buildWaitlistAcknowledgement([...waitlistHistory.slice(0, 2), { direction: "out", body: "Kamar untuk tanggal lain masih tersedia." }, { direction: "in", body: "kabari ya kak" }]), null);

// Pernyataan DP harus menuju Finance, bukan FAQ kebijakan.
for (const message of ["Oke kak td aku udh dp", "sudah transfer dp kak", "udah bayar dp ya kak"]) {
  assert.equal(isGuestCompletedPaymentStatement(message), true, message);
  assert.equal(isGuestPaymentQuestion(message), false, message);
  for (const mode of ["early", "late"] as const) {
    assert.equal(buildPropertyFaqReply({ message, mode, property: {} }), null, `${mode}: ${message}`);
  }
  assert.equal(planPaymentProofGuestReply({ body: message, staffSilenceActive: false }), null, "tanpa lampiran tidak boleh mengakui bukti diterima");
}
for (const message of ["bisa dp dulu kak?", "harus fullpay atau dp?", "berapa dp kak?", "sudah transfer dp, bisa minta rekening pelunasan?"]) {
  assert.equal(isGuestCompletedPaymentStatement(message), false, message);
  assert.equal(isGuestPaymentQuestion(message), true, message);
  assert.equal(buildPropertyFaqReply({ message, mode: "early", property: {} })?.intent, "faq_payment_policy", message);
}
for (const message of ["belum bayar dp kak", "tadi belum transfer", "nanti aku bayar dp", "sudah makan kak"]) {
  assert.equal(isGuestCompletedPaymentStatement(message), false, message);
}
assert.match(COMPLETED_PAYMENT_PROOF_REQUEST, /foto bukti transfer/);
assert.doesNotMatch(COMPLETED_PAYMENT_PROOF_REQUEST, /sudah (?:terverifikasi|diterima)|50%|lunas/i);
assert.equal(planPaymentProofGuestReply({ body: "sudah transfer dp kak", mediaType: "image", mimeType: "image/jpeg", staffSilenceActive: false }), PAYMENT_PROOF_ACK_REPLY, "lampiran tetap memakai alur bukti yang sudah ada");

// Notifier asli dengan penyimpanan tiruan: push saja, termasuk bila saklar WA aktif.
const notificationRows: Record<string, unknown>[] = [];
const pushes: Record<string, unknown>[] = [];
const fakeDb = {
  from: (table: string) => {
    assert.equal(table, "notification_logs");
    const builder = {
      insert: (row: Record<string, unknown>) => {
        notificationRows.push(row);
        return builder;
      },
      select: () => builder,
      single: async () => ({ data: { id: "fake-notification" }, error: null }),
    };
    return builder;
  },
  rpc: async (name: string, args: Record<string, unknown>) => {
    assert.equal(name, "enqueue_staff_push");
    pushes.push(args);
    return { data: null, error: null };
  },
};
const originalFetch = globalThis.fetch;
const originalStaffWa = process.env["STAFF_ALERT_WHATSAPP"];
globalThis.fetch = async () => { throw new Error("Tes tidak boleh mengirim WA atau mengakses jaringan"); };
process.env["STAFF_ALERT_WHATSAPP"] = "on";
try {
  assert.equal(await notifyStaffAction(fakeDb as unknown as Parameters<typeof notifyStaffAction>[0], {
    dedupeKey: "payment-statement:fake-thread:fake-entry",
    message: "Tamu menyatakan sudah membayar DP. Bukti transfer diminta; pembayaran belum diverifikasi.",
    url: "/admin/whatsapp",
  }), true);
  assert.equal(pushes.length, 1);
  assert.equal(notificationRows.length, 1);
  assert.equal(notificationRows[0]?.["channel"], "push");
} finally {
  globalThis.fetch = originalFetch;
  if (originalStaffWa === undefined) delete process.env["STAFF_ALERT_WHATSAPP"];
  else process.env["STAFF_ALERT_WHATSAPP"] = originalStaffWa;
}

// Sambungan produksi harus menjalankan tiga guard sebelum FAQ/LLM.
const service = readFileSync(new URL("../src/services/wa-autoreply.service.ts", import.meta.url), "utf8");
assert.ok(service.indexOf("isGuestCompletedPaymentStatement(lastMessage)") < service.indexOf("const fastFaq = buildPropertyFaqReply"));
assert.ok(service.indexOf("buildWaitlistAcknowledgement(rollingMessages)") < service.indexOf("const fastFaq = buildPropertyFaqReply"));
assert.match(service, /stripUnrequestedPriceList\([^;]+orchResult\?\.toolsUsed/s);
assert.match(service, /agentKey: "finance", intent: "payment"/);
process.stdout.write("✓ Regresi 11 Desember: daftar kamar, daftar tunggu, pernyataan DP, dan push staf lulus\n");