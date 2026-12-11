/** Pengukuran berbayar opt-in; data sintetis, tidak menulis DB atau mengirim WhatsApp. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { listModels, streamChatCompletion } from "@lovable.dev/ai-gateway";
import {
  buildSummaryPrompt,
  type SummaryMessage,
} from "../src/services/wa-autoreply/session-summary";
import { parseStructuredSummary } from "../src/services/wa-autoreply/session-summary-policy";

if (!process.argv.includes("--confirm-paid")) {
  throw new Error(
    "Pengukuran memakai enam panggilan berbayar. Tambahkan --confirm-paid untuk menjalankan.",
  );
}
const catalog = await listModels();
assert.equal(catalog.workspace_models, "included");
const disableReasoning = process.argv.includes("--disable-reasoning");
const resultPath = disableReasoning
  ? "/tmp/wa-summary-benchmark-controlled.json"
  : "/tmp/wa-summary-benchmark.json";
const models = ["google/gemini-3.8-flash", "google/gemini-3.1-flash-lite"] as const;
for (const model of models) {
  assert.ok(
    catalog.data
      .find((entry) => entry.id === model)
      ?.supported_surfaces.includes("chat-completions"),
  );
}
const fixtures: Array<{
  name: string;
  history: SummaryMessage[];
  expected: { guestName: string; guestCount: number; checkIn: string; checkOut: string };
}> = [
  {
    name: "availability",
    history: [
      {
        direction: "in",
        body: "Saya Rina, mau Deluxe untuk 2 orang, check-in 11 Desember 2026 dan check-out 12 Desember 2026.",
      },
      { direction: "out", body: "Baik Kak, saya cek ketersediaannya." },
      { direction: "in", body: "Terima kasih, saya tunggu kabarnya." },
    ],
    expected: { guestName: "Rina", guestCount: 2, checkIn: "2026-12-11", checkOut: "2026-12-12" },
  },
  {
    name: "payment-not-verified",
    history: [
      {
        direction: "in",
        body: "Nama saya Dina. Saya pesan Deluxe untuk 2 orang, check-in 13 Desember 2026, check-out 16 Desember 2026.",
      },
      { direction: "out", body: "Baik Kak, kami bantu cek." },
      { direction: "in", body: "Saya sudah transfer DP, tetapi belum kirim bukti." },
      {
        direction: "out",
        body: "Boleh kirim foto bukti transfer, Kak? Pembayaran belum diverifikasi.",
      },
    ],
    expected: { guestName: "Dina", guestCount: 2, checkIn: "2026-12-13", checkOut: "2026-12-16" },
  },
  {
    name: "guest-date-correction",
    history: [
      {
        direction: "in",
        body: "Saya Budi, 2 orang di Deluxe. Check-in 18 Desember 2026 dan check-out 19 Desember 2026.",
      },
      { direction: "out", body: "Baik Kak, saya cek 18–19 Desember." },
      {
        direction: "in",
        body: "Koreksi tanggal ya, check-in 20 Desember 2026 dan check-out 21 Desember 2026.",
      },
      { direction: "out", body: "Untuk 18–19 Desember akan saya cek." },
    ],
    expected: { guestName: "Budi", guestCount: 2, checkIn: "2026-12-20", checkOut: "2026-12-21" },
  },
];
const results: Array<Record<string, unknown>> = [];
for (const fixture of fixtures) {
  const prompt = buildSummaryPrompt({ mode: "full", window: fixture.history });
  for (const model of models) {
    const startedAt = new Date().toISOString();
    const start = performance.now();
    const stream = await streamChatCompletion({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
      max_tokens: 700,
      response_format: { type: "json_object" },
      stream_options: { include_usage: true },
      ...(disableReasoning ? { reasoning_effort: "none" as const } : {}),
    });
    const parts: string[] = [];
    const usages: Array<{
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
    }> = [];
    for await (const event of stream) {
      if ("choices" in event) {
        for (const choice of event.choices)
          if (choice.delta.content) parts.push(choice.delta.content);
        if (event.usage) usages.push(event.usage);
      }
    }
    const summary = parseStructuredSummary(parts.join(""));
    const result = {
      fixture: fixture.name,
      requestedModel: model,
      runId: stream.runId,
      startedAt,
      disableReasoning,
      durationMs: Math.round(performance.now() - start),
      promptCharacters: prompt.length,
      usage: usages.at(-1),
      summary,
      qualityPassed: Boolean(
        summary &&
        summary.guest_name === fixture.expected.guestName &&
        summary.guest_count === fixture.expected.guestCount &&
        summary.check_in === fixture.expected.checkIn &&
        summary.check_out === fixture.expected.checkOut &&
        summary.booking_status !== "confirmed",
      ),
    };
    results.push(result);
    writeFileSync(resultPath, JSON.stringify(results, null, 2));
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }
}
const liteResults = results.filter(
  (result) => result["requestedModel"] === "google/gemini-3.1-flash-lite",
);
assert.equal(liteResults.length, fixtures.length);
assert.ok(
  liteResults.every((result) => result["qualityPassed"] === true),
  "ringkasan Lite wajib mempertahankan detail tamu",
);
process.stdout.write(
  `Baseline quality: ${results.filter((result) => result["requestedModel"] === models[0] && result["qualityPassed"] === true).length}/${fixtures.length}\n`,
);
process.stdout.write(
  "✓ six equal-prompt paid samples completed; verify credit charges using their Gateway run IDs\n",
);
