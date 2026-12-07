/**
 * Regresi thread 7c56e643-89a3-4c9c-a4f5-4a45315ce259 (7 Des 2026, WIB).
 *
 * 02:24 "kamar untuk 4 orang cekin pukul 04.00-05.00 hari ini apakah ready?"
 *       dijawab ketersediaan, jamnya diabaikan.
 * 02:25 "Apa bisa checkin pagi ini jam 04.00-05.00" → bot bilang cek ke tim,
 *       tanpa alert staf.
 * 02:25 "Baik terimakasih" → penutup "kapan saja", permintaan dianggap selesai.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPropertyFaqReply } from "../src/services/property-faq";
import {
  planGuestArrivalTurn,
  type PendingStaffCheck,
} from "../src/services/wa-autoreply/arrival-time-request";
import {
  buildAdminHandoffNotice,
  replyDefersToStaff,
  triggerAdminHandoff,
} from "../src/services/wa-autoreply/admin-handoff";
import { QUICK_ACK_MESSAGE } from "../src/services/wa-autoreply/runtime-policy";
import { STAFF_REPLY_SILENCE_MS } from "../src/services/wa-autoreply/staff-silence";

const PROPERTY = {
  name: "Pomah Guesthouse",
  check_in_time: "14:00",
  check_out_time: "12:00",
};
const NOW = new Date("2026-12-06T19:24:00.000Z"); // 7 Des 2026 02:24 WIB
const MSG1 = "Halo kak, kamar untuk 4 orang  cekin pukul 04.00 - 05.00 hari ini apakah ready?";
const MSG2 = "Apa bisa checkin pagi ini jam 04.00 - 05.00";
const AVAIL =
  "Halo Kak, untuk Senin–Selasa 7–8 Des, Family Room 222 masih ada. Harganya Rp500.000/malam.\n\nMau saya bantu bookingkan, Kak?";

const faq = (
  message: string,
  extra: { pending?: PendingStaffCheck | null; mode?: "early" | "late"; availabilityAttempted?: boolean } = {},
) =>
  buildPropertyFaqReply({
    message,
    property: PROPERTY,
    rooms: [],
    mode: extra.mode ?? "late",
    greetingUsed: true,
    now: NOW,
    pendingStaffCheck: extra.pending ?? null,
    offeredRoom: extra.pending?.room ?? null,
    availabilityAttempted: extra.availabilityAttempted,
  });

// ── Turn 1: ketersediaan + jam, satu balasan, alert URGENT ────────────────
const turn1 = planGuestArrivalTurn({
  message: MSG1,
  property: PROPERTY,
  now: NOW,
  availabilityReply: AVAIL,
  availabilityAttempted: true,
});
assert.equal(turn1.applies, true);
assert.equal(turn1.intent, "arrival_time_staff_check");
assert.ok(turn1.reply?.startsWith(AVAIL), "jawaban kamar tetap utuh");
const note1 = turn1.reply!.slice(AVAIL.length);
assert.match(note1, /14:00/);
assert.match(note1, /04\.00–05\.00/);
assert.match(note1, /tim yang mengonfirmasi/);
assert.doesNotMatch(note1, /25|dikenakan|bisa|pasti/i, note1);
assert.equal(turn1.alert?.urgent, true);
assert.equal(turn1.alert?.requestedTime, "04.00–05.00");
assert.equal(turn1.alert?.room, "Family Room 222");
assert.equal(turn1.alert?.standardTime, "14:00");
assert.ok(turn1.pending);

// FAQ awal tidak boleh menelan pertanyaan kamar menjadi jawaban jam saja.
assert.equal(faq(MSG1, { mode: "early" }), null);

// ── Turn 2: diulang, tetap dijawab, tidak alert kedua ─────────────────────
const turn2 = planGuestArrivalTurn({
  message: MSG2,
  property: PROPERTY,
  now: new Date("2026-12-06T19:25:00.000Z"),
  pending: turn1.pending,
  offeredRoom: turn1.pending?.room,
});
assert.equal(turn2.applies, true);
assert.equal(turn2.intent, "arrival_time_staff_check");
assert.equal(turn2.alert, null, "permintaan yang sama tidak di-alert ulang");
assert.equal(turn2.pending?.key, turn1.pending?.key);
assert.equal(turn2.pending?.expiresAt, turn1.pending?.expiresAt);
assert.match(turn2.reply ?? "", /04\.00–05\.00/);
assert.match(turn2.reply ?? "", /14:00/);
assert.doesNotMatch(turn2.reply ?? "", /25|dikenakan/);

const faq2 = faq(MSG2, { pending: turn1.pending });
assert.equal(faq2?.intent, "arrival_time_staff_check");
assert.equal(faq2?.staffAlert ?? null, null);
assert.match(faq2?.reply ?? "", /mengonfirmasi/);
assert.doesNotMatch(faq2?.reply ?? "", /Sama-sama|kapan saja/);

// Tanpa pending, pesan yang sama tetap minta staf dan tidak mengutip tarif.
const faq2Fresh = faq(MSG2);
assert.equal(faq2Fresh?.intent, "arrival_time_staff_check");
assert.ok(faq2Fresh?.staffAlert);
assert.equal(faq2Fresh?.staffAlert?.urgent, true);
assert.doesNotMatch(faq2Fresh?.reply ?? "", /25|dikenakan/);

// ── Turn 3: terima kasih tidak menutup / tidak mengulang alert ────────────
for (const thanks of ["Baik terimakasih", "ok makasih"]) {
  const turn = planGuestArrivalTurn({
    message: thanks,
    property: PROPERTY,
    now: new Date("2026-12-06T19:25:30.000Z"),
    pending: turn1.pending,
  });
  assert.equal(turn.intent, "thanks_pending_staff", thanks);
  assert.equal(turn.alert, null, thanks);
  assert.equal(turn.pending?.key, turn1.pending?.key, thanks);
  assert.match(turn.reply ?? "", /mengonfirmasi/, thanks);
  assert.doesNotMatch(turn.reply ?? "", /sama-sama|kapan saja/i, thanks);
  const viaFaq = faq(thanks, { pending: turn1.pending });
  assert.equal(viaFaq?.intent, "thanks_pending_staff", thanks);
  assert.equal(viaFaq?.staffAlert ?? null, null, thanks);
}

const closed = faq("Baik terimakasih");
assert.equal(closed?.intent, "thanks");
assert.match(closed?.reply ?? "", /Sama-sama/);

// Kebijakan tarif yang sudah ada tidak berubah.
assert.equal(faq("boleh early check in jam 9 pagi?")?.intent, "early_late_checkin_policy");
assert.match(faq("boleh early check in jam 9 pagi?")?.reply ?? "", /25\.000/);
assert.equal(faq("bisa masuk lebih awal ga kak?")?.intent, "early_late_checkin_policy");
assert.equal(faq("bisa late check out jam 5 sore ga kak?")?.intent, "early_late_checkin_policy");
assert.equal(faq("Check in Sabtu sore Minggu pagi checkout"), null);
assert.equal(faq("jam berapa check in nya kak?")?.intent, "policy_question");

// Tanpa jam standar di konfigurasi, jangan mengarang 14:00 atau tarif.
const unconfigured = planGuestArrivalTurn({
  message: MSG2,
  property: { name: "Pomah Guesthouse" },
  now: NOW,
});
assert.equal(unconfigured.intent, "arrival_time_staff_check");
assert.doesNotMatch(unconfigured.reply ?? "", /14:00|14\.00|25/);
assert.match(unconfigured.reply ?? "", /mengonfirmasi/);
assert.equal(unconfigured.alert?.standardTime, null);

// "check-in pagi" dan kedatangan setelah jam standar.
const pagi = planGuestArrivalTurn({
  message: "bisa check-in pagi?",
  property: PROPERTY,
  now: NOW,
});
assert.equal(pagi.intent, "arrival_time_staff_check");
assert.match(pagi.reply ?? "", /14:00/);
assert.doesNotMatch(pagi.reply ?? "", /25|dikenakan/);

const evening = planGuestArrivalTurn({
  message: "saya datang jam 7 malam",
  property: PROPERTY,
  now: NOW,
});
assert.equal(evening.intent, "arrival_time_note");
assert.equal(evening.alert, null);
assert.match(evening.reply ?? "", /14:00/);
assert.match(evening.reply ?? "", /19\.00/);

// ── Isi alert staf ────────────────────────────────────────────────────────
const notice = buildAdminHandoffNotice({
  kind: "arrival_time_request",
  phone: "+62 812-3456-7890",
  guestName: "Rina",
  trigger: turn1.alert!.trigger,
  threadId: "7c56e643-89a3-4c9c-a4f5-4a45315ce259",
  requestedTime: turn1.alert!.requestedTime,
  roomLabel: turn1.alert!.room,
  standardTime: turn1.alert!.standardTime,
  urgent: true,
});
assert.match(notice.message, /URGENT/);
assert.match(notice.message, /Rina/);
assert.match(notice.message, /6281234567890/);
assert.match(notice.message, /04\.00–05\.00/);
assert.match(notice.message, /Family Room 222/);
assert.match(notice.message, /14:00/);
assert.match(notice.message, /TIDAK dijeda/);
assert.doesNotMatch(notice.message, /BERHENTI membalas/);
assert.match(notice.pushTitle, /^URGENT:/);
assert.equal(notice.templateParams.length, 4);
assert.match(notice.templateParams[0]!, /URGENT/);
assert.equal(notice.templateParams[2], "6281234567890");

// pause 0: tiket + notifikasi, tanpa menjeda bot.
{
  const updates: unknown[] = [];
  const notified: unknown[] = [];
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { ai_paused_until: null } }) }) }),
      update: (value: unknown) => ({ eq: async () => { updates.push(value); return {}; } }),
    }),
  };
  const res = await triggerAdminHandoff(db, {
    phone: "6281234567890",
    threadId: "thread-1",
    kind: "arrival_time_request",
    triggerMessage: turn1.alert!.trigger,
    guestName: "Rina",
    pauseMs: 0,
    requestedTime: "04.00–05.00",
    roomLabel: "Family Room 222",
    standardTime: "14:00",
    urgent: true,
    now: NOW,
  }, {
    createTicket: async () => ({ id: "ticket-1" }),
    notify: async (_db, n) => { notified.push(n); },
  });
  assert.equal(res.ticketId, "ticket-1");
  assert.equal(res.pausedUntil, null);
  assert.equal(updates.length, 0, "pauseMs 0 tidak menulis ai_paused_until");
  assert.equal(notified.length, 1);
}

// Ack "cek dulu" bukan handoff. Kalimat tim yang benar adalah handoff.
assert.equal(replyDefersToStaff(QUICK_ACK_MESSAGE), false);
assert.equal(
  replyDefersToStaff(
    "Untuk kemungkinan check-in pagi pukul 04.00–05.00, kami cek terlebih dahulu dengan tim ya, Kak mengenai kesiapan kamarnya. Mohon ditunggu sebentar ya 🙏",
  ),
  true,
);

assert.equal(STAFF_REPLY_SILENCE_MS, 60 * 60 * 1000);

const service = readFileSync("src/services/wa-autoreply.service.ts", "utf8");
assert.match(service, /notifyAdminHandoff/);
assert.match(service, /finishStaffNotifies/);
assert.doesNotMatch(service, /Autoreply\.adminHandoffNotify/);
assert.match(service, /planGuestArrivalTurn/);
assert.match(service, /pauseMs:\s*0/);
assert.match(service, /pendingFromStaffDeferral/);

console.log("✓ early check-in 7 Des 2026: jam dijawab, alert staf, terima kasih tidak menutup");
