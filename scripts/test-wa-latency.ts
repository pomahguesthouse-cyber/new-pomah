/**
 * Kecepatan balasan WA (7 Des 2026):
 *  1. Pesan yang masuk saat worker menyusun balasan tidak lagi tertahan ±45 detik.
 *  2. "Sedang mengetik…" + centang biru lewat Meta, menggantikan teks "Kami cek dulu".
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.LOVABLE_API_KEY = "test-lovable";
process.env.WHATSAPP_API_KEY = "test-wa";

const { FOLLOWER_RELEASE_DELAY_MS, queueComplete, queueFail, queueReleaseFollowers } =
  await import("../src/services/queue.service");
const { buildTypingIndicatorPayload, sendMetaTypingIndicator } =
  await import("../src/services/whatsapp-meta.service");

type Call = { op: string; args: unknown[] };

function fakeQueueDb(opts: { phone?: string | null; rpcError?: boolean; updated?: number } = {}) {
  const calls: Call[] = [];
  const db = {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ op: `rpc:${fn}`, args: [args] });
      if (opts.rpcError) return { data: null, error: { message: "boom" } };
      return { data: fn === "wa_queue_fail" ? "retrying" : null, error: null };
    },
    from: (table: string) => {
      const q: any = {
        select: (...a: unknown[]) => (calls.push({ op: `${table}.select`, args: a }), q),
        eq: (...a: unknown[]) => (calls.push({ op: `${table}.eq`, args: a }), q),
        in: (...a: unknown[]) => (calls.push({ op: `${table}.in`, args: a }), q),
        gt: (...a: unknown[]) => (calls.push({ op: `${table}.gt`, args: a }), q),
        update: (...a: unknown[]) => (calls.push({ op: `${table}.update`, args: a }), q),
        maybeSingle: async () => ({
          data: opts.phone === null ? null : { phone: opts.phone ?? "628111" },
          error: null,
        }),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({
            data: Array.from({ length: opts.updated ?? 1 }, (_, i) => ({ id: `n${i}` })),
            error: null,
          }).then(resolve),
      };
      return q;
    },
  };
  return { db, calls };
}

// ── 1. Lepaskan antrian susulan ──────────────────────────────────────────
{
  const NOW = Date.parse("2026-12-07T10:00:00Z");
  const { db, calls } = fakeQueueDb({ updated: 2 });
  const released = await queueReleaseFollowers(db, "entry-1", NOW);
  assert.equal(released, 2);
  const releaseAt = new Date(NOW + FOLLOWER_RELEASE_DELAY_MS).toISOString();
  const update = calls.find((c) => c.op === "wa_conversation_queue.update");
  assert.deepEqual((update?.args[0] as { process_after: string }).process_after, releaseAt);
  assert.ok(
    calls.some(
      (c) => c.op === "wa_conversation_queue.eq" && c.args[0] === "phone" && c.args[1] === "628111",
    ),
  );
  assert.ok(
    calls.some(
      (c) =>
        c.op === "wa_conversation_queue.in" &&
        c.args[0] === "status" &&
        JSON.stringify(c.args[1]) === '["pending","waiting"]',
    ),
    "hanya antrian yang belum diproses",
  );
  assert.ok(
    calls.some(
      (c) =>
        c.op === "wa_conversation_queue.gt" &&
        c.args[0] === "process_after" &&
        c.args[1] === releaseAt,
    ),
    "tidak pernah memundurkan jadwal yang sudah lebih awal",
  );
  assert.equal(FOLLOWER_RELEASE_DELAY_MS, 1_500, "jeda singkat untuk pesan beruntun");
}
{
  const { db, calls } = fakeQueueDb({ phone: null });
  assert.equal(
    await queueReleaseFollowers(db, "entry-x"),
    0,
    "entry tidak ditemukan → tidak apa-apa",
  );
  assert.equal(
    calls.some((c) => c.op.endsWith(".update")),
    false,
  );
}
// queueComplete / queueFail memanggil pelepasan, kecuali RPC-nya gagal.
{
  const { db, calls } = fakeQueueDb();
  await queueComplete(db, "entry-1", "w1", "sent");
  assert.equal(calls[0].op, "rpc:wa_queue_complete");
  assert.ok(
    calls.some((c) => c.op === "wa_conversation_queue.update"),
    "complete → antrian susulan dimajukan",
  );
}
{
  const { db, calls } = fakeQueueDb();
  assert.equal(await queueFail(db, "entry-1", "w1", "fatal"), "retrying");
  assert.ok(
    calls.some((c) => c.op === "wa_conversation_queue.update"),
    "fail → lock lepas, susulan dimajukan",
  );
}
{
  const { db, calls } = fakeQueueDb({ rpcError: true });
  await queueComplete(db, "entry-1", "w1", "sent");
  assert.equal(
    calls.some((c) => c.op.endsWith(".update")),
    false,
    "complete gagal → jangan sentuh antrian lain",
  );
}

// ── 2. Indikator mengetik ────────────────────────────────────────────────
assert.deepEqual(buildTypingIndicatorPayload("wamid.ABC"), {
  messaging_product: "whatsapp",
  status: "read",
  message_id: "wamid.ABC",
  typing_indicator: { type: "text" },
});
{
  const realFetch = globalThis.fetch;
  const seen: Array<{ url: string; body: unknown; headers: Record<string, string> }> = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({
      url,
      body: JSON.parse(String(init.body)),
      headers: init.headers as Record<string, string>,
    });
    return new Response('{"success":true}', { status: 200 });
  }) as typeof fetch;
  try {
    assert.equal(await sendMetaTypingIndicator("wamid.ABC"), true);
    assert.equal(seen[0].url, "https://connector-gateway.lovable.dev/whatsapp/messages");
    assert.equal((seen[0].body as { status: string }).status, "read");
    assert.equal(seen[0].headers.Authorization, "Bearer test-lovable");

    assert.equal(await sendMetaTypingIndicator(""), false, "tanpa wamid tidak dikirim");
    assert.equal(
      await sendMetaTypingIndicator("3EB0ABC"),
      false,
      "id bukan wamid Meta tidak dikirim",
    );
    assert.equal(seen.length, 1);

    globalThis.fetch = (async () =>
      new Response('{"error":"unsupported"}', { status: 400 })) as unknown as typeof fetch;
    assert.equal(
      await sendMetaTypingIndicator("wamid.ABC"),
      false,
      "gateway menolak → false, tidak melempar",
    );

    globalThis.fetch = (async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    assert.equal(await sendMetaTypingIndicator("wamid.ABC"), false, "jaringan gagal → false");
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ── Kabel di autoreply ───────────────────────────────────────────────────
{
  const auto = readFileSync("src/services/wa-autoreply.service.ts", "utf8");
  const handoffSkip = auto.indexOf("Human handoff active — skipping bot reply");
  const typingCall = auto.indexOf("typingIndicatorShown = await sendMetaTypingIndicator(wamid)");
  assert.ok(
    handoffSkip > 0 && typingCall > handoffSkip,
    "indikator dikirim SETELAH gerbang handoff (bot pasti membalas)",
  );
  assert.match(
    auto,
    /if \(typingIndicatorShown\) return null;/,
    "quick-ack teks tidak dikirim bila indikator tampil",
  );
  assert.match(
    auto,
    /typing_indicator: typingIndicatorShown/,
    "hasilnya tercatat di metadata balasan",
  );
  assert.doesNotMatch(auto, /markWaSeen\(/, "panggilan no-op lama sebelum gerbang handoff dihapus");
}

console.log("✓ WA latency: antrian susulan dimajukan, indikator mengetik");
