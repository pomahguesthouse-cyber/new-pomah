/**
 * Conversation Queue Service — v2
 *
 * Thin TypeScript wrapper around the wa_conversation_queue SQL functions.
 * All heavy lifting (locking, state machine, atomicity) is done in Postgres.
 *
 * State machine:
 *   pending → waiting → processing → sent
 *                                 → failed
 *                                 → retrying → processing (retry loop)
 *
 * Key guarantees:
 *   1. Only ONE worker processes any given conversation (DB-level atomic claim)
 *   2. Bot ALWAYS replies within max_wait_ms of first message in burst
 *   3. Failed AI calls are retried up to max_attempts times
 *   4. Zombie workers are auto-cleaned after lock_expires_at
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySupabase = any;

// ─── Config ───────────────────────────────────────────────────────────────────

export interface SmartDelayConfig {
  enabled:       boolean;
  /** Delay for very short messages (<15 chars) */
  shortMs:       number;
  /** Delay for medium messages (15-80 chars) */
  mediumMs:      number;
  /** Delay for long messages (>80 chars) */
  longMs:        number;
  /** Delay when user signals they're not done ("bentar", "...") */
  waitSignalMs:  number;
  /** Hard cap on delay from first message in burst (prevents infinite reset) */
  maxWaitMs:     number;
}

export const DEFAULT_SMART_DELAY: SmartDelayConfig = {
  enabled:      true,
  // Default 8 detik untuk pesan pendek — pesan singkat seperti "kak", "mau
  // booking" sangat mungkin diikuti pesan lain, sehingga perlu delay lebih
  // lama agar ter-batch. Admin tetap bisa menurunkan via AI Lab.
  shortMs:      5_000,
  mediumMs:     4_000,
  longMs:       2_000,
  waitSignalMs: 10_000,  // tamu bilang "bentar/tunggu" → tunggu 10 detik
  // Hard cap dari pesan pertama dalam burst. Harus lebih besar dari lock TTL
  // DB (30s) supaya entry berikutnya masih sempat di-claim setelah zombie
  // sebelumnya dibersihkan oleh cron.
  maxWaitMs:    45_000,
};

/** Keywords/patterns that indicate user is still typing */
const WAIT_SIGNAL_RE =
  /\b(bentar|sebentar|tunggu(?: dulu| ya| sebentar)?|wait|cek dulu(?: ya)?|sejenak|just a sec)\b|\.\.\.$/i;

function calcDelayMs(body: string, cfg: SmartDelayConfig): number {
  if (!cfg.enabled) return 0;
  const text = body.trim();
  let base: number;
  if (WAIT_SIGNAL_RE.test(text))  base = cfg.waitSignalMs;
  else if (text.length < 15)      base = cfg.shortMs;
  else if (text.length <= 80)     base = cfg.mediumMs;
  else                             base = cfg.longMs;
  return Math.min(base, cfg.maxWaitMs);
}

/** Map properties.smart_delay_config (admin JSON) → queue timing. */
export function resolveQueueTiming(
  body: string,
  raw: Partial<{
    enabled: boolean;
    shortMs: number;
    mediumMs: number;
    longMs: number;
    waitSignalMs: number;
    maxDelayMs: number;
  }> | null | undefined,
): { delayMs: number; maxWaitMs: number } {
  const configuredMaxWaitMs = raw?.maxDelayMs ?? DEFAULT_SMART_DELAY.maxWaitMs;
  const maxWaitMs = Math.max(configuredMaxWaitMs, DEFAULT_SMART_DELAY.maxWaitMs);
  if (raw?.enabled === false) {
    return { delayMs: 0, maxWaitMs };
  }
  const delayMs = calcDelayMs(body, {
    enabled:      true,
    shortMs:      raw?.shortMs      ?? DEFAULT_SMART_DELAY.shortMs,
    mediumMs:     raw?.mediumMs     ?? DEFAULT_SMART_DELAY.mediumMs,
    longMs:       raw?.longMs       ?? DEFAULT_SMART_DELAY.longMs,
    waitSignalMs: raw?.waitSignalMs ?? DEFAULT_SMART_DELAY.waitSignalMs,
    maxWaitMs,
  });
  return { delayMs, maxWaitMs };
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface QueueEntry {
  entryId:     string;
  /** How long this worker should sleep before claiming (ms) */
  sleepMs:     number;
  /** True = first message in a new burst; False = extending existing burst */
  isNewBurst:  boolean;
}

export interface ClaimNextResult {
  entryId:          string;
  phone:            string;
  threadId:         string;
  messageCount:     number;
  lastMessageBody:  string;
  attempt:          number;
}

export type QueueStatus =
  | "pending"
  | "waiting"
  | "processing"
  | "sent"
  | "failed"
  | "retrying";

// ─── Queue Service ────────────────────────────────────────────────────────────

/**
 * Register a new incoming message with the queue.
 *
 * Creates a new queue entry for this phone (new burst) or extends the delay
 * of an existing pending/waiting entry (same burst).
 * The delay is NEVER extended past max_wait_ms from the first message.
 */
export async function queueUpsert(
  supabase:  AnySupabase,
  params: {
    phone:      string;
    threadId:   string;
    messageId:  string | null;
    body:       string;
    delayMs:    number;
    maxWaitMs:  number;
  },
): Promise<QueueEntry | null> {
  const { data, error } = await supabase.rpc("wa_queue_upsert", {
    p_phone:       params.phone,
    p_thread_id:   params.threadId,
    p_message_id:  params.messageId ?? null,
    p_body:        params.body,
    p_delay_ms:    params.delayMs,
    p_max_wait_ms: params.maxWaitMs,
  });

  if (error) {
    console.error("[Queue] upsert error:", error.message, "| phone:", params.phone);
    return null;
  }

  // RPC returns array of rows (RETURNS TABLE)
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;

  return {
    entryId:    row.entry_id,
    sleepMs:    row.sleep_ms   ?? params.delayMs,
    isNewBurst: row.is_new_burst ?? true,
  };
}

// (queueClaim dihapus 3 Jul 2026 — dead code; klaim memakai queueClaimNext.)

/**
 * Atomically claim the next ready entry across ALL conversations.
 *
 * Picks the oldest entry whose idle window (process_after) has elapsed, or a
 * retrying entry whose backoff has elapsed. Uses FOR UPDATE SKIP LOCKED so
 * multiple worker instances can poll concurrently without blocking or
 * double-processing. Returns null when nothing is ready.
 *
 * This is the poll-based dispatcher primitive: the debounce window is enforced
 * purely by process_after in the DB, so workers never sleep inside a request.
 */
export async function queueClaimNext(
  supabase:  AnySupabase,
  workerId:  string,
): Promise<ClaimNextResult | null> {
  const { data, error } = await supabase.rpc("wa_queue_claim_next", {
    p_worker_id: workerId,
  });

  if (error) {
    console.error("[Queue] claim_next error:", error.message);
    return null;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.entry_id) return null;

  return {
    entryId:         row.entry_id,
    phone:           row.phone,
    threadId:        row.thread_id,
    messageCount:    row.message_count    ?? 1,
    lastMessageBody: row.last_message_body ?? "",
    attempt:         row.attempt          ?? 1,
  };
}

/**
 * Extend the worker's lock during a long AI operation.
 * Should be called before the AI call and optionally again mid-processing.
 * Returns false if the lock was somehow taken by another worker (should not happen).
 */
export async function queueHeartbeat(
  supabase:  AnySupabase,
  entryId:   string,
  workerId:  string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("wa_queue_heartbeat", {
    p_entry_id:  entryId,
    p_worker_id: workerId,
  });

  if (error) {
    console.warn("[Queue] heartbeat error:", error.message, "| entry:", entryId);
    return false;
  }
  return data === true;
}

/**
 * Mark the entry as completed. Persists a completion marker/result note
 * (mis. "sent", "skipped_config") untuk analitik queue. Ini BUKAN body
 * balasan WhatsApp — outbound text disimpan terpisah di whatsapp_messages.
 *
 * Catatan: parameter RPC tetap `p_reply` agar kompatibel dengan kolom
 * lama di Postgres function `wa_queue_complete`.
 */
export async function queueComplete(
  supabase:          AnySupabase,
  entryId:           string,
  workerId:          string,
  completionResult:  string,
): Promise<void> {
  const { error } = await supabase.rpc("wa_queue_complete", {
    p_entry_id:  entryId,
    p_worker_id: workerId,
    p_reply:     completionResult,
  });

  if (error) {
    console.error("[Queue] complete error:", error.message, "| entry:", entryId);
    return;
  }
  await queueReleaseFollowers(supabase, entryId);
}

/**
 * Jeda pesan susulan setelah worker selesai. Masih memberi ruang untuk pesan
 * beruntun, setara `shortMs` di smart delay.
 */
export const FOLLOWER_RELEASE_DELAY_MS = 1_500;

/**
 * Majukan antrian berikutnya untuk nomor yang sama begitu worker selesai.
 *
 * `wa_queue_upsert` menjadwalkan pesan yang masuk SAAT worker menyusun balasan
 * ke `lock_expires_at + 2 detik` (dibatasi `max_wait_until` 45 detik), dan
 * heartbeat terus memperpanjang lock. Tanpa pelepasan ini, pesan itu menunggu
 * ±45 detik walaupun worker sudah selesai dalam beberapa detik — 10 antrian
 * dalam 35 hari (mis. "bisa pake CC ga kak?" dibalas setelah 46 detik).
 * Tidak pernah memundurkan jadwal; tidak melempar.
 */
export async function queueReleaseFollowers(
  supabase: AnySupabase,
  entryId: string,
  nowMs: number = Date.now(),
): Promise<number> {
  try {
    const { data: self } = await supabase
      .from("wa_conversation_queue")
      .select("phone")
      .eq("id", entryId)
      .maybeSingle();
    const phone = (self as { phone?: string } | null)?.phone;
    if (!phone) return 0;

    const releaseAt = new Date(nowMs + FOLLOWER_RELEASE_DELAY_MS).toISOString();
    const { data, error } = await supabase
      .from("wa_conversation_queue")
      .update({ process_after: releaseAt, updated_at: new Date(nowMs).toISOString() })
      .eq("phone", phone)
      .in("status", ["pending", "waiting"])
      .gt("process_after", releaseAt)
      .select("id");
    if (error) {
      console.warn("[Queue] release followers error:", error.message, "| entry:", entryId);
      return 0;
    }
    const released = Array.isArray(data) ? data.length : 0;
    if (released > 0) {
      console.info(`[Queue] ${phone.slice(-6)}: ${released} antrian susulan dimajukan`);
    }
    return released;
  } catch (e) {
    console.warn("[Queue] release followers failed (non-fatal):", e);
    return 0;
  }
}


/**
 * Mark the entry as failed.
 * If attempts remain → transitions to 'retrying' with exponential backoff.
 * If no attempts remain → transitions to 'failed'.
 * Returns the new status.
 */
export async function queueFail(
  supabase:  AnySupabase,
  entryId:   string,
  workerId:  string,
  errorMsg:  string,
): Promise<QueueStatus> {
  const { data, error } = await supabase.rpc("wa_queue_fail", {
    p_entry_id:  entryId,
    p_worker_id: workerId,
    p_error:     errorMsg.slice(0, 500), // truncate for DB column
  });

  if (error) {
    console.error("[Queue] fail error:", error.message, "| entry:", entryId);
    return "failed";
  }
  // Lock sudah lepas: pesan yang masuk selama percobaan ini jangan menunggu 45 detik.
  await queueReleaseFollowers(supabase, entryId);
  return (data as QueueStatus) ?? "failed";
}

/**
 * Clean up zombie workers (processing entries whose lock expired).
 * Call on every webhook request — fast due to partial index.
 * Returns number of entries cleaned up (0 is normal).
 */
export async function queueCleanupZombies(supabase: AnySupabase): Promise<number> {
  const { data, error } = await supabase.rpc("wa_queue_cleanup_zombies");

  if (error) {
    console.warn("[Queue] cleanup error:", error.message);
    return 0;
  }
  const count = typeof data === "number" ? data : 0;
  if (count > 0) {
    console.warn("[Queue] ⚠️ cleaned up", count, "zombie worker(s)");
  }
  return count;
}

// (queueGetRetrying dihapus 3 Jul 2026 — dead code; retry ditangani drainQueue.)
