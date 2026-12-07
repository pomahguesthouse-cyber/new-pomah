import type { SupabaseClient } from "@supabase/supabase-js";
import { generateEmbedding } from "@/ai/embedding.service";
import type { AiClientConfig } from "@/ai/types";
import {
  findRelevantTrainingExamples,
  type TrainingExample as KeywordExample,
} from "@/services/training-examples.service";

export interface UnifiedTrainingExample {
  id: string;
  source: "curated" | "log" | "correction";
  user_message: string;
  ideal_assistant_response: string;
  intent: string | null;
  stage: string | null;
  similarity: number;
}

export interface NegativeTrainingExample {
  id: string;
  source?: "log" | "wa_correction";
  user_message: string;
  bad_response: string;
  correction: string | null;
  similarity: number;
  correct_intent?: string | null;
  correct_agent?: string | null;
  error_type?: string | null;
}

interface FindInput {
  userMessage: string;
  intent?: string | null;
  stage?: string | null;
  conversationContext?: string | null;
  roomType?: string | null;
}

interface FindOptions {
  limit?: number;
  /** Skor minimum sesudah rerank. */
  minFinalScore?: number;
  curatedBoost?: number;
  correctionBoost?: number;
  minSimilarity?: number;
  retrievalQuery?: string;
  queryEmbedding?: number[] | null;
}

interface NegativeFindOptions {
  limit?: number;
  minSimilarity?: number;
  conversationContext?: string | null;
  retrievalQuery?: string;
  queryEmbedding?: number[] | null;
}

const DEFAULT_LIMIT = 3;
const DEFAULT_CURATED_BOOST = 0.1;
const DEFAULT_CORRECTION_BOOST = 0.12;
const DEFAULT_MIN_SIM = 0.72;
/**
 * Ambang contoh POSITIF (raw cosine). Nilai lama 0,72 sama dengan ambang
 * contoh negatif, dan di produksi tidak pernah tercapai: 0 dari 2.903 balasan
 * WhatsApp memakai contoh training (cek 7 Des 2026). Query retrieval adalah
 * gabungan pesan + konteks + intent, sedangkan contoh di-embed sebagai
 * "Tamu: … Asisten: …"; bahkan antar-contoh dengan intent sama rata-ratanya
 * 0,78 dan beda intent 0,60. Kandidat diambil dari 0,5, lalu skor SESUDAH
 * rerank (boost sumber/intent/stage) harus ≥ `DEFAULT_MIN_FINAL_SCORE`.
 */
const DEFAULT_POSITIVE_MIN_SIM = 0.5;
const DEFAULT_MIN_FINAL_SCORE = 0.62;
/** Kandidat di bawah ini hanya dipakai untuk log skor tertinggi. */
const OBSERVE_FLOOR_SIM = 0.3;

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 && raw < 1 ? raw : fallback;
}
const INTENT_MATCH_BOOST = 0.12;
const STAGE_MATCH_BOOST = 0.08;
const INTENT_MISMATCH_PENALTY = 0.08;
const STAGE_MISMATCH_PENALTY = 0.04;
const MAX_CONTEXT_CHARS = 700;

const HIGH_RISK_INTENTS = new Set([
  "availability_check",
  "payment_inquiry",
  "complaint",
  "inquiry_monthly_rental",
  "booking_cancel",
  "booking_change",
  "booking_status",
]);

function cleanMeta(value?: string | null): string | null {
  const cleaned = value?.trim().toLowerCase();
  return cleaned || null;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function isExplicitLongStay(text: string): boolean {
  if (/\b(kost|kos|bulanan|mingguan|kontrak|semester|long\s*stay)\b/i.test(text)) {
    return true;
  }

  const durationMatch = text.match(
    /\b(?:tinggal|menginap|sewa)\b.{0,18}\b(\d{1,3})\s*(hari|malam|minggu|bulan)\b/i,
  );
  if (!durationMatch) return false;

  const amount = Number(durationMatch[1]);
  const unit = durationMatch[2].toLowerCase();
  if (!Number.isFinite(amount) || amount < 1) return false;

  if (unit === "minggu" || unit === "bulan") return true;
  return amount >= 7;
}

/** Lightweight deterministic intent inference for terse WhatsApp messages. */
export function inferTrainingIntent(message: string): string {
  const text = (message ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return "general";

  if (isExplicitLongStay(text)) {
    return "inquiry_monthly_rental";
  }
  if (/\b(komplain|keluhan|kecewa|marah|buruk|kotor|rusak|tidak\s+nyala|ga\s+nyala|nggak\s+nyala)\b/i.test(text)) {
    return "complaint";
  }
  if (/\b(dp|bayar|pembayaran|transfer|rekening|invoice|refund|pelunasan|bukti\s+transfer)\b/i.test(text)) {
    return "payment_inquiry";
  }

  // Booking lifecycle must be resolved before availability. The generic word
  // "booking" alone is intentionally not enough to infer availability.
  if (
    /\b(batal(?:kan)?|cancel|hapus)\b.{0,24}\b(booking|reservasi|pesanan)\b/i.test(text) ||
    /\b(booking|reservasi|pesanan)\b.{0,24}\b(batal(?:kan)?|cancel|hapus)\b/i.test(text)
  ) {
    return "booking_cancel";
  }
  if (
    /\b(ubah|ganti|pindah|reschedule|jadwal\s+ulang|revisi)\b.{0,30}\b(booking|reservasi|tanggal|kamar)\b/i.test(text) ||
    /\b(booking|reservasi)\b.{0,30}\b(ubah|ganti|pindah|reschedule|jadwal\s+ulang|revisi)\b/i.test(text)
  ) {
    return "booking_change";
  }
  if (
    /\b(sudah|telah)\s+(booking|reservasi|pesan)\b/i.test(text) ||
    /\b(status|kode|konfirmasi|cek)\b.{0,24}\b(booking|reservasi|pesanan)\b/i.test(text) ||
    /\b(booking|reservasi|pesanan)\s+(saya|kami|ku)\b/i.test(text)
  ) {
    return "booking_status";
  }
  if (
    /\b(mau|ingin|hendak|akan|tolong|bisa)\b.{0,18}\b(booking|book|reservasi|pesan\s+kamar)\b/i.test(text) ||
    /\b(pesan\s+kamar|reservasi\s+kamar|book\s+kamar|bookingkan)\b/i.test(text)
  ) {
    return "booking_request";
  }
  if (/\b(tersedia|availability|available|kosong|masih\s+ada|ada\s+kamar|cek\s+kamar|cek\s+ketersediaan)\b/i.test(text)) {
    return "availability_check";
  }
  if (/\b(harga|tarif|rate|berapa|promo|diskon)\b/i.test(text)) {
    return "pricing_inquiry";
  }
  if (/\b(fasilitas|ac|tv|wifi|air\s+panas|kamar\s+mandi|parkir|sarapan|extra\s*bed|lantai)\b/i.test(text)) {
    return "facility_inquiry";
  }
  if (/\b(lokasi|alamat|maps|map|dekat|jarak|unnes|undip|arah|rute)\b/i.test(text)) {
    return "location_inquiry";
  }
  return "general";
}

function stageFromIntent(intent: string): string {
  if (intent === "availability_check") return "availability";
  if (["booking_request", "booking_status", "booking_change", "booking_cancel"].includes(intent)) return "booking";
  if (intent === "pricing_inquiry") return "pricing";
  if (intent === "facility_inquiry") return "facility";
  if (intent === "location_inquiry") return "location";
  if (intent === "payment_inquiry") return "payment";
  if (intent === "complaint") return "complaint";
  return "general";
}

function normalizeStage(
  stage: string | null | undefined,
  intent: string,
  latestIntentIsSpecific: boolean,
): string {
  if (latestIntentIsSpecific) return stageFromIntent(intent);

  const raw = cleanMeta(stage);
  if (raw && !["front-office", "front_office"].includes(raw)) return raw;
  return stageFromIntent(intent);
}

function inferRoomType(message: string): string | null {
  const match = (message ?? "").match(/\b(family(?:\s+room|\s+suite)?|deluxe|single)\b/i);
  return match?.[1]?.trim() ?? null;
}

function normalizeInput(input: FindInput): FindInput {
  const explicitIntent = cleanMeta(input.intent);
  const inferredFromLatestMessage = inferTrainingIntent(input.userMessage);
  const inferredIntent = explicitIntent ?? inferredFromLatestMessage;
  const latestIntentIsSpecific = !explicitIntent && inferredFromLatestMessage !== "general";

  return {
    ...input,
    intent: inferredIntent,
    stage: normalizeStage(input.stage, inferredIntent, latestIntentIsSpecific),
    roomType: input.roomType?.trim() || inferRoomType(input.userMessage),
    conversationContext: input.conversationContext?.trim().slice(0, MAX_CONTEXT_CHARS) || null,
  };
}

function buildRetrievalQuery(input: FindInput): string {
  const parts = [`Pesan terbaru: ${(input.userMessage ?? "").trim()}`];
  const context = input.conversationContext?.trim().slice(0, MAX_CONTEXT_CHARS);
  if (context) parts.push(`Konteks percakapan: ${context}`);
  if (input.intent) parts.push(`Intent aktif: ${input.intent}`);
  if (input.stage) parts.push(`Tahap/topik aktif: ${input.stage}`);
  if (input.roomType) parts.push(`Tipe kamar aktif: ${input.roomType}`);
  return parts.join("\n");
}

function rerankExample(
  ex: UnifiedTrainingExample,
  input: FindInput,
  sourceBoost: number,
): UnifiedTrainingExample {
  let score = ex.similarity + sourceBoost;
  const wantedIntent = cleanMeta(input.intent);
  const exampleIntent = cleanMeta(ex.intent);
  const wantedStage = cleanMeta(input.stage);
  const exampleStage = cleanMeta(ex.stage);

  if (wantedIntent && exampleIntent) {
    score += wantedIntent === exampleIntent ? INTENT_MATCH_BOOST : -INTENT_MISMATCH_PENALTY;
  }
  if (wantedStage && exampleStage) {
    score += wantedStage === exampleStage ? STAGE_MATCH_BOOST : -STAGE_MISMATCH_PENALTY;
  }
  return { ...ex, similarity: clampScore(score) };
}

export async function findTrainingContext(
  supabase: SupabaseClient,
  rawInput: FindInput,
  llmConfig: AiClientConfig | null,
  options: FindOptions = {},
): Promise<UnifiedTrainingExample[]> {
  const input = normalizeInput(rawInput);
  const limit = options.limit ?? DEFAULT_LIMIT;
  const curatedBoost = options.curatedBoost ?? DEFAULT_CURATED_BOOST;
  const correctionBoost = options.correctionBoost ?? DEFAULT_CORRECTION_BOOST;
  const minSim = options.minSimilarity ?? envNumber("TRAINING_MIN_SIM", DEFAULT_POSITIVE_MIN_SIM);
  const minFinal = options.minFinalScore ?? envNumber("TRAINING_MIN_FINAL_SCORE", DEFAULT_MIN_FINAL_SCORE);
  const fetchFloor = Math.min(minSim, OBSERVE_FLOOR_SIM);
  const userMsg = (input.userMessage ?? "").trim();
  if (!userMsg || limit <= 0) return [];

  const retrievalQuery = options.retrievalQuery ?? buildRetrievalQuery(input);
  if (!llmConfig?.apiKey) {
    const kw = await findRelevantTrainingExamples(
      supabase,
      { userMessage: retrievalQuery, intent: input.intent, stage: input.stage },
      limit,
    );
    return kw.map((ex) => rerankExample(keywordToUnified(ex, 0.5), input, curatedBoost));
  }

  const queryEmbedding = options.queryEmbedding !== undefined
    ? options.queryEmbedding
    : await generateEmbedding(llmConfig, retrievalQuery).catch(() => null);
  if (!queryEmbedding) {
    const kw = await findRelevantTrainingExamples(
      supabase,
      { userMessage: retrievalQuery, intent: input.intent, stage: input.stage },
      limit,
    );
    return kw.map((ex) => rerankExample(keywordToUnified(ex, 0.5), input, curatedBoost));
  }

  const candidateCount = Math.max(limit * 4, 8);
  const [curatedRes, logRes, correctionRes] = await Promise.allSettled([
    supabase.rpc("match_chatbot_training_examples", {
      query_embedding: queryEmbedding as unknown as string,
      match_threshold: fetchFloor,
      match_count: candidateCount,
    }),
    supabase.rpc("match_training_examples", {
      query_embedding: queryEmbedding as unknown as string,
      match_threshold: fetchFloor,
      match_count: candidateCount,
    }),
    supabase.rpc("match_wa_correction_ideal_examples", {
      query_embedding: queryEmbedding as unknown as string,
      match_threshold: fetchFloor,
      match_count: candidateCount,
    }),
  ]);
  logRetrievalSearch("match_chatbot_training_examples", curatedRes);
  logRetrievalSearch("match_training_examples", logRes);
  logRetrievalSearch("match_wa_correction_ideal_examples", correctionRes);

  let topRaw = 0;
  const raw: UnifiedTrainingExample[] = [];
  const rawSimilarityOf = new Map<UnifiedTrainingExample, number>();
  const pushRanked = (ex: UnifiedTrainingExample, boost: number) => {
    const ranked = rerankExample(ex, input, boost);
    rawSimilarityOf.set(ranked, ex.similarity);
    raw.push(ranked);
  };
  if (curatedRes.status === "fulfilled" && Array.isArray(curatedRes.value.data)) {
    for (const r of curatedRes.value.data as Array<{
      id: string;
      user_message: string;
      ideal_assistant_response: string;
      intent: string | null;
      stage: string | null;
      similarity: number;
    }>) {
      pushRanked({
        id: r.id,
        source: "curated",
        user_message: r.user_message,
        ideal_assistant_response: r.ideal_assistant_response,
        intent: r.intent,
        stage: r.stage,
        similarity: r.similarity,
      }, curatedBoost);
    }
  }

  if (logRes.status === "fulfilled" && Array.isArray(logRes.value.data)) {
    for (const r of logRes.value.data as Array<{
      id: string;
      user_message: string;
      effective_answer: string;
      similarity: number;
    }>) {
      pushRanked({
        id: r.id,
        source: "log",
        user_message: r.user_message,
        ideal_assistant_response: r.effective_answer,
        intent: null,
        stage: null,
        similarity: r.similarity,
      }, 0);
    }
  }

  if (correctionRes.status === "fulfilled" && Array.isArray(correctionRes.value.data)) {
    for (const r of correctionRes.value.data as Array<{
      id: string;
      user_message: string;
      ideal_assistant_response: string;
      intent: string | null;
      stage: string | null;
      similarity: number;
    }>) {
      pushRanked({
        id: r.id,
        source: "correction",
        user_message: r.user_message,
        ideal_assistant_response: r.ideal_assistant_response,
        intent: r.intent,
        stage: r.stage,
        similarity: r.similarity,
      }, correctionBoost);
    }
  }

  // Ambang raw (sebelum boost) dan skor akhir (sesudah boost) dua-duanya wajib.
  const merged: UnifiedTrainingExample[] = [];
  for (const ex of raw) {
    const rawSim = rawSimilarityOf.get(ex) ?? ex.similarity;
    topRaw = Math.max(topRaw, rawSim);
    if (rawSim >= minSim && ex.similarity >= minFinal) merged.push(ex);
  }
  if (merged.length === 0) {
    console.info(
      `[TrainingRAG] 0 contoh (kandidat ${raw.length}, raw tertinggi ${topRaw.toFixed(2)}, ` +
        `ambang raw ${minSim} / skor ${minFinal})`,
    );
  }

  const seen = new Map<string, UnifiedTrainingExample>();
  for (const ex of merged) {
    const key = [normalize(ex.user_message), cleanMeta(ex.intent) ?? "", cleanMeta(ex.stage) ?? ""].join("|");
    const prev = seen.get(key);
    if (!prev || ex.similarity > prev.similarity) seen.set(key, ex);
  }
  return Array.from(seen.values()).sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}

function logRetrievalSearch(label: string, result: PromiseSettledResult<unknown>): void {
  if (result.status === "rejected") {
    console.error(`[TrainingRAG] ${label} search failed:`, result.reason);
    return;
  }
  const error = (result.value as { error?: { message?: string } | null } | null)?.error;
  if (error) {
    console.error(`[TrainingRAG] ${label} search error:`, error.message ?? error);
  }
}

function keywordToUnified(ex: KeywordExample, fakeSim: number): UnifiedTrainingExample {
  return {
    id: ex.id,
    source: "curated",
    user_message: ex.user_message,
    ideal_assistant_response: ex.ideal_assistant_response,
    intent: ex.intent,
    stage: ex.stage,
    similarity: fakeSim,
  };
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export async function findNegativeExamples(
  supabase: SupabaseClient,
  userMessage: string,
  llmConfig: AiClientConfig | null,
  options: NegativeFindOptions = {},
): Promise<NegativeTrainingExample[]> {
  const trimmed = (userMessage ?? "").trim();
  if (!trimmed || !llmConfig?.apiKey) return [];
  const limit = options.limit ?? 2;
  if (limit <= 0) return [];
  const minSim = options.minSimilarity ?? DEFAULT_MIN_SIM;
  const retrievalQuery = options.retrievalQuery ?? (
    options.conversationContext?.trim()
      ? `${trimmed}\nKonteks percakapan: ${options.conversationContext.trim().slice(0, MAX_CONTEXT_CHARS)}`
      : trimmed
  );
  const queryEmbedding = options.queryEmbedding !== undefined
    ? options.queryEmbedding
    : await generateEmbedding(llmConfig, retrievalQuery).catch(() => null);
  if (!queryEmbedding) return [];

  const [badLogRes, waCorrectionRes] = await Promise.allSettled([
    supabase.rpc("match_bad_training_examples", {
      query_embedding: queryEmbedding as unknown as string,
      match_threshold: minSim,
      match_count: limit,
    }),
    supabase.rpc("match_wa_correction_examples", {
      query_embedding: queryEmbedding as unknown as string,
      match_threshold: minSim,
      match_count: limit,
    }),
  ]);
  logRetrievalSearch("match_bad_training_examples", badLogRes);
  logRetrievalSearch("match_wa_correction_examples", waCorrectionRes);

  const merged: NegativeTrainingExample[] = [];
  if (badLogRes.status === "fulfilled" && Array.isArray(badLogRes.value.data)) {
    for (const r of badLogRes.value.data as Array<NegativeTrainingExample>) {
      merged.push({ ...r, source: "log", similarity: clampScore(r.similarity) });
    }
  }
  if (waCorrectionRes.status === "fulfilled" && Array.isArray(waCorrectionRes.value.data)) {
    for (const r of waCorrectionRes.value.data as Array<NegativeTrainingExample>) {
      merged.push({ ...r, source: "wa_correction", similarity: clampScore(r.similarity) });
    }
  }

  const seen = new Map<string, NegativeTrainingExample>();
  for (const ex of merged) {
    const key = normalize(`${ex.user_message}\n${ex.bad_response}`);
    const prev = seen.get(key);
    if (!prev || ex.similarity > prev.similarity) seen.set(key, ex);
  }
  return Array.from(seen.values()).sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}

export interface TrainingSignals {
  positiveExamples: UnifiedTrainingExample[];
  negativeExamples: NegativeTrainingExample[];
}

export async function findTrainingSignals(
  supabase: SupabaseClient,
  rawInput: FindInput,
  llmConfig: AiClientConfig | null,
  options: { positiveLimit?: number; negativeLimit?: number; minSimilarity?: number } = {},
): Promise<TrainingSignals> {
  const input = normalizeInput(rawInput);
  const requestedNegativeLimit = options.negativeLimit ?? 0;
  const negativeLimit = HIGH_RISK_INTENTS.has(input.intent ?? "")
    ? Math.max(1, requestedNegativeLimit)
    : 0;
  const retrievalQuery = buildRetrievalQuery(input);
  const queryEmbedding = llmConfig?.apiKey && input.userMessage.trim()
    ? await generateEmbedding(llmConfig, retrievalQuery).catch(() => null)
    : null;

  const [positiveExamples, negativeExamples] = await Promise.all([
    findTrainingContext(supabase, input, llmConfig, {
      limit: options.positiveLimit,
      minSimilarity: options.minSimilarity,
      retrievalQuery,
      queryEmbedding,
    }),
    findNegativeExamples(supabase, input.userMessage, llmConfig, {
      limit: negativeLimit,
      minSimilarity: options.minSimilarity,
      conversationContext: input.conversationContext,
      retrievalQuery,
      queryEmbedding,
    }),
  ]);
  return { positiveExamples, negativeExamples };
}

export function formatNegativeExamplesBlock(examples: NegativeTrainingExample[]): string {
  if (examples.length === 0) return "";
  const lines = examples.map((ex, i) => {
    const meta = [
      ex.source === "wa_correction" ? "sumber: koreksi WhatsApp asli" : null,
      ex.correct_intent ? `intent benar: ${ex.correct_intent}` : null,
      ex.correct_agent ? `agent benar: ${ex.correct_agent}` : null,
      ex.error_type ? `jenis error: ${ex.error_type}` : null,
    ].filter(Boolean).join("; ");
    const parts = [
      `Contoh ${i + 1}${meta ? ` (${meta})` : ""}`,
      `Tamu: ${ex.user_message.trim()}`,
      `JANGAN balas seperti ini: ${ex.bad_response.trim()}`,
    ];
    if (ex.correction?.trim()) parts.push(`Balasan yang benar: ${ex.correction.trim()}`);
    return parts.join("\n");
  });
  return [
    "CONTOH JAWABAN BURUK (jangan tiru gaya, isi, atau pendekatannya):",
    ...lines,
  ].join("\n\n");
}
