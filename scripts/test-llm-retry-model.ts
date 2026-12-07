/**
 * Retry LLM sesudah timeout memakai model lite (ai_retry_audit Nov–Des 2026:
 * retry model sama hanya dapat 3,9–7,4 detik dan selalu timeout lagi).
 */
import assert from "node:assert/strict";
import { DEFAULT_RETRY_MODEL, resolveRetryConfig } from "../src/ai/multi-agent-orchestrator";

const base = { apiKey: "k", baseUrl: "https://ai.gateway.lovable.dev/v1", model: "google/gemini-2.5-flash" } as never;

assert.equal(resolveRetryConfig(base, "timeout", {}).model, DEFAULT_RETRY_MODEL);
assert.equal(resolveRetryConfig(base, "http_503", {}).model, "google/gemini-2.5-flash", "5xx: model tetap");
assert.equal(resolveRetryConfig(base, "timeout", { AI_RETRY_MODEL: "off" }).model, "google/gemini-2.5-flash");
assert.equal(
  resolveRetryConfig(base, "timeout", { AI_RETRY_MODEL: "google/gemini-3-flash-preview" }).model,
  "google/gemini-3-flash-preview",
);
const openai = { apiKey: "k", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" } as never;
assert.equal(resolveRetryConfig(openai, "timeout", {}).model, "gpt-4o-mini", "non-google tidak diganti");

console.log("✓ LLM retry model regressions passed");
