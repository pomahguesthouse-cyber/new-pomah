/**
 * Regresi thread 18ec400c-c3d4-4a0c-b34e-4334ec80b1b3 (12 Des 2026, 05:02 WIB).
 *
 * "halo pak maaf ini saya mau check out kuncinya taruh mana ya?" dijawab
 * template jam check-in *14:00* / check-out *12:00* + Rp 25.000/jam (183 code point).
 * Tanpa instruksi lokasi di data properti, jangan mengarang tempat penitipan.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { frontOfficeAgent } from "../src/ai/agents/front-office.agent";
import type { AgentContext } from "../src/ai/agents/types";
import { buildPropertyFaqReply, CHECKOUT_KEY_HANDOFF_REPLY } from "../src/services/property-faq";
import { isKeyReturnQuestion } from "../src/services/wa-autoreply/checkout-key";
import {
  buildAdminHandoffGuestReply,
  buildAdminHandoffNotice,
} from "../src/services/wa-autoreply/admin-handoff";
import { looksLikeBookingInquiry, shouldUseDeterministicAvailability } from "../src/services/wa-autoreply/message-parsers";

const INCIDENT = "halo pak maaf ini saya mau check out kuncinya taruh mana ya?";
const NOW = new Date("2026-12-11T22:02:00.000Z"); // 12 Des 2026 05:02 WIB
const HOURS =
  "Check-in mulai pukul *14:00* dan check-out paling lambat *12:00*, Kak.\n" +
  "Early check-in / late check-out bisa, dikenakan Rp 25.000 per jam berjalan dan menyesuaikan ketersediaan kamar 🙏";
const INVENTED_PLACE = /resepsionis|meja depan|kotak kunci|pintu kamar|lobi|lobby|14:00|12:00|25\.000/i;

assert.equal([...HOURS].length, 183, "template jam yang salah di insiden berukuran 183 code point");

const variants = [
  INCIDENT,
  "kunci kamar ditaruh mana ya pas checkout?",
  "titip kunci di mana?",
  "tinggal kunci di mana ya?",
  "balikin kunci kemana kak?",
  "kembalikan kunci dimana?",
  "serahkan kunci ke mana ya?",
  "drop key at checkout",
  "where should I leave the key?",
];

const ask = (
  message: string,
  property: Record<string, unknown> = {},
  extra: { pending?: import("../src/services/wa-autoreply/arrival-time-request").PendingStaffCheck | null; mode?: "early" | "late" } = {},
) =>
  buildPropertyFaqReply({
    message,
    property,
    mode: extra.mode ?? "late",
    greetingUsed: true,
    now: NOW,
    pendingStaffCheck: extra.pending ?? null,
  });

for (const mode of ["early", "late"] as const) {
  for (const message of variants) {
    assert.equal(isKeyReturnQuestion(message), true, message);
    const result = ask(message, {}, { mode });
    assert.equal(result?.intent, "faq_key_return_handoff", `${mode}: ${message}`);
    assert.equal(result?.reply, CHECKOUT_KEY_HANDOFF_REPLY, `${mode}: ${message}`);
    assert.equal(result?.staffAlert?.handoffKind, "checkout_key_return", `${mode}: ${message}`);
    assert.doesNotMatch(result?.reply ?? "", INVENTED_PLACE, `${mode}: ${message}`);
    assert.notEqual(result?.reply, HOURS, `${mode}: ${message}`);
  }
}

assert.equal(looksLikeBookingInquiry(INCIDENT), false);
assert.equal(looksLikeBookingInquiry("kunci kamar ditaruh mana ya pas checkout?"), false);
assert.equal(shouldUseDeterministicAvailability(INCIDENT), false);
assert.equal(shouldUseDeterministicAvailability("kunci kamar ditaruh mana ya pas checkout?"), false);
assert.equal(shouldUseDeterministicAvailability("mau check out kuncinya taruh mana"), false);
assert.equal(looksLikeBookingInquiry("ada kamar kosong?"), true);

const hours = ask("jam berapa check in dan check out?");
assert.equal(hours?.intent, "policy_question");
assert.match(hours?.reply ?? "", /\*14:00\*/);
assert.match(hours?.reply ?? "", /\*12:00\*/);
assert.match(hours?.reply ?? "", /25\.000/);

const late = ask("bisa late check out?");
assert.equal(late?.intent, "early_late_checkin_policy");
assert.match(late?.reply ?? "", /25\.000/);
assert.equal(ask("boleh late check out jam 5 sore?")?.intent, "early_late_checkin_policy");

const checklist = ask(INCIDENT, {
  hotel_policy: "Periksa kondisi kamar dan minibar sebelum kunci dikembalikan",
});
assert.equal(checklist?.intent, "faq_key_return_handoff");
assert.doesNotMatch(checklist?.reply ?? "", INVENTED_PLACE);

const configuredField = ask(INCIDENT, { checkout_key_instruction: "ditinggal menempel di pintu kamar" });
assert.equal(configuredField?.intent, "faq_key_return");
assert.match(configuredField?.reply ?? "", /pintu kamar/);
assert.equal(configuredField?.staffAlert ?? null, null);
assert.doesNotMatch(configuredField?.reply ?? "", /14:00|25\.000/);

const configuredPolicy = ask(INCIDENT, {
  hotel_policy: "Saat check-out, kunci dikembalikan ke resepsionis lantai 1.",
});
assert.equal(configuredPolicy?.intent, "faq_key_return");
assert.match(configuredPolicy?.reply ?? "", /resepsionis lantai 1/);
assert.equal(configuredPolicy?.staffAlert ?? null, null);

const first = ask(INCIDENT);
assert.ok(first?.staffAlert);
const again = ask(INCIDENT, {}, { pending: first?.staffAlert?.pending });
assert.equal(again?.intent, "faq_key_return_handoff");
assert.equal(again?.staffAlert ?? null, null, "permintaan yang sama hari itu tidak di-alert ulang");

for (const thanks of ["terima kasih", "makasih kak"]) {
  const turn = ask(thanks, {}, { pending: first?.staffAlert?.pending });
  assert.equal(turn?.intent, "thanks_pending_staff", thanks);
  assert.equal(turn?.staffAlert ?? null, null, thanks);
  assert.match(turn?.reply ?? "", /mengonfirmasi/, thanks);
  assert.doesNotMatch(turn?.reply ?? "", /sama-sama|kapan saja/i, thanks);
}
assert.equal(ask("terima kasih")?.intent, "thanks");

assert.equal(buildAdminHandoffGuestReply("checkout_key_return"), CHECKOUT_KEY_HANDOFF_REPLY);
const notice = buildAdminHandoffNotice({
  kind: "checkout_key_return",
  phone: "+62 812-0000-0000",
  guestName: "Sari",
  trigger: INCIDENT,
  threadId: "18ec400c-c3d4-4a0c-b34e-4334ec80b1b3",
});
assert.match(notice.message, /Sari/);
assert.match(notice.message, /6281200000000/);
assert.match(notice.message, /kuncinya taruh mana/);
assert.match(notice.message, /Bot TIDAK dijeda/);
assert.match(notice.message, /terima kasih tamu tidak menutup/);
assert.doesNotMatch(notice.message, /Jam diminta/);
assert.equal(notice.templateParams[0], "Tamu check-out dan mengembalikan kunci — perlu arahan staf");
assert.equal(notice.templateParams[1], "Sari");
assert.equal(notice.templateParams[2], "6281200000000");

const prompt = frontOfficeAgent.buildSystemPrompt({
  property: { name: "Pomah Guesthouse" },
  rooms: [],
  sopText: "",
  today: "2026-12-12",
  intent: "general",
  lastMessage: INCIDENT,
} as unknown as AgentContext);
assert.match(prompt, /JANGAN mengarang lokasi/);
assert.doesNotMatch(prompt, /menempel di pintu/);

const service = readFileSync(new URL("../src/services/wa-autoreply.service.ts", import.meta.url), "utf8");
const marker = service.indexOf("Checkout-key fast-path");
const availability = service.indexOf("buildDeterministicAvailabilityReply({");
assert.ok(marker > 0 && availability > marker, "pengembalian kunci jalan sebelum ketersediaan");
const block = service.slice(marker, service.indexOf("Tidak ada sumber yang tahu", marker));
assert.match(block, /isKeyReturnQuestion\(lastMessage\)/);
assert.match(block, /commitArrivalAlert/);
assert.doesNotMatch(block, /!bookingActive/);
assert.match(service, /await Promise\.all\(staffNotifyTasks\.splice\(0\)\)/);
assert.match(service, /isRoomServiceMessage\(lastMessage\) \|\| isKeyReturnQuestion\(lastMessage\) \|\| bookingActive/);

const extractor = readFileSync(new URL("../src/ai/state-machine/flexible-slot-extractor.ts", import.meta.url), "utf8");
const slotPolicy = extractor.match(/const CHECKIN_POLICY_RE =\n\s*(\/.*\/i);/);
assert.ok(slotPolicy?.[1], "CHECKIN_POLICY_RE harus tetap ada");
const slotRe = new Function(`return ${slotPolicy?.[1]}`)() as RegExp;
assert.equal(slotRe.test(INCIDENT), false, "ekstraktor slot tidak menganggap pesan kunci sebagai kebijakan jam");
assert.equal(slotRe.test("jam berapa check in dan check out?"), true);

process.stdout.write("✓ Pengembalian kunci check-out: handoff tanpa lokasi karangan, jam check-in tetap\n");
