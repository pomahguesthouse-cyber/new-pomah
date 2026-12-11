/**
 * Regresi: jeda bot setelah balasan staf harus mengikuti setelan AI Lab,
 * berhenti saat "Kembalikan ke AI", dan berhenti saat staf mengetik /ai.
 */
import assert from "node:assert/strict";
import {
  isAiResumeCommand,
  latestAiResumeAt,
  releaseStaffSilence,
  resolveStaffSilenceMs,
  SILENCE_RELEASED_KEY,
  staffSilenceMsFromMinutes,
  staffSilenceUntil,
  STAFF_REPLY_SILENCE_MS,
} from "../src/services/wa-autoreply/staff-silence";

const now = Date.parse("2026-12-09T05:00:00Z");
const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
const staff = { source: "whatsapp_native", is_native_human: true };

// 1. Jendela mengikuti setelan (1 menit), bukan 1 jam tetap.
const msgs = [{ direction: "out", sent_at: at(5), metadata: staff, body: "Siap Kak" }];
assert.equal(staffSilenceUntil(msgs, now, 60_000), null, "balasan 5 menit lalu tidak menahan bot bila setelan 1 menit");
assert.ok(staffSilenceUntil(msgs, now, 10 * 60_000), "setelan 10 menit masih menahan");
assert.equal(staffSilenceUntil(msgs, now, 0), null, "0 = auto-pause mati");
assert.ok(staffSilenceUntil(msgs, now), "default tanpa argumen tetap 1 jam (kompatibel)");

// 2. Pesan yang sudah dilepas "Kembalikan ke AI" tidak dihitung.
const released = [{ direction: "out", sent_at: at(2), metadata: { ...staff, [SILENCE_RELEASED_KEY]: at(1) } }];
assert.equal(staffSilenceUntil(released, now, STAFF_REPLY_SILENCE_MS), null);

// 3. /ai mengakhiri diam; pesan staf SETELAH /ai menahan lagi.
assert.equal(isAiResumeCommand(" /AI "), true);
assert.equal(isAiResumeCommand("/aila"), false);
const resumed = [
  { direction: "out", sent_at: at(10), metadata: staff, body: "Halo Kak" },
  { direction: "out", sent_at: at(8), metadata: staff, body: "/ai" },
];
assert.equal(latestAiResumeAt(resumed, now), Date.parse(at(8)));
assert.equal(staffSilenceUntil(resumed, now), null, "/ai melepas diam");
const afterResume = [...resumed, { direction: "out", sent_at: at(3), metadata: staff, body: "Saya bantu ya" }];
assert.ok(staffSilenceUntil(afterResume, now), "staf membalas lagi setelah /ai → diam lagi");

// 4. Pesan bot tidak pernah dihitung sebagai /ai.
const botAi = [{ direction: "out", sent_at: at(1), metadata: { agent: "front-office" }, body: "/ai" }];
assert.equal(latestAiResumeAt(botAi, now), null);

// 5. resolveStaffSilenceMs membaca AI Lab. 1 menit produksi tidak boleh
// lebih pendek dari 60 menit (thread 11 Des 2026, tamu 5 menit setelah staf).
const fakeDb = (cfg: unknown) => ({
  from: () => ({
    select: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { ai_lab_config: cfg } }) }) }) }),
  }),
});
assert.equal(staffSilenceMsFromMinutes(1), STAFF_REPLY_SILENCE_MS);
assert.equal(staffSilenceMsFromMinutes(90), 90 * 60_000);
assert.equal(staffSilenceMsFromMinutes(0), 0);
assert.equal(staffSilenceMsFromMinutes(null), STAFF_REPLY_SILENCE_MS);
assert.equal(await resolveStaffSilenceMs(fakeDb({ humanTakeover: { autoPauseMinutes: 1 } })), STAFF_REPLY_SILENCE_MS);
assert.equal(await resolveStaffSilenceMs(fakeDb({ humanTakeover: { autoPauseMinutes: 0 } })), 0);
assert.equal(await resolveStaffSilenceMs(fakeDb({ humanTakeover: { autoPauseMinutes: null } })), STAFF_REPLY_SILENCE_MS);
assert.equal(await resolveStaffSilenceMs(fakeDb(null)), STAFF_REPLY_SILENCE_MS);

// 6. releaseStaffSilence hanya menandai pesan staf yang belum dilepas.
const updates: Array<{ id: string; md: Record<string, unknown> }> = [];
const rows = [
  { id: "a", metadata: staff },
  { id: "b", metadata: { agent: "front-office" } },
  { id: "c", metadata: { ...staff, [SILENCE_RELEASED_KEY]: at(30) } },
];
const db = {
  from: () => ({
    select: () => ({ eq: () => ({ eq: () => ({ gte: async () => ({ data: rows }) }) }) }),
    update: (patch: { metadata: Record<string, unknown> }) => ({
      eq: async (_c: string, id: string) => {
        updates.push({ id, md: patch.metadata });
        return { error: null };
      },
    }),
  }),
};
assert.equal(await releaseStaffSilence(db, "t1", new Date(now)), 1);
assert.deepEqual(updates.map((u) => u.id), ["a"]);
assert.equal(updates[0].md.source, "whatsapp_native", "metadata lama tetap utuh");
assert.equal(typeof updates[0].md[SILENCE_RELEASED_KEY], "string");

console.log("✓ staff silence window regressions passed");
