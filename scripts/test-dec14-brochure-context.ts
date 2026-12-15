/**
 * 14 Des 2026, tamu 6282134166676.
 * "Kami ber 6 … april tgl 16" sudah dijawab dengan pilihan kamar, lalu
 * "Saya mau lihat foto nya dulu" tidak boleh menanya jumlah tamu lagi,
 * dan "Ya" setelah brosur tidak boleh mengirim foto / cek tanggal ulang.
 *
 * Jalur status "outbound wamid … belum tersimpan" hanya menunda status Meta.
 * Ia tidak menulis slot percakapan.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseGuestCountFollowup } from "../src/services/wa-autoreply/message-parsers";
import {
  MEDIA_AFFIRM_AFTER_LISTED_OPTIONS,
  MEDIA_FAST_PATH_PHOTO_BROCHURE_REPLY,
  adaptMediaSlotQuestion,
  mediaSlotsFromContext,
  planAffirmationAfterDeliveredMedia,
  planMediaFastPath,
} from "../src/services/wa-autoreply/media-fast-path";
import { isMediaOfferAcceptance } from "../src/services/wa-autoreply/offer-acceptance";
import { photoOfferAcceptanceText } from "../src/services/room-comparison";
import {
  isStaffOutboundMetadata,
  staffSilenceUntil,
  STAFF_REPLY_SILENCE_MS,
} from "../src/services/wa-autoreply/staff-silence";

const today = "2026-12-14";
const party = "Kami ber 6, tapi utk bulan april tgl 16 utk 1 malam";
const photoAsk = "Saya mau lihat foto nya dulu";
const listed =
  "Untuk menginap 1 malam pada 16–17 April 2027 bagi 6 tamu, kamarnya tersedia.\n\nBerikut pilihan yang pas untuk rombongan Kakak:\n\n1. Family Suite 100";
const rooms = [{ name: "Family Suite 100", hero_image_url: "https://example.test/family.jpg" }];

assert.deepEqual(parseGuestCountFollowup(party), { adults: 6, children: 0, total: 6 });
assert.equal(parseGuestCountFollowup("ber 2 malam"), null);
assert.equal(parseGuestCountFollowup("tgl 16 utk 1 malam"), null);

const fromText = mediaSlotsFromContext({
  slots: {},
  summary: null,
  recentInbound: [party, photoAsk],
  recentOutbound: [listed],
  today,
});
assert.equal(fromText.hasGuests, true, "ber 6 tetap terbaca tanpa slot");
assert.equal(fromText.hasDates, true, "16 April tetap terbaca dari pesan");
assert.equal(fromText.availabilityAlreadyShown, true);

const fromPartial = mediaSlotsFromContext({
  slots: { partialAdults: 6, partialChildren: 0, checkIn: "2027-04-16", checkOut: "2027-04-17" },
  summary: null,
  recentInbound: [photoAsk],
  recentOutbound: [listed],
  today,
});
assert.equal(fromPartial.hasGuests, true, "partialAdults adalah jumlah tamu yang tersimpan");
assert.equal(fromPartial.hasDates, true);

const plan = planMediaFastPath([{ direction: "in", body: photoAsk }], rooms);
assert.equal(plan?.kind, "brochure");
const raw = plan && plan.kind === "brochure" ? plan.reply : "";
assert.equal(raw, MEDIA_FAST_PATH_PHOTO_BROCHURE_REPLY);
const adapted = adaptMediaSlotQuestion(raw, fromText);
assert.doesNotMatch(adapted, /berapa orang/i, adapted);
assert.doesNotMatch(adapted, /cek kamarnya untuk tanggal/i, adapted);
assert.match(adapted, /pilihan kamar yang tadi/);
assert.match(adapted, /brosur kamar kami/);

const history = [
  { direction: "in", body: party },
  { direction: "out", body: listed },
  { direction: "in", body: photoAsk },
  { direction: "out", body: "Brosur Pomah Guesthouse 📄" },
  { direction: "out", body: adapted },
  { direction: "out", body: "untuk wisuda Unnes ya Kak" },
  { direction: "in", body: "Ya" },
];
assert.equal(
  photoOfferAcceptanceText([
    { direction: "out", body: adapted },
    { direction: "in", body: "Ya" },
  ]),
  null,
  "kalimat foto di brosur lalu pertanyaan lain bukan tawaran foto",
);
assert.equal(photoOfferAcceptanceText(history), null, "teks brosur bukan tawaran foto baru");
assert.equal(isMediaOfferAcceptance(history), false);
const follow = planAffirmationAfterDeliveredMedia({
  message: "Ya",
  messages: history,
  explicitMediaOffer: false,
});
assert.equal(follow, MEDIA_AFFIRM_AFTER_LISTED_OPTIONS);
assert.doesNotMatch(follow ?? "", /berapa orang|cek kamarnya|Ini foto kamarnya/i);

const offer = "Mau saya kirimkan foto Family Room 222, Kak?";
assert.equal(
  photoOfferAcceptanceText([
    { direction: "out", body: offer },
    { direction: "in", body: "Ya" },
  ]),
  offer,
);
assert.equal(
  planAffirmationAfterDeliveredMedia({
    message: "Ya",
    messages: [
      { direction: "out", body: offer },
      { direction: "in", body: "Ya" },
    ],
    explicitMediaOffer: true,
  }),
  null,
  "tawaran foto yang eksplisit tidak ditelan",
);

const nameAsk = [
  ...history.slice(0, -1),
  { direction: "out", body: "Boleh dibantu nama lengkap Kakak?" },
  { direction: "in", body: "Ya" },
];
assert.equal(
  planAffirmationAfterDeliveredMedia({ message: "Ya", messages: nameAsk, explicitMediaOffer: false }),
  null,
  "Ya atas pertanyaan nama bukan ulang brosur",
);

const staffAt = Date.parse("2026-12-14T11:00:34.454Z");
const yaAt = Date.parse("2026-12-14T11:02:49.096Z");
const staffMeta = { is_manual_admin: true, source: "admin_inbox", send_status: "sent" };
assert.equal(isStaffOutboundMetadata(staffMeta), true);
assert.ok(
  staffSilenceUntil(
    [{ direction: "out", sent_at: new Date(staffAt).toISOString(), metadata: staffMeta, body: "untuk wisuda Unnes ya Kak" }],
    yaAt,
    STAFF_REPLY_SILENCE_MS,
  ),
  "tanpa pelepasan, balasan inbox menahan bot 60 menit",
);
const released = staffSilenceUntil(
  [{
    direction: "out",
    sent_at: new Date(staffAt).toISOString(),
    metadata: { ...staffMeta, silence_released_at: "2026-12-14T11:02:09.509Z" },
    body: "untuk wisuda Unnes ya Kak",
  }],
  yaAt,
  STAFF_REPLY_SILENCE_MS,
);
assert.equal(released, null, "Kembalikan ke AI melepas jeda sebelum Ya");

const autoreply = readFileSync(new URL("../src/services/wa-autoreply.service.ts", import.meta.url), "utf8");
assert.ok(autoreply.includes("planAffirmationAfterDeliveredMedia"));
assert.ok(autoreply.includes("mediaSlotsFromContext"));

const inbox = readFileSync(new URL("../src/services/whatsapp-meta-inbox.service.ts", import.meta.url), "utf8");
const statusStart = inbox.indexOf("async function handleStatus");
const statusEnd = inbox.indexOf("async function processEvent");
const statusFn = inbox.slice(statusStart, statusEnd);
assert.match(statusFn, /belum tersimpan/);
assert.equal(statusFn.includes("update_conversation_topic"), false);
assert.equal(statusFn.includes("booking_drafts"), false);

console.log("test-dec14-brochure-context: OK");
