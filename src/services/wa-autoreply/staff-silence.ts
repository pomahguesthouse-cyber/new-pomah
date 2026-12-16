/**
 * Setelah staf membalas manual, bot diam selama jendela ini.
 * Angka ini sengaja satu konstanta supaya mudah diubah.
 */
export const STAFF_REPLY_SILENCE_MS = 60 * 60 * 1000;

/**
 * Angka menit dari AI Lab. `null` = tidak di-set (bukan 0).
 * `Number(null) === 0`, jadi null tidak boleh langsung dipakai sebagai menit.
 */
export function parseAutoPauseMinutes(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

/**
 * Jeda setelah balasan staf.
 * Kosong → 60 menit. 0 = memang dimatikan.
 * 1–59 menit dinaikkan ke 60: setelan produksi 1 menit (PR #174) membuat
 * balasan inbox 02:44 UTC sudah kedaluwarsa saat tamu menulis 02:49.
 * Di atas 60 menit ikut angka itu.
 */
export function staffSilenceMsFromMinutes(minutes: number | null): number {
  if (minutes === null) return STAFF_REPLY_SILENCE_MS;
  if (minutes <= 0) return 0;
  return Math.max(minutes, STAFF_REPLY_SILENCE_MS / 60_000) * 60_000;
}

type OutboundMeta = Record<string, unknown>;

function asMeta(value: unknown): OutboundMeta | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as OutboundMeta;
}

/**
 * Outbound manusia (bukan bot/ack). Selaras dengan penanda yang sudah dipakai
 * worker: is_native_human, source whatsapp_native, atau tanpa agent dan bukan otomatis.
 */
export function isStaffOutboundMetadata(metadata: unknown): boolean {
  const md = asMeta(metadata);
  if (!md) return false;
  if (md.is_ack === true || md.handoff_ack === true || md.is_automated === true) return false;
  // Balasan dari inbox admin (bukan gelembung bot). Dicek sebelum pola "ai"
  // supaya source `admin_inbox` tidak tertukar dengan balasan otomatis.
  if (md.is_manual_admin === true) return true;
  const source = typeof md.source === "string" ? md.source : "";
  if (source === "admin_inbox" || source === "whatsapp_native" || md.is_native_human === true) return true;
  if (md.agent || md.agent_key) return false;
  if (/bot|autoreply|orchestrator|\bai\b/i.test(source)) return false;
  return md.is_automated !== true;
}

/**
 * Cek ulang tepat sebelum kirim. Jeda yang muncul setelah giliran ini mulai
 * (staf membalas di inbox) membatalkan balasan yang sudah disusun.
 * Kalimat handoff yang baru ditulis giliran ini tetap boleh terkirim,
 * kecuali staf sendiri sudah berbicara di tengah giliran itu.
 */
export function shouldSuppressGuestSendForStaffPause(input: {
  aiPausedUntil?: string | null;
  now?: number;
  handoffSentenceThisTurn?: boolean;
  staffSpokeDuringTurn?: boolean;
}): boolean {
  if (input.staffSpokeDuringTurn) return true;
  if (input.handoffSentenceThisTurn) return false;
  const until = Date.parse(input.aiPausedUntil ?? "");
  return Number.isFinite(until) && until > (input.now ?? Date.now());
}

/** Selisih wajar antara jam kirim pesan staf dan jam jeda ditulis ke thread. */
const BYPASS_TOLERANCE_MS = 5 * 60_000;

/**
 * Jeda thread yang masih berlaku untuk giliran ini.
 *
 * Konfirmasi booking yang sengaja dilewatkan dari jeda staf (`bypassUntil` =
 * akhir jeda staf saat giliran mulai) tidak boleh dibatalkan oleh jeda yang
 * sama di pagar berikutnya. Jeda yang lebih panjang dari itu (serah-terima ke
 * admin) tetap berlaku.
 */
export function effectivePauseForTurn(
  aiPausedUntil: string | null | undefined,
  bypassUntil: string | null | undefined,
): string | null {
  const pause = aiPausedUntil ?? null;
  if (!pause || !bypassUntil) return pause;
  const pauseAt = Date.parse(pause);
  const bypassAt = Date.parse(bypassUntil);
  if (!Number.isFinite(pauseAt) || !Number.isFinite(bypassAt)) return pause;
  return pauseAt <= bypassAt + BYPASS_TOLERANCE_MS ? null : pause;
}

export type SilenceMessage = {
  direction?: string | null;
  sent_at?: string | null;
  metadata?: unknown;
  body?: string | null;
};

/**
 * Penanda di metadata pesan staf: "Kembalikan ke AI" sudah ditekan setelah
 * pesan ini, jadi pesan ini tidak lagi membuat bot diam.
 */
export const SILENCE_RELEASED_KEY = "silence_released_at";

/** Perintah staf di chat tamu untuk menyalakan bot lagi. */
export function isAiResumeCommand(body: unknown): boolean {
  return typeof body === "string" && body.trim().toLowerCase() === "/ai";
}

function isReleased(metadata: unknown): boolean {
  const md = asMeta(metadata);
  return !!md && typeof md[SILENCE_RELEASED_KEY] === "string";
}

/** Waktu perintah /ai staf terbaru (ms), atau null. */
export function latestAiResumeAt(messages: SilenceMessage[], now = Date.now()): number | null {
  let latest: number | null = null;
  for (const m of messages) {
    if (m.direction !== "out" || !isAiResumeCommand(m.body)) continue;
    if (!isStaffOutboundMetadata(m.metadata)) continue;
    const sent = Date.parse(m.sent_at ?? "");
    if (!Number.isFinite(sent) || sent > now) continue;
    if (latest === null || sent > latest) latest = sent;
  }
  return latest;
}

/**
 * ISO akhir diam, atau null bila tidak ada balasan staf dalam jendela.
 *
 * `windowMs` = setelan "auto-pause setelah balasan staf" di AI Lab (0 = mati).
 * Pesan staf yang sudah dilepas lewat "Kembalikan ke AI", dan pesan staf yang
 * terkirim sebelum/bersamaan perintah /ai, tidak dihitung.
 */
export function staffSilenceUntil(
  messages: SilenceMessage[],
  now = Date.now(),
  windowMs: number = STAFF_REPLY_SILENCE_MS,
): string | null {
  if (!(windowMs > 0)) return null;
  const cutoff = now - windowMs;
  const resumeAt = latestAiResumeAt(messages, now);
  let latest: number | null = null;
  for (const message of messages) {
    if (message.direction !== "out") continue;
    if (!isStaffOutboundMetadata(message.metadata)) continue;
    if (isReleased(message.metadata)) continue;
    const sent = Date.parse(message.sent_at ?? "");
    if (!Number.isFinite(sent) || sent < cutoff || sent > now) continue;
    if (resumeAt !== null && sent <= resumeAt) continue;
    if (latest === null || sent > latest) latest = sent;
  }
  if (latest === null) return null;
  return new Date(latest + windowMs).toISOString();
}

type Db = { from: (t: string) => any };

/**
 * Jendela diam dari AI Lab (`properties.ai_lab_config.humanTakeover.autoPauseMinutes`).
 * Tidak terbaca → default STAFF_REPLY_SILENCE_MS.
 */
export async function resolveStaffSilenceMs(db: Db): Promise<number> {
  try {
    const { data } = await db
      .from("properties")
      .select("ai_lab_config")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    const raw = (data as { ai_lab_config?: { humanTakeover?: { autoPauseMinutes?: unknown } } } | null)
      ?.ai_lab_config?.humanTakeover?.autoPauseMinutes;
    return staffSilenceMsFromMinutes(parseAutoPauseMinutes(raw));
  } catch {
    /* pakai default */
  }
  return STAFF_REPLY_SILENCE_MS;
}

/**
 * "Kembalikan ke AI": tandai balasan staf terbaru di thread ini supaya tidak
 * lagi membuat bot diam. Mengembalikan jumlah pesan yang ditandai.
 */
export async function releaseStaffSilence(
  db: Db,
  threadId: string,
  now = new Date(),
  lookbackMs = 24 * 60 * 60 * 1000,
): Promise<number> {
  const since = new Date(now.getTime() - lookbackMs).toISOString();
  const { data } = await db
    .from("whatsapp_messages")
    .select("id, metadata")
    .eq("thread_id", threadId)
    .eq("direction", "out")
    .gte("sent_at", since);
  let released = 0;
  for (const row of (Array.isArray(data) ? data : []) as Array<{ id: string; metadata: unknown }>) {
    if (!isStaffOutboundMetadata(row.metadata) || isReleased(row.metadata)) continue;
    const md = { ...(asMeta(row.metadata) ?? {}), [SILENCE_RELEASED_KEY]: now.toISOString() };
    const { error } = await db.from("whatsapp_messages").update({ metadata: md }).eq("id", row.id);
    if (!error) released += 1;
  }
  return released;
}
