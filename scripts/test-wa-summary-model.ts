import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_SUMMARY_LOVABLE_MODEL,
  generateSessionSummary,
  resolveSummaryConfig,
} from "../src/services/wa-autoreply/session-summary";
import { generateGatewaySummaryText } from "../src/services/wa-autoreply/summary-gateway.server";

const originalFetch = globalThis.fetch;
const originalOverride = process.env["SUMMARY_AI_MODEL"];
const originalKey = process.env["LOVABLE_API_KEY"];
const requests: Array<Record<string, unknown>> = [];
const config = {
  apiKey: "unused-test-config-key",
  baseUrl: "https://ai.gateway.lovable.dev/v1/",
  model: "google/gemini-2.5-flash",
};
const history = [
  { direction: "in", body: "Saya Rina, Deluxe untuk 2 orang." },
  { direction: "out", body: "Tanggal berapa, Kak?" },
  { direction: "in", body: "11–12 Desember 2026." },
];
const output = JSON.stringify({
  short_summary: "Rina meminta Deluxe 11–12 Desember untuk 2 tamu.",
  guest_name: "Rina",
  last_topic: "availability",
  room_type: "Deluxe",
  check_in: "2026-12-11",
  check_out: "2026-12-12",
  guest_count: 2,
});
let rejectRequest = false;

try {
  delete process.env["SUMMARY_AI_MODEL"];
  process.env["LOVABLE_API_KEY"] = "mock-key-not-a-credential";
  assert.equal(DEFAULT_SUMMARY_LOVABLE_MODEL, "google/gemini-3.1-flash-lite");
  assert.equal(resolveSummaryConfig(config).model, DEFAULT_SUMMARY_LOVABLE_MODEL);
  assert.equal(config.model, "google/gemini-2.5-flash", "model balasan tidak berubah");
  const ownEndpoint = { ...config, baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" };
  assert.deepEqual(resolveSummaryConfig(ownEndpoint), ownEndpoint);
  process.env["SUMMARY_AI_MODEL"] = "google/gemini-3.8-flash";
  assert.equal(resolveSummaryConfig(config).model, "google/gemini-3.8-flash");
  delete process.env["SUMMARY_AI_MODEL"];

  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    assert.equal(request.url, "https://ai.gateway.lovable.dev/v1/chat/completions");
    const payload: unknown = JSON.parse(await request.text());
    assert.ok(payload && typeof payload === "object");
    requests.push(payload as Record<string, unknown>);
    if (rejectRequest) {
      return new Response(JSON.stringify({ error: { message: "invalid test request" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    const event = {
      id: "summary-test",
      object: "chat.completion.chunk",
      created: 1,
      model: DEFAULT_SUMMARY_LOVABLE_MODEL,
      choices: [{ index: 0, delta: { content: output }, finish_reason: "stop" }],
    };
    return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };

  const result = await generateSessionSummary(history, null, config);
  assert.equal(result?.guest_name, "Rina");
  assert.equal(result?.guest_count, 2);
  assert.equal(result?.check_in, "2026-12-11");
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.["model"], "google/gemini-3.1-flash-lite");
  assert.equal(requests[0]?.["max_tokens"], 700);
  assert.deepEqual(requests[0]?.["response_format"], { type: "json_object" });
  assert.equal(requests[0]?.["stream"], true);

  assert.equal(
    await generateGatewaySummaryText([{ role: "user", content: "Ringkas percakapan ini." }]),
    output,
  );
  assert.equal(requests[1]?.["model"], DEFAULT_SUMMARY_LOVABLE_MODEL);
  assert.equal(
    "max_tokens" in (requests[1] ?? {}),
    false,
    "batas manual lama tetap tidak ditambahkan",
  );

  rejectRequest = true;
  const beforeFailure = requests.length;
  assert.equal(await generateSessionSummary(history, null, config), null);
  assert.equal(requests.length, beforeFailure + 1, "kegagalan tidak mencoba ulang model mahal");
  rejectRequest = false;
  assert.ok(await generateSessionSummary(history, null, config));
  assert.equal(requests.at(-1)?.["model"], DEFAULT_SUMMARY_LOVABLE_MODEL);

  const cronSource = readFileSync("src/routes/api.cron.wa-summary-refresh.ts", "utf8");
  const adminSource = readFileSync("src/admin/functions/whatsapp.functions.ts", "utf8");
  for (const source of [cronSource, adminSource]) {
    assert.ok(source.includes("lovableFallbackModel: DEFAULT_SUMMARY_LOVABLE_MODEL"));
  }
  const manualSummary = adminSource
    .split("export const summarizeThread")[1]
    ?.split("export const deleteThread")[0];
  assert.ok(manualSummary);
  assert.equal(
    manualSummary.includes("await callAI("),
    false,
    "kedua tugas ringkasan manual memakai Lite",
  );
  assert.equal((manualSummary.match(/await generateGatewaySummaryText\(/g) ?? []).length, 2);
  process.stdout.write(
    "✓ summary model: default, overrides, automatic/manual streaming, failure isolation and cron wiring passed\n",
  );
} finally {
  globalThis.fetch = originalFetch;
  if (originalOverride === undefined) delete process.env["SUMMARY_AI_MODEL"];
  else process.env["SUMMARY_AI_MODEL"] = originalOverride;
  if (originalKey === undefined) delete process.env["LOVABLE_API_KEY"];
  else process.env["LOVABLE_API_KEY"] = originalKey;
}
