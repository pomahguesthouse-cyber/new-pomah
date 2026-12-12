/**
 * Permintaan jam datang / check-in awal / check-out telat.
 *
 * Jalur ketersediaan hanya membaca tanggal ("hari ini" → 1 malam) dan
 * menelan jam ("cekin pukul 04.00"). FAQ tarif per jam juga tidak dipakai
 * untuk permintaan operasional hari ini: jangan menjanjikan early check-in
 * atau biaya. Jam standar hanya disebut bila properti menyimpannya.
 * Konfirmasi kesiapan kamar adalah tugas staf.
 */

import { isClearThanks } from "@/ai/router/message-gates";
import { shouldUseDeterministicAvailability } from "@/services/wa-autoreply/message-parsers";

export type ArrivalDirection = "in" | "out";

export interface PendingStaffCheck {
  key: string;
  direction: ArrivalDirection;
  /** Kosong bila handoff umum ("cek dengan tim") tanpa jam. */
  requestedLabel: string;
  room: string | null;
  urgent: boolean;
  alertedAt: string;
  expiresAt: string;
  standardTime: string | null;
}

export interface ArrivalStaffAlert {
  pending: PendingStaffCheck;
  trigger: string;
  requestedTime: string;
  room: string | null;
  standardTime: string | null;
  urgent: boolean;
  direction: ArrivalDirection;
  /** Default arrival_time_request. Pengembalian kunci memakai jenis sendiri. */
  handoffKind?: "arrival_time_request" | "checkout_key_return";
}

export interface ArrivalTurnPlan {
  /** Modul ini yang menyusun balasan (atau menambal balasan ketersediaan). */
  applies: boolean;
  reply: string | null;
  intent: string | null;
  /** State yang harus tetap tersimpan. Terima kasih tidak mengosongkannya. */
  pending: PendingStaffCheck | null;
  /** Null bila tidak perlu alert baru (termasuk dedupe). */
  alert: ArrivalStaffAlert | null;
}

const EARLY_FEE_RE =
  /\b(early\s*check\s*[- ]?in|check\s*[- ]?in\s+(?:lebih\s+)?(?:awal|pagi|cepat)|masuk\s+(?:kamar\s+)?lebih\s+(?:awal|pagi)|datang\s+lebih\s+(?:awal|pagi))\b/i;
const LATE_FEE_RE =
  /\b(late\s*check\s*[- ]?out|check\s*[- ]?out\s+(?:lebih\s+)?(?:siang|sore|lambat|telat)|keluar\s+lebih\s+(?:siang|sore)|perpanjang\s+(?:jam|waktu))\b/i;
const SAME_DAY_RE =
  /\b(hari ini|pagi ini|siang ini|sore ini|malam ini|nanti malam|dini hari)\b/i;
const SLANG_CHECK_RE = /\b(?:cekin|cek[\s-]*in|cekout|cek[\s-]*out)\b/i;
const AVAILABILITY_RE =
  /\b(ready|tersedia|available|avail|kosong|ada kamar)\b/i;
const WEEKDAY_RE =
  /\b(senin|selasa|rabu|kamis|juma?t|jum'?at|sabtu|minggu|ahad)\b/i;
const IN_RE =
  /\b(cekin|cek[\s-]*in|check[\s-]*in|checkin|datang|tiba|sampai|sampe|nyampe|early\s*check)\b/i;
const OUT_RE =
  /\b(cekout|cek[\s-]*out|check[\s-]*out|checkout|late\s*check)\b/i;
const CHECKIN_PAGI_RE = /\b(?:check[\s-]*in|checkin|cekin|cek[\s-]*in)\s+pagi\b/i;
const CHECKOUT_LATER_RE = /\b(?:check[\s-]*out|checkout|cekout|cek[\s-]*out)\s+(?:sore|siang|telat|lambat)\b/i;

const URGENT_WINDOW_MS = 3 * 60 * 60 * 1000;
const PENDING_HOLD_MS = 6 * 60 * 60 * 1000;

function normalize(text: string): string {
  return (text ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** "early check-in jam 9 pagi" tetap di FAQ tarif. Permintaan operasional tidak. */
export function leaveToHourlyFeePolicy(message: string): boolean {
  const text = normalize(message);
  const early = EARLY_FEE_RE.test(text);
  const late = LATE_FEE_RE.test(text);
  if (early === late) return false;
  if (hasTimeRange(text)) return false;
  if (SAME_DAY_RE.test(text)) return false;
  if (SLANG_CHECK_RE.test(text)) return false;
  if (AVAILABILITY_RE.test(text)) return false;
  if (CHECKIN_PAGI_RE.test(text) && !hasRealClock(text)) return false;
  return true;
}

function hasRealClock(text: string): boolean {
  return /(?:\b(?:jam|pukul)\s*\d{1,2}|\b\d{1,2}[.:]\d{2})/i.test(text);
}

function hasTimeRange(text: string): boolean {
  return /\d{1,2}(?:[.:]\d{2})?\s*(?:pagi|siang|sore|malam)?\s*[-–—]\s*(?:(?:jam|pukul)\s*)?\d{1,2}/i.test(text);
}

interface ParsedClock {
  hour: number;
  minute: number;
}

function applySuffix(hour: number, suffix: string | undefined, direction: ArrivalDirection, hadMinutes: boolean): number | null {
  let h = hour;
  const suf = (suffix ?? "").toLowerCase();
  if (suf === "pagi") {
    if (h === 12) h = 0;
  } else if (suf === "siang" || suf === "sore" || suf === "malam") {
    if (h < 12) h += 12;
  } else if (!hadMinutes && direction === "out" && h > 0 && h < 12) {
    h += 12;
  }
  if (!Number.isInteger(h) || h < 0 || h > 23) return null;
  return h;
}

function readClock(hourRaw: string, minuteRaw: string | undefined, suffix: string | undefined, direction: ArrivalDirection): ParsedClock | null {
  const hour = Number(hourRaw);
  const minute = minuteRaw === undefined || minuteRaw === "" ? 0 : Number(minuteRaw);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  const adjusted = applySuffix(hour, suffix, direction, minuteRaw !== undefined && minuteRaw !== "");
  if (adjusted === null) return null;
  return { hour: adjusted, minute };
}

function formatClock(clock: ParsedClock): string {
  return `${String(clock.hour).padStart(2, "0")}.${String(clock.minute).padStart(2, "0")}`;
}

function parseClocks(text: string, direction: ArrivalDirection): { start: ParsedClock; end: ParsedClock | null } | null {
  const range = text.match(
    /\b(?:jam|pukul)\s*(\d{1,2})(?:[.:](\d{2}))?(?:\s*(pagi|siang|sore|malam))?\s*[-–—]\s*(?:(?:jam|pukul)\s*)?(\d{1,2})(?:[.:](\d{2}))?(?:\s*(pagi|siang|sore|malam))?/i,
  ) ?? text.match(
    /\b(\d{1,2})[.:](\d{2})(?:\s*(pagi|siang|sore|malam))?\s*[-–—]\s*(\d{1,2})[.:](\d{2})(?:\s*(pagi|siang|sore|malam))?/i,
  );
  if (range) {
    const start = readClock(range[1]!, range[2], range[3], direction);
    const end = readClock(range[4]!, range[5], range[6], direction);
    if (start) return { start, end };
  }
  const one = text.match(
    /\b(?:jam|pukul)\s*(\d{1,2})(?:[.:](\d{2}))?(?:\s*(pagi|siang|sore|malam))?/i,
  ) ?? text.match(/\b(\d{1,2})[.:](\d{2})(?:\s*(pagi|siang|sore|malam))?/i);
  if (!one) return null;
  const start = readClock(one[1]!, one[2], one[3], direction);
  return start ? { start, end: null } : null;
}

export function configuredStandardTime(
  property: Record<string, unknown> | null | undefined,
  direction: ArrivalDirection,
): string | null {
  const p = property ?? {};
  const raw = direction === "in"
    ? (p.check_in_time ?? p.checkin_time)
    : (p.check_out_time ?? p.checkout_time);
  if (typeof raw !== "string") return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${match[2]}`;
}

function timeToMinutes(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export interface ParsedArrivalRequest {
  direction: ArrivalDirection;
  label: string;
  start: ParsedClock | null;
  end: ParsedClock | null;
  needsStaff: boolean;
  standardTime: string | null;
}

export function parseArrivalTimeRequest(
  message: string,
  property?: Record<string, unknown> | null,
): ParsedArrivalRequest | null {
  const text = normalize(message);
  if (!text || leaveToHourlyFeePolicy(text)) return null;
  const wantsIn = IN_RE.test(text) || CHECKIN_PAGI_RE.test(text);
  const wantsOut = OUT_RE.test(text) || CHECKOUT_LATER_RE.test(text);
  if (!wantsIn && !wantsOut) return null;
  if (WEEKDAY_RE.test(text) && !hasRealClock(text)) return null;

  const direction: ArrivalDirection = wantsOut && !wantsIn ? "out" : "in";
  const clocks = parseClocks(text, direction);
  const bareEarly = !clocks && CHECKIN_PAGI_RE.test(text);
  const bareLate = !clocks && CHECKOUT_LATER_RE.test(text);
  if (!clocks && !bareEarly && !bareLate) return null;

  const standardTime = configuredStandardTime(property, direction);
  const standardMin = timeToMinutes(standardTime);
  const startMin = clocks ? clocks.start.hour * 60 + clocks.start.minute : null;
  let needsStaff = true;
  if (startMin !== null && standardMin !== null) {
    needsStaff = direction === "in" ? startMin < standardMin : startMin > standardMin;
  } else if (!clocks) {
    needsStaff = true;
  } else if (standardMin === null) {
    needsStaff = true;
  }

  let label = "";
  if (clocks?.end) label = `${formatClock(clocks.start)}–${formatClock(clocks.end)}`;
  else if (clocks) label = formatClock(clocks.start);
  else if (bareEarly) label = "pagi";
  else if (bareLate) label = direction === "out" ? "lebih lambat" : "pagi";

  return {
    direction,
    label,
    start: clocks?.start ?? null,
    end: clocks?.end ?? null,
    needsStaff,
    standardTime,
  };
}

function wibParts(now: Date): { year: number; month: number; day: number; date: string } {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const bag = Object.fromEntries(fmt.formatToParts(now).map((part) => [part.type, part.value]));
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    date: `${bag.year}-${bag.month}-${bag.day}`,
  };
}

/** Millidetik UTC untuk jam di hari WIB `now` (jam 0–23). */
function wibClockToMs(now: Date, hour: number, minute: number): number {
  const w = wibParts(now);
  return Date.UTC(w.year, w.month - 1, w.day, hour - 7, minute, 0, 0);
}

export function arrivalLeadMs(request: ParsedArrivalRequest, now: Date, message: string): number | null {
  if (!request.start) return null;
  const sameDay = SAME_DAY_RE.test(normalize(message));
  let start = wibClockToMs(now, request.start.hour, request.start.minute);
  const delta = start - now.getTime();
  if (!sameDay && delta < -URGENT_WINDOW_MS) start += 24 * 60 * 60 * 1000;
  return start - now.getTime();
}

export function isArrivalUrgent(request: ParsedArrivalRequest, now: Date, message: string): boolean {
  const lead = arrivalLeadMs(request, now, message);
  if (lead === null) return false;
  return lead <= URGENT_WINDOW_MS && lead >= -URGENT_WINDOW_MS;
}

function requestedEndMs(request: ParsedArrivalRequest, now: Date, message: string): number | null {
  const clock = request.end ?? request.start;
  if (!clock) return null;
  const sameDay = SAME_DAY_RE.test(normalize(message));
  let end = wibClockToMs(now, clock.hour, clock.minute);
  if (!sameDay && end - now.getTime() < -URGENT_WINDOW_MS) end += 24 * 60 * 60 * 1000;
  return end;
}

export function offeredRoomFromReply(reply: string | null | undefined): string | null {
  const text = (reply ?? "").trim();
  if (!text) return null;
  const listed = text.match(/^[-•]\s*([^:\n]+):/m);
  if (listed?.[1]?.trim()) return listed[1].trim();
  const named = text.match(
    /\b((?:Family(?:\s+Suite)?|Deluxe|Single|Twin|Double|Superior|Standard)(?:\s+Room)?(?:\s+\d{2,4})?)\b/,
  );
  return named?.[1]?.trim() ?? null;
}

function whenPhrase(request: ParsedArrivalRequest): string {
  if (!request.label) return "";
  return /^\d/.test(request.label) ? `pukul ${request.label}` : request.label;
}

function guestNote(request: ParsedArrivalRequest): string {
  const what = request.direction === "in" ? "Check-in" : "Check-out";
  const lines: string[] = [];
  if (request.standardTime) {
    lines.push(`${what} standar kami pukul ${request.standardTime}.`);
  }
  const when = whenPhrase(request);
  if (request.needsStaff) {
    lines.push(
      `Untuk ${what.toLowerCase()}${when ? ` ${when}` : ""}, tim yang mengonfirmasi kesiapan kamarnya ya, Kak. Mohon ditunggu.`,
    );
  } else if (when && request.standardTime) {
    lines.push(
      request.direction === "in"
        ? `Kedatangan ${when} masih setelah jam check-in standar, Kak.`
        : `Check-out ${when} masih sebelum jam check-out standar, Kak.`,
    );
  }
  return lines.join("\n");
}

export function readPendingStaffCheck(slots: unknown, now = new Date()): PendingStaffCheck | null {
  if (!slots || typeof slots !== "object") return null;
  const raw = (slots as { pendingStaffCheck?: unknown }).pendingStaffCheck;
  return activePending(raw, now);
}

export function activePending(raw: unknown, now = new Date()): PendingStaffCheck | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<PendingStaffCheck>;
  if (row.direction !== "in" && row.direction !== "out") return null;
  if (typeof row.key !== "string" || !row.key) return null;
  const expires = Date.parse(row.expiresAt ?? "");
  if (!Number.isFinite(expires) || expires <= now.getTime()) return null;
  return {
    key: row.key,
    direction: row.direction,
    requestedLabel: typeof row.requestedLabel === "string" ? row.requestedLabel : "",
    room: typeof row.room === "string" && row.room.trim() ? row.room.trim() : null,
    urgent: row.urgent === true,
    alertedAt: typeof row.alertedAt === "string" ? row.alertedAt : now.toISOString(),
    expiresAt: new Date(expires).toISOString(),
    standardTime: typeof row.standardTime === "string" && row.standardTime.trim() ? row.standardTime.trim() : null,
  };
}

export function thanksWhilePendingReply(pending: PendingStaffCheck): string {
  if (pending.requestedLabel) {
    return "Baik, Kak. Tim kami akan mengonfirmasi permintaan jamnya sebentar lagi ya.";
  }
  return "Baik, Kak. Tim kami akan mengonfirmasi sebentar lagi ya.";
}

export function isClosingThanks(message: string): boolean {
  return isClearThanks(message);
}

function buildPending(
  request: ParsedArrivalRequest,
  message: string,
  now: Date,
  room: string | null,
  urgent: boolean,
): PendingStaffCheck {
  const day = wibParts(now).date;
  const end = requestedEndMs(request, now, message);
  const hold = now.getTime() + PENDING_HOLD_MS;
  const afterRequest = end === null ? hold : end + URGENT_WINDOW_MS;
  return {
    key: `${request.direction}:${request.label}:${day}`,
    direction: request.direction,
    requestedLabel: request.label,
    room,
    urgent,
    alertedAt: now.toISOString(),
    expiresAt: new Date(Math.max(hold, afterRequest)).toISOString(),
    standardTime: request.standardTime,
  };
}

export function pendingFromStaffDeferral(now = new Date()): PendingStaffCheck {
  return {
    key: `staff-defer:${wibParts(now).date}`,
    direction: "in",
    requestedLabel: "",
    room: null,
    urgent: false,
    alertedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + PENDING_HOLD_MS).toISOString(),
    standardTime: null,
  };
}

export function planGuestArrivalTurn(input: {
  message: string;
  property?: Record<string, unknown> | null;
  now?: Date;
  availabilityReply?: string | null;
  pending?: PendingStaffCheck | null;
  offeredRoom?: string | null;
  /**
   * false = jalur ketersediaan belum dicoba, jadi pesan yang juga menanya
   * kamar dikembalikan ke jalur itu (supaya harga tidak hilang).
   */
  availabilityAttempted?: boolean;
}): ArrivalTurnPlan {
  const now = input.now ?? new Date();
  const pending = activePending(input.pending, now);
  const empty: ArrivalTurnPlan = { applies: false, reply: null, intent: null, pending, alert: null };

  if (pending && isClosingThanks(input.message)) {
    return {
      applies: true,
      reply: thanksWhilePendingReply(pending),
      intent: "thanks_pending_staff",
      pending,
      alert: null,
    };
  }

  const request = parseArrivalTimeRequest(input.message, input.property);
  if (!request) return empty;

  const availabilityReply = (input.availabilityReply ?? "").trim();
  const asksAvailability = shouldUseDeterministicAvailability(input.message);
  if (!availabilityReply && asksAvailability && !input.availabilityAttempted) return empty;

  const room = (input.offeredRoom ?? "").trim() || offeredRoomFromReply(availabilityReply) || pending?.room || null;
  const urgent = request.needsStaff && isArrivalUrgent(request, now, input.message);
  const note = guestNote(request);
  if (!note) return empty;

  const reply = availabilityReply ? `${availabilityReply}\n\n${note}` : note;
  let alert: ArrivalStaffAlert | null = null;
  let nextPending = pending;

  if (request.needsStaff) {
    const created = buildPending(request, input.message, now, room, urgent);
    const duplicate = pending?.key === created.key;
    nextPending = duplicate ? pending : created;
    if (!duplicate) {
      const when = request.label || (request.direction === "in" ? "check-in" : "check-out");
      alert = {
        pending: created,
        trigger: `[${urgent ? "URGENT" : "BIASA"}] ${request.direction === "in" ? "check-in" : "check-out"} ${when} | kamar: ${room ?? "-"} | ${normalize(input.message).slice(0, 240)}`,
        requestedTime: request.label || "-",
        room,
        standardTime: request.standardTime,
        urgent,
        direction: request.direction,
      };
    }
  }

  return {
    applies: true,
    reply,
    intent: request.needsStaff ? "arrival_time_staff_check" : "arrival_time_note",
    pending: nextPending,
    alert,
  };
}
