/**
 * Permintaan ulasan Google ke tamu di hari check-out.
 *
 * Versi lama (edge function `send-review-request`, 7 Des 2026) tidak pernah
 * terkirim: pg_cron gagal membaca `app.settings.service_role_key` (8 dari 8
 * jadwal gagal), hanya mencari status `checked_out` (diisi untuk 4 booking
 * saja; booking selesai umumnya tetap `confirmed`), tanggal hari ini dalam
 * UTC, selalu teks bebas (ditolak Meta di luar jendela 24 jam), tanpa dedupe.
 *
 * Sekarang: route `/api/cron/review-requests` (pg_cron), satu pesan per
 * booking, teks bebas bila tamu chat dalam 23 jam terakhir, selain itu
 * template Meta (`WHATSAPP_REVIEW_TEMPLATE_NAME`). Modul ini murni — teruji
 * lewat `scripts/test-review-request.ts`.
 */

export const REVIEW_REQUEST_AGENT = "review-request";
export const REVIEW_LINK = "https://g.page/r/CcJj347h2ojvEBM/review";

/** Booking yang tamunya benar menginap; pending/expired/cancelled tidak. */
export const REVIEW_ELIGIBLE_STATUSES = ["confirmed", "checked_in", "checked_out"] as const;

/** Kirim setelah jam check-out (12.00) dan sebelum malam, WIB. */
export const REVIEW_SEND_START_HOUR_WIB = 13;
export const REVIEW_SEND_END_HOUR_WIB = 20;

/** Batas aman jendela 24 jam Meta untuk pesan bebas. */
export const REVIEW_TEXT_WINDOW_MS = 23 * 60 * 60_000;

/** Komplain dalam rentang ini membatalkan permintaan ulasan. */
export const REVIEW_COMPLAINT_LOOKBACK_MS = 14 * 24 * 60 * 60_000;

const WIB_OFFSET_MS = 7 * 60 * 60_000;

export function hourWIB(nowMs: number): number {
  return new Date(nowMs + WIB_OFFSET_MS).getUTCHours();
}

export interface ReviewCandidate {
  status: string | null;
  checkOut: string | null;
  alreadySent: boolean;
  hasRecentComplaint: boolean;
  /** Pesan masuk terakhir dari tamu (ISO), null bila belum pernah chat. */
  lastInboundAt: string | null;
  isStaff: boolean;
  /** Thread sedang di-handoff: ai_auto mati atau ai_paused_until masih di depan. */
  handoverPaused?: boolean;
}

export type ReviewDecision =
  | { send: true; channel: "text" | "template" }
  | {
      send: false;
      reason:
        | "status"
        | "not_checkout_today"
        | "already_sent"
        | "complaint"
        | "staff"
        | "handover"
        | "outside_hours"
        | "window_closed_no_template";
    };

export function planReviewRequest(
  c: ReviewCandidate,
  input: { nowMs: number; todayWib: string; templateConfigured: boolean },
): ReviewDecision {
  if (
    !REVIEW_ELIGIBLE_STATUSES.includes(
      String(c.status ?? "") as (typeof REVIEW_ELIGIBLE_STATUSES)[number],
    )
  ) {
    return { send: false, reason: "status" };
  }
  if (c.checkOut !== input.todayWib) return { send: false, reason: "not_checkout_today" };
  if (c.alreadySent) return { send: false, reason: "already_sent" };
  if (c.isStaff) return { send: false, reason: "staff" };
  if (c.handoverPaused) return { send: false, reason: "handover" };
  if (c.hasRecentComplaint) return { send: false, reason: "complaint" };
  const hour = hourWIB(input.nowMs);
  if (hour < REVIEW_SEND_START_HOUR_WIB || hour >= REVIEW_SEND_END_HOUR_WIB) {
    return { send: false, reason: "outside_hours" };
  }
  const last = Date.parse(String(c.lastInboundAt ?? ""));
  if (Number.isFinite(last) && input.nowMs - last < REVIEW_TEXT_WINDOW_MS)
    return { send: true, channel: "text" };
  if (input.templateConfigured) return { send: true, channel: "template" };
  return { send: false, reason: "window_closed_no_template" };
}

/** Nama panggilan: kata pertama dari nama tamu, tanpa label seperti "Bapak". */
export function guestFirstName(fullName: string | null | undefined): string {
  const words = String(fullName ?? "")
    .replace(/[^\p{L}\p{M}\s'.-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => !/^(bapak|ibu|bpk|bu|pak|mas|mbak|mba|kak|sdr|sdri|tn|ny)\.?$/i.test(w));
  const first = words[0] ?? "";
  if (!first) return "";
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

export function buildReviewRequestText(
  guestName: string | null | undefined,
  propertyName: string,
): string {
  const name = guestFirstName(guestName);
  return (
    `Halo Kak${name ? ` ${name}` : ""}, terima kasih banyak sudah menginap di ${propertyName} 🙏\n\n` +
    "Semoga menginapnya menyenangkan. Kalau ada waktu, kami akan sangat berterima kasih " +
    `bila Kakak berkenan memberi ulasan di Google Maps:\n${REVIEW_LINK}\n\n` +
    "Ulasan Kakak sangat berarti bagi kami. Sampai jumpa di kunjungan berikutnya! ✨"
  );
}

/** Parameter template: {{1}} = nama panggilan tamu. */
export function reviewTemplateParams(guestName: string | null | undefined): string[] {
  return [guestFirstName(guestName) || "Kakak"];
}

/** Teks yang dicatat di inbox untuk kiriman template (isi template ada di Meta). */
export function reviewTemplateLogBody(guestName: string | null | undefined): string {
  return `Permintaan ulasan Google (template) untuk ${guestFirstName(guestName) || "tamu"}: ${REVIEW_LINK}`;
}

export function reviewTemplateConfig(
  env: Record<string, string | undefined> = process.env,
): { name: string; language: string } | null {
  const name = String(env.WHATSAPP_REVIEW_TEMPLATE_NAME ?? "").trim();
  if (!name) return null;
  return { name, language: String(env.WHATSAPP_REVIEW_TEMPLATE_LANG ?? "").trim() || "id" };
}
