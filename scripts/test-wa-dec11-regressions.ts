import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripUnrequestedPriceList } from "../src/services/wa-autoreply/reply-relevance";
import { buildWaitlistAcknowledgement, soldOutReplyWithWaitlist, WAITLIST_SOLD_OUT_NOTE } from "../src/services/guest-retention.service";
import { buildPropertyFaqReply, isCheckoutKeyTopic, isKeyReturnQuestion, KEY_RETURN_REPLY } from "../src/services/property-faq";
import { frontOfficeAgent } from "../src/ai/agents/front-office.agent";
import type { AgentContext } from "../src/ai/agents/types";
import { planGuestArrivalTurn } from "../src/services/wa-autoreply/arrival-time-request";
import { isGuestCompletedPaymentStatement, isGuestPaymentQuestion, COMPLETED_PAYMENT_PROOF_REQUEST, COMPLETED_PAYMENT_PROOF_RECEIVED, completedPaymentStatementReply } from "../src/ai/state-machine/booking-inline-answers";
import { planPaymentProofGuestReply, PAYMENT_PROOF_ACK_REPLY } from "../src/services/wa-inbound-media";
import { notifyStaffAction } from "../src/services/manager-notifier.service";
import { looksLikeBookingInquiry, looksLikeAvailabilityQuestion, shouldUseDeterministicAvailability } from "../src/services/wa-autoreply/message-parsers";
import { formatStayEcho } from "../src/lib/id-date";
import { soldOutMatchesOwnStay } from "../src/services/wa-autoreply/existing-booking-guard";
import { hasExplicitAvailabilityInquiry, isRoomServiceMessage, matchingAmenityLabels, planActiveRoomServiceRequest, planUnbookedAmenityReply } from "../src/services/wa-autoreply/room-service-request";

// Kunci saat check-out: satu jawaban tetap untuk early/late, tanpa jam atau biaya.
const keyReturnMessages = [
  "halo pak maaf ini saya mau check out kuncinya taruh mana ya?",
  "Kak ini dah mau Ceck out ...kunci nya di tinggal di pintu atau Gm kak ???",
  "kuncinya dikembalikan kemana kak?",
  "kunci ditaruh dimana ya kak",
  "mau checkout, kuncinya gimana?",
  "where should I leave the key?",
];
const keyIncident = keyReturnMessages[0] ?? "";
assert.equal(isCheckoutKeyTopic(keyIncident), true);
assert.equal(isCheckoutKeyTopic("kuncinya diambil di mana pas check in?"), false);
assert.equal(isCheckoutKeyTopic("kunci ditaruh dimana? ada kamar kosong?"), true);
assert.equal(looksLikeBookingInquiry(keyIncident), false);
assert.equal(shouldUseDeterministicAvailability(keyIncident), false);
assert.equal(isRoomServiceMessage(keyIncident), false);
assert.equal(planGuestArrivalTurn({ message: keyIncident, property: {} }).applies, false);
for (const mode of ["early", "late"] as const) {
  for (const message of keyReturnMessages) {
    assert.equal(isKeyReturnQuestion(message), true, `${mode}: ${message}`);
    const result = buildPropertyFaqReply({ message, mode, property: {}, greetingUsed: false });
    assert.equal(result?.intent, "faq_key_return", `${mode}: ${message}`);
    assert.equal(result?.reply, KEY_RETURN_REPLY, `${mode}: ${message}`);
    assert.doesNotMatch(result?.reply ?? "", /^Halo Kak|14:00|12:00|25\.000/i, `${mode}: ${message}`);
  }
  for (const message of [
    "kuncinya hilang kak",
    "kunci kamar patah",
    "kunci patah saat checkout, mau dikembalikan kemana?",
    "pintunya terkunci gak bisa masuk",
    "kuncinya diambil di mana pas check in?",
    "datang malam kunci gimana",
    "mau late check out jam 2, kuncinya gimana?",
  ]) {
    assert.notEqual(buildPropertyFaqReply({ message, mode, property: {} })?.intent, "faq_key_return", `${mode}: ${message}`);
  }
  for (const message of [
    "kuncinya diambil di mana pas check in?",
    "datang malam kunci gimana",
    "mau late check out jam 2, kuncinya gimana?",
    "kunci ditaruh dimana? ada kamar kosong?",
    "mau checkout, kuncinya gimana? harga kamar berapa?",
  ]) {
    assert.equal(buildPropertyFaqReply({ message, mode, property: {} }), null, `${mode}: ${message}`);
  }
  const checkoutTime = buildPropertyFaqReply({ message: "jam check out jam berapa?", mode, property: {} });
  assert.equal(checkoutTime?.intent, "policy_question", mode);
}

const keyReturnPrompt = frontOfficeAgent.buildSystemPrompt({
  property: { name: "Pomah Guesthouse" },
  rooms: [],
  sopText: "",
  today: "2026-12-12",
  intent: "general",
  lastMessage: keyReturnMessages[0],
} as unknown as AgentContext);
assert.ok(keyReturnPrompt.includes("KUNCI SAAT CHECK-OUT: kunci cukup dibiarkan menempel di pintu kamar; jangan minta diserahkan ke resepsionis."));

// Make up sebagai fasilitas bukan izin pengunjung; MUA datang tetap pengunjung.
for (const mode of ["early", "late"] as const) {
  for (const message of [
    "Mau tanya disana ada meja dan kursi untuk make up ga ya kak?",
    "Ada cermin dan colokan untuk makeup?", "Lampu untuk make up ada kak?",
  ]) assert.notEqual(buildPropertyFaqReply({ message, mode, property: {} })?.intent, "visitor_pickup_policy", message);
  for (const message of [
    "nanti ada MUA datang ke kamar buat make up boleh kak?",
    "perias masuk ke kamar boleh?", "tukang rias datang boleh kak?",
    "Keluarga datang menjemput sebelum checkout boleh kak?",
  ]) assert.equal(buildPropertyFaqReply({ message, mode, property: {} })?.intent, "visitor_pickup_policy", message);
}

const roomServiceMessages = [
  "Ini nanti meja kursi nya boleh minta tolong di taro kamar yg grand deluxe ga ya kak?",
  "Atau di kamar sudah ada?",
  "boleh minta bantal tambahan di kamar?",
];
for (const message of roomServiceMessages) {
  assert.equal(looksLikeBookingInquiry(message), false, message);
  assert.equal(looksLikeAvailabilityQuestion(message), false, message);
  assert.equal(shouldUseDeterministicAvailability(message), false, message);
  assert.equal(hasExplicitAvailabilityInquiry(message), false, message);
}
for (const item of ["meja", "kursi", "cermin", "bantal", "selimut", "guling", "handuk", "sajadah", "setrika", "hair dryer", "galon", "gelas", "colokan", "stop kontak", "kipas"]) {
  for (const verb of ["taruh", "taro", "taroh", "ditaruh", "sediakan", "siapkan", "minta tolong", "tambahan"]) {
    const message = `${verb} ${item} di kamar tanggal 12 ya kak`;
    assert.equal(isRoomServiceMessage(message), true, message);
    assert.equal(looksLikeBookingInquiry(message), false, message);
    assert.equal(shouldUseDeterministicAvailability(message), false, message);
    assert.equal(hasExplicitAvailabilityInquiry(message), false, message);
  }
}
for (const message of ["ada kamar kosong?", "kamar grand deluxe masih ada?", "harga kamar berapa"]) {
  assert.equal(looksLikeBookingInquiry(message), true, message);
  assert.equal(hasExplicitAvailabilityInquiry(message), true, message);
}
assert.equal(hasExplicitAvailabilityInquiry("kamar grand deluxe"), false);
assert.equal(hasExplicitAvailabilityInquiry("ada kamar kosong tanggal 12 dan boleh minta bantal?"), true);
const servicePlan = planActiveRoomServiceRequest({
  message: roomServiceMessages[0] ?? "", hasActiveBooking: true,
  guestName: "Yola", bookingCodes: ["PG-YOLA1"],
});
assert.ok(servicePlan);
assert.match(servicePlan.reply, /kami cek terlebih dahulu/i);
assert.doesNotMatch(servicePlan.reply, /penuh|daftar tunggu|pasti tersedia|sudah ditaruh/i);
assert.match(servicePlan.staffMessage, /Yola.*PG-YOLA1/);
assert.ok(servicePlan.staffMessage.includes(roomServiceMessages[0] ?? ""));
assert.equal(planActiveRoomServiceRequest({ message: "minta bantal", hasActiveBooking: false, bookingCodes: [] }), null);
assert.equal(planActiveRoomServiceRequest({ message: "ada kamar kosong?", hasActiveBooking: true, bookingCodes: ["PG-YOLA1"] }), null);

const withTable = [{ amenities: ["AC", "WiFi", "Meja rias"] }];
const quotedPlan = planActiveRoomServiceRequest({
  message: roomServiceMessages[0] ?? "",
  hasActiveBooking: true,
  guestName: "Yola",
  bookingCodes: ["PG-YOLA1"],
  rooms: withTable,
});
assert.ok(quotedPlan);
assert.match(quotedPlan.reply, /Meja rias/);
assert.match(quotedPlan.reply, /kami cek terlebih dahulu/i);
assert.doesNotMatch(quotedPlan.reply, /setrika|penuh|daftar tunggu|sudah ditaruh|pasti tersedia/i);
assert.deepEqual(matchingAmenityLabels(roomServiceMessages[0] ?? "", [{ amenities: ["AC", "WiFi"] }]), []);
const unbookedKnown = planUnbookedAmenityReply(roomServiceMessages[0] ?? "", withTable);
assert.match(unbookedKnown ?? "", /Meja rias/);
assert.doesNotMatch(unbookedKnown ?? "", /penuh|daftar tunggu|tamu tambahan/i);
const unbookedUnknown = planUnbookedAmenityReply("Mau tanya disana ada meja dan kursi untuk make up ga ya kak?", [{ amenities: ["AC"] }]);
assert.match(unbookedUnknown ?? "", /teruskan ke admin/i);
assert.doesNotMatch(unbookedUnknown ?? "", /ada meja dan kursi|tamu tambahan|penuh/i);
assert.equal(planUnbookedAmenityReply("ada hair dryer ga kak?", withTable), null);
assert.equal(isRoomServiceMessage("nanti ada MUA datang ke kamar buat make up boleh kak?"), false);

const ownEcho = formatStayEcho("2026-12-11", "2026-12-12");
assert.equal(ownEcho, "Jumat–Sabtu, 11–12 Desember 2026");
const ownSoldOut = soldOutReplyWithWaitlist(ownEcho);
assert.equal(soldOutMatchesOwnStay(ownSoldOut, [{ checkIn: "2026-12-11", checkOut: "2026-12-12" }]), true);
assert.equal(soldOutMatchesOwnStay(ownSoldOut, [{ checkIn: "2026-12-20", checkOut: "2026-12-21" }]), false);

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
// 22 Des 2026: "Ini sudah aku tf kak" setelah lampiran bukti tidak boleh meminta bukti lagi.
assert.equal(isGuestCompletedPaymentStatement("Ini sudah aku tf kak"), true);
assert.equal(completedPaymentStatementReply(false), COMPLETED_PAYMENT_PROOF_REQUEST);
assert.equal(completedPaymentStatementReply(true), COMPLETED_PAYMENT_PROOF_RECEIVED);
assert.match(COMPLETED_PAYMENT_PROOF_RECEIVED, /sudah kami terima/);
assert.doesNotMatch(COMPLETED_PAYMENT_PROOF_RECEIVED, /boleh dikirim|kirim(?:kan)? foto|terverifikasi|lunas/i);
assert.match(COMPLETED_PAYMENT_PROOF_REQUEST, /foto bukti transfer/);
assert.doesNotMatch(COMPLETED_PAYMENT_PROOF_REQUEST, /sudah (?:terverifikasi|diterima)|50%|lunas/i);
assert.equal(
  planPaymentProofGuestReply({ body: "sudah transfer dp kak", mediaType: "image", mimeType: "image/jpeg", staffSilenceActive: false }),
  null,
  "lampiran tanpa OCR tidak langsung diakui sebagai bukti transfer",
);
assert.equal(
  planPaymentProofGuestReply({
    body: "sudah transfer dp kak",
    mediaType: "image",
    mimeType: "image/jpeg",
    staffSilenceActive: false,
    ocrStatus: "ok",
    hasOpenBooking: true,
    ocr: {
      nominal: 250_000,
      bank_tujuan: "BCA",
      nama_penerima: "FAIZAL ABDURACHMAN",
      rekening_tujuan: "0095584379",
      nomor_referensi: "REF250001",
      raw_text: "Transfer berhasil BCA 0095584379 FAIZAL ABDURACHMAN",
    },
  }),
  PAYMENT_PROOF_ACK_REPLY,
  "setelah OCR dan booking terbuka, lampiran tetap memakai alur bukti yang sudah ada",
);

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
  assert.equal(await notifyStaffAction(fakeDb as unknown as Parameters<typeof notifyStaffAction>[0], {
    dedupeKey: "room-service:fake-thread:fake-entry",
    message: servicePlan.staffMessage, url: "/admin/whatsapp",
  }), true);
  assert.equal(pushes.length, 2);
  assert.equal(notificationRows.length, 2);
  assert.equal(notificationRows[1]?.["channel"], "push");
  assert.equal(notificationRows[1]?.["message"], servicePlan.staffMessage);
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
assert.match(service, /if \(!hasExplicitAvailabilityInquiry\(params.message\)\) return null/g);
assert.equal(service.match(/if \(!hasExplicitAvailabilityInquiry\(params.message\)\) return null/g)?.length, 2);
assert.match(service, /isRoomServiceMessage\(lastMessage\) \|\| bookingActive/);
assert.match(service, /activeBookingContext = \[activeBookingContext, roomServicePlan.instructions\]/);
assert.match(service, /if \(roomServicePlan\) finalReply = roomServicePlan.reply/);
assert.match(service, /lastMessage\.length <= 220 && !isCheckoutKeyTopic\(lastMessage\)/);
// Tamu yang baru tiba menanyakan tempat mengambil kunci: bukan instruksi check-out.
for (const mode of ["early", "late"] as const) {
  for (const message of ["ambil kuncinya di mana kak?", "ambil kunci dimana kak?", "kuncinya di mana ya?", "kuncinya dimana kak", "where do I get the key?"]) {
    assert.equal(isCheckoutKeyTopic(message), false, `${mode}: ${message}`);
    assert.equal(isKeyReturnQuestion(message), false, `${mode}: ${message}`);
    assert.notEqual(buildPropertyFaqReply({ message, mode, property: {} })?.intent, "faq_key_return", `${mode}: ${message}`);
  }
}
process.stdout.write("✓ Regresi 11–12 Desember: bug 1–5, kunci check-out, layanan booking Yola, dan push staf tiruan lulus\n");