/**
 * Flexible Slot Extractor.
 *
 * Mengekstrak SEMUA kemungkinan slot dari setiap pesan user sekaligus,
 * bukan hanya slot yang sedang "ditunggu" oleh state machine.
 *
 * Contoh:
 *   "dewasa 5 anak 2" → { adults: 5, children: 2 }
 *   "3 orang dewasa" → { adults: 3, children: 0 }
 *   "kami bertiga" → { adults: 3, children: 0 }
 *   "atas nama: Cindyaz Galuh Nialifia" → { guest_name: "Cindyaz Galuh Nialifia" }
 *   "bisa dp dulu?" → { is_payment_question: true }
 *   "minta norek" → { is_bank_account_request: true }
 *
 * Pure function — tanpa I/O, tanpa database call.
 */

import {
  findMentionedRoomType,
  looksLikePersonName,
  normalizeRoomName,
} from "./booking-machine";
import { todayWIB, fmtDateID } from "@/lib/date";
import { nowForStayParsing, resolveIdDate, resolveRelativeDayRange } from "@/lib/id-date";
import { extractRequestedExtraBeds } from "./extra-bed-parser";
import { MAX_STATED_PARTY, readGuestCount, stripBotExampleText } from "@/lib/guest-party";
import { formatGuestNameForSummary, guestNameSafeForThreadDisplay } from "./booking-summary-text";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ExtractedSlots {
  guest_name?: string;
  email?: string;
  phone?: string;
  adults?: number;
  children?: number;
  /** Usia anak yang disebut tamu. Bukan jumlah anak. */
  childAges?: number[];
  check_in?: string;   // YYYY-MM-DD
  check_out?: string;  // YYYY-MM-DD
  /** Check-out ditebak +1 hari dari satu tanggal. Jangan langsung jadi ringkasan. */
  checkout_assumed?: boolean;
  room_type?: string;  // matched room type name
  room_type_id?: string;
  room_quantity?: number;
  extra_beds?: number;
  special_notes?: string;
  // Signal fields — bukan data slot, tapi sinyal perilaku
  is_payment_question?: boolean;
  is_bank_account_request?: boolean;
  is_invoice_request?: boolean;
  is_checkin_policy?: boolean;
  is_room_detail_question?: boolean;
  is_skip_email?: boolean;
  is_early_arrival?: boolean;
}

// ─── Patterns ─────────────────────────────────────────────────────────────────

/**
 * Pola nama setelah label.
 * - Label eksplisit ("atas nama", "a/n", "nama saya", "namaku"): titik dua
 *   OPSIONAL — tamu nyata menulis "atas nama Lutfi Jihan Priyanti" tanpa ":".
 * - Label ambigu ("nama", "name"): titik dua tetap WAJIB agar kalimat seperti
 *   "nama hotelnya apa" tidak salah tangkap.
 */
const NAME_LABEL_PATTERN =
  /(?:(?:atas\s+nama|a\s*\/\s*n|nama\s+saya|namaku)\s*(?::\s*|\s+)|(?:nama|name)\s*:\s*)(.+)/i;

/** Label nama di awal baris, termasuk bullet ringkasan `• Nama:` dan label template. */
const LINE_NAME_LABEL_RE =
  /^(?:(?:atas\s+nama|a\s*\/\s*n|nama\s+saya|namaku)\s*(?::\s*|\s+)|(?:nama\s+lengkap\s+tamu|nama\s+lengkap|nama\s+tamu|lengkap\s+tamu)\s*[:\-–—]?\s*|(?:nama|name)\s*:\s*)(.+)$/i;

const NUMBERED_ANSWER_RE = /^(\d+)[\.\)]\s*(.+)$/;

/**
 * Baris/nilai yang merupakan template bot, bukan nama tamu.
 * "Nama lengkap tamu" dan "Data booking sementara" tidak boleh lolos.
 */
const TEMPLATE_GUEST_NAME_RE =
  /^(?:data\s+booking\s+sementara|mohon\s+lengkapi(?:\s+data)?(?:\s+berikut)?(?:\s+untuk\s+melanjutkan(?:\s+reservasi)?)?|berikut\s+ringkasan(?:nya)?|data\s+pemesanan(?:\s+sudah\s+lengkap)?|nama\s+lengkap(?:\s+tamu)?|lengkap\s+tamu|tipe\s+kamar|jumlah\s+tamu(?:\s*\([^)]*\))?|tanggal\s+check[\s-]*in(?:\s*(?:&|dan)\s*check[\s-]*out)?|nomor(?:\s+(?:telepon|hp|wa))?|no\.?\s*hp|check[\s-]*in|check[\s-]*out|kamar|dewasa|anak)$/i;

const TEMPLATE_LINE_RE =
  /^(?:data\s+booking\s+sementara|mohon\s+lengkapi\s+data|berikut\s+ringkasan|data\s+pemesanan|kalau\s+datanya\s+sudah\s+sesuai|kalau\s+ada\s+yang\s+ingin|kakak\s+bisa\s+mengetikkan)\b/i;

const FIELD_LABEL_LINE_RE =
  /^(?:kamar|check[\s-]*in|check[\s-]*out|no\.?\s*hp|no\.?\s*wa|dewasa|anak|usia\s+anak|email|durasi|harga|total|pembayaran|extra\s*bed|rincian|jumlah\s+tamu)\s*:/i;

/** Honorifik yang harus dibuang dari nama */
const HONORIFIC_RE = /\b(kak|kakak|mba|mbak|mas|pak|bu|bro|sis|bang|kk)\b/gi;

/**
 * Kata pengisi di EKOR kalimat yang bukan bagian nama — "ya minn", "dong",
 * "gan", dsb. Dipotong berulang hanya dari akhir string (bukan tengah) agar
 * nama seperti "Yanti" tidak rusak. Catatan: "min+" berisiko sangat kecil pada
 * nama asing berakhiran "Min", tapi dalam konteks WA jauh lebih sering berarti
 * "admin". Dipakai juga oleh booking-machine (cleanNameCandidate).
 */
export const TRAILING_FILLER_RE =
  /(?:\s+(?:y+a+|min+|admin|dong|donk|deh|gan|om|bos+|ka|nya|aja|saja|dulu|oke?|okey|sip|thanks|makasih))+$/i;

/** Email regex */
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;

/** Pola skip email */
const SKIP_EMAIL_RE =
  /^(?:-+|lewati|skip|skipp?ed|nanti(?: saja| aja)?|tidak(?: ada| punya| usah)?|gak(?: ada| punya)?|ga(?: ada| punya)?|ngga(?: ada| punya)?|enggak|kosong|no(?:ne)?|tidak mau|tidak perlu|tanpa email)\.?$/i;

/** Nomor telepon Indonesia */
const PHONE_RE = /(?:\+62|62|0)[2-9][0-9]{7,11}/;
const PHONE_WITH_SEPARATORS_RE = /(?:\+62|62|0)[\s\-().]*[2-9](?:[\s\-().]*[0-9]){7,11}/g;

/** Bulan Indonesia → index (0-based) */
/*
 * BULAN_MAP lokal dihapus 7 Agu 2026 (audit — B6). Pemetaan nama bulan,
 * toleransi typo, rollover tahun, dan validasi tanggal nyata sekarang hidup
 * di @/lib/id-date bersama jalur WhatsApp dan availability tool.
 */

// ─── Signal patterns ──────────────────────────────────────────────────────────

const PAYMENT_QUESTION_RE =
  /\b(bisa dp|dp dulu|bayar berapa dulu|uang muka|down ?payment|dp minimal|dp berapa|cara bayar|metode (?:pembayaran|bayar)|bayar(?:nya)? (?:gimana|bagaimana|berapa)|kebijakan (?:pembayaran|bayar)|bayar di tempat|lunas di tempat|tidak bisa bayar di tempat)\b/i;

const BANK_ACCOUNT_RE =
  /\b(norek|no\.?\s*rek|nomor rekening|nomer rekening|transfer (?:ke ?mana|kemana|ke bank apa)|rekening (?:apa|bank|mana)|minta.{0,10}(?:norek|rekening))\b/i;

const INVOICE_RE =
  /\b(minta invoice|kirim(?:kan)? invoice|butuh invoice|invoice(?:nya)?|kwitansi|bukti (?:booking|pemesanan|reservasi))\b/i;

const CHECKIN_POLICY_RE =
  /\b(jam check[ -]?in|check[ -]?in jam|early check[ -]?in|late check[ -]?out|jam berapa (?:check|cek)|checkout jam|bisa check[ -]?in (?:lebih awal|pagi|jam)|boleh late)\b/i;

const ROOM_DETAIL_RE =
  /\b(wifi|wi-fi|parkir|sarapan|breakfast|kolam|pool|fasilitas|amenities|lantai berapa|view|pemandangan|kamar mandi|bathroom)\b/i;

const EARLY_ARRIVAL_RE =
  /\b(datang lebih awal|sampai (?:lebih )?awal|titip (?:koper|barang|tas)|nitip (?:koper|barang)|sebelum (?:jam )?check[ -]?in|tiba (?:pagi|sebelum)|arrival (?:pagi|awal))\b/i;

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Validasi nama yang lebih lenient:
 * - Minimal 2 karakter
 * - Tidak mengandung @ atau digit
 * - Minimal 1 kata alfabet ≥ 2 karakter
 * - Tidak diakhiri ?
 */
function isValidName(candidate: string): boolean {
  const t = candidate.trim();
  if (t.length < 2 || t.length > 80) return false;
  if (/[@]/.test(t)) return false;
  if (t.endsWith("?")) return false;
  const tokens = t.split(/\s+/);
  if (tokens.length > 6) return false;
  // Minimal 1 kata alfabet ≥ 2 karakter
  return tokens.some((w) => /^[A-Za-zÀ-ÿ.'\-]{2,}$/.test(w));
}

function normalizeGuestNameKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[•*]+/g, " ")
    .replace(/[:.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** True bila teks ini label template bot, bukan nama orang. */
export function isTemplateGuestName(value: string): boolean {
  const key = normalizeGuestNameKey(value);
  if (!key) return true;
  if (TEMPLATE_GUEST_NAME_RE.test(key)) return true;
  if (TEMPLATE_LINE_RE.test(key)) return true;
  return false;
}

function isSkippableTemplateLine(line: string): boolean {
  const key = normalizeGuestNameKey(line);
  if (!key) return true;
  if (isTemplateGuestName(key)) return true;
  if (FIELD_LABEL_LINE_RE.test(line.trim())) return true;
  if (TEMPLATE_LINE_RE.test(key)) return true;
  return false;
}

/** Rapikan satu baris kandidat nama (bullet, nomor jawaban, label, honorifik, ekor). */
export function sanitizeGuestNameLine(candidate: string): string {
  const firstLine = candidate.split(/\r?\n/)[0] ?? candidate;
  return firstLine
    .replace(/^[•\-\*\u2022·]+\s*/, "")
    .replace(/^\d+[\.\)]\s*/, "")
    .replace(
      /^(?:atas\s+nama|a\s*\/\s*n|nama\s+saya|namaku|nama\s+lengkap\s+tamu|nama\s+lengkap|nama\s+tamu|lengkap\s+tamu|nama|name)\s*[:\-–—]?\s*/i,
      "",
    )
    .replace(/^saya\s+/i, "")
    .replace(/(?:\+?62|0)[\s\-().]*8(?:[\s\-().]*\d){6,12}/g, " ")
    .replace(/\b(?:nomor|no\.?|hp|wa|telp)\s*:?\s*/gi, " ")
    .replace(/[,;]+/g, " ")
    .replace(HONORIFIC_RE, " ")
    .replace(/[,.\-–—!]+$/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(TRAILING_FILLER_RE, "")
    .trim();
}

function isRoomTypeLabel(
  candidate: string,
  rooms: Array<{ id: string; name: string; base_rate?: number | null }>,
): boolean {
  const key = normalizeRoomName(candidate);
  if (!key) return false;
  return rooms.some((room) => normalizeRoomName(room.name) === key);
}

function acceptGuestName(
  raw: string,
  rooms?: Array<{ id: string; name: string; base_rate?: number | null }>,
): string | null {
  const trimmed = raw.trim();
  if (!trimmed || isTemplateGuestName(trimmed)) return null;
  const cleaned = sanitizeGuestNameLine(trimmed);
  if (!cleaned || isTemplateGuestName(cleaned) || !guestNameSafeForThreadDisplay(cleaned)) return null;
  if (!looksLikePersonName(cleaned) || !isValidName(cleaned)) return null;
  if (rooms && isRoomTypeLabel(cleaned, rooms)) return null;
  return cleaned;
}

function prepareGuestNameLine(line: string): string {
  return line.trim().replace(/^[•\-\*\u2022·]+\s*/, "");
}

export interface GuestNameExtractOptions {
  /** Bot baru meminta nama (COLLECTING_DATA / jawaban bernomor "1. Susilo Yuwono"). */
  awaitingName?: boolean;
  /** Baris tanpa label boleh jadi nama. Matikan bila pesan juga memuat tanggal/kamar. */
  allowUnlabeled?: boolean;
  rooms?: Array<{ id: string; name: string; base_rate?: number | null }>;
}

/**
 * Nama tamu dari pesan bebas.
 * - `Nama:` / `• Nama:` / `atas nama` di baris mana pun.
 * - Jawaban bernomor `1. Susilo Yuwono` bila bot sedang meminta nama.
 * - Baris template ("Data booking sementara", "Mohon lengkapi data") diabaikan.
 */
export function extractGuestNameFromMessage(message: string, opts?: GuestNameExtractOptions): string | null {
  const source = stripBotExampleText(message);
  const lines = source.split(/\r?\n/).map(prepareGuestNameLine).filter(Boolean);
  for (const line of lines) {
    const labeled = line.match(LINE_NAME_LABEL_RE);
    if (!labeled) continue;
    const name = acceptGuestName(labeled[1] ?? "", opts?.rooms);
    if (name) return name;
  }

  const wantNumbered = opts?.awaitingName === true || /mohon\s+lengkapi\s+data/i.test(message);
  if (wantNumbered) {
    for (const line of lines) {
      if (LINE_NAME_LABEL_RE.test(line)) continue;
      const numbered = line.match(NUMBERED_ANSWER_RE);
      if (!numbered) continue;
      const name = acceptGuestName(numbered[2] ?? "", opts?.rooms);
      if (name) return name;
    }
  }

  if (opts?.allowUnlabeled) {
    for (const line of lines) {
      if (LINE_NAME_LABEL_RE.test(line) || NUMBERED_ANSWER_RE.test(line)) continue;
      if (isSkippableTemplateLine(line)) continue;
      if (line.includes(":")) continue;
      const name = acceptGuestName(line, opts.rooms);
      if (name) return name;
    }
  }

  if (lines.length <= 1 && !source.includes("\n")) {
    const loose = source.match(NAME_LABEL_PATTERN);
    if (loose) {
      const name = acceptGuestName(loose[1] ?? "", opts?.rooms);
      if (name) return name;
    }
  }
  return null;
}

/** Tamu menempel ulang template/ringkasan bot, bukan permintaan ubah kamar/tanggal. */
export function isEchoedBookingTemplate(message: string): boolean {
  const text = message.replace(/\r/g, "");
  if (!text.trim()) return false;
  if (/data\s+booking\s+sementara/i.test(text)) return true;
  if (/mohon\s+lengkapi\s+data/i.test(text)) return true;
  if (/berikut\s+ringkasan(?:nya)?/i.test(text)) return true;
  if (/data\s+pemesanan\s+sudah\s+lengkap/i.test(text)) return true;
  if (/kalau\s+datanya\s+sudah\s+sesuai/i.test(text)) return true;
  const bulletStay =
    /(?:^|\n)\s*•\s*check[\s-]*in\s*:/i.test(text) && /(?:^|\n)\s*•\s*check[\s-]*out\s*:/i.test(text);
  return bulletStay;
}

/**
 * Parse tanggal Indonesia "25 Juni" / "25 Juni 2026" ke YYYY-MM-DD.
 *
 * Delegasi ke @/lib/id-date (audit 7 Agu 2026 — B6). Versi lama di sini:
 *   - selalu memakai tahun berjalan bila tamu tidak menyebut tahun, sehingga
 *     "3 Januari" yang diucapkan bulan Agustus jadi tanggal LAMPAU;
 *   - tidak memvalidasi tanggal nyata, sehingga "31 Februari" lolos sebagai
 *     string "2026-02-31";
 *   - tidak menoleransi typo nama bulan yang lazim ("sepember").
 */
function parseIndonesianDate(
  day: number,
  monthStr: string,
  yearStr?: string,
  today?: string,
): string | null {
  return resolveIdDate(day, monthStr, yearStr, today ?? todayWIB());
}

/** Tambah N hari ke tanggal YYYY-MM-DD. */
function addDays(iso: string, n: number): string {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isoDate(year: number, monthIdx: number, day: number): string | null {
  const d = new Date(Date.UTC(year, monthIdx, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== monthIdx ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Resolve a bare day number ("tgl 7") to the nearest future date.
 * If day already passed this month, use next month.
 */
function resolveBareDay(day: number, today?: string): string | null {
  if (day < 1 || day > 31) return null;
  // Selalu berbasis tanggal WIB — `new Date()` polos memakai UTC dan salah
  // hari antara 00.00–07.00 WIB.
  const base = new Date(`${today ?? todayWIB()}T00:00:00Z`);
  let year = base.getUTCFullYear();
  let monthIdx = base.getUTCMonth();

  let candidate = isoDate(year, monthIdx, day);
  if (!candidate) return null;

  const todayIso = today ?? todayWIB();
  if (candidate < todayIso) {
    monthIdx += 1;
    if (monthIdx > 11) {
      monthIdx = 0;
      year += 1;
    }
    candidate = isoDate(year, monthIdx, day);
  }

  return candidate;
}

function resolveBareDayRange(startDay: number, endDay: number, today?: string): [string, string] | null {
  const checkIn = resolveBareDay(startDay, today);
  if (!checkIn) return null;

  let checkOut = isoDate(Number(checkIn.slice(0, 4)), Number(checkIn.slice(5, 7)) - 1, endDay);
  if (!checkOut || checkOut <= checkIn) {
    const base = new Date(`${checkIn}T00:00:00Z`);
    base.setUTCMonth(base.getUTCMonth() + 1);
    checkOut = isoDate(base.getUTCFullYear(), base.getUTCMonth(), endDay);
  }

  return checkOut && checkOut > checkIn ? [checkIn, checkOut] : null;
}

function indonesianWordNumber(word: string): number | null {
  const normalized = word.toLowerCase().replace(/[^a-z]/g, "");
  const map: Record<string, number> = {
    satu: 1,
    seorang: 1,
    sendiri: 1,
    berdua: 2,
    dua: 2,
    bertiga: 3,
    tiga: 3,
    berempat: 4,
    empat: 4,
    berlima: 5,
    lima: 5,
    berenam: 6,
    enam: 6,
    bertujuh: 7,
    tujuh: 7,
    berdelapan: 8,
    delapan: 8,
    bersembilan: 9,
    sembilan: 9,
    bersepuluh: 10,
    sepuluh: 10,
  };
  return map[normalized] ?? null;
}

// ─── Frasa pendamping ─────────────────────────────────────────────────────────

/**
 * Kata benda pendamping TUNGGAL. "bawa pacar" / "sama istri" / "ajak tunangan"
 * secara implisit berarti tamu + 1 orang = 2 dewasa.
 *
 * Catatan: sengaja TIDAK memuat "anak" / "bayi" / "balita" — jumlah anak punya
 * jalur ekstraksi sendiri dan kebijakan usia (di bawah 3 tahun gratis) membuat
 * asumsi "anak = +1 dewasa" berbahaya.
 */
const COMPANION_NOUN_RE_SRC =
  "pacar|doi|gebetan|tunangan|calon(?:\\s+(?:istri|suami))?|istri|suami|pasangan|partner|teman|temen|kawan|sahabat|adik|kakak|saudara";

/** "bawa pacar", "sama istri", "bareng temen", "+ pasangan" */
const COMPANION_RE = new RegExp(
  String.raw`(?:\b(?:bawa|bawak|ajak|ngajak|sama|ama|bareng|bersama|dengan|nginep\s+sama|berdua\s+sama)\s+|\+\s*)(?:${COMPANION_NOUN_RE_SRC})\b`,
  "i",
);

/**
 * Penanda jamak / tidak tentu. Bila muncul, jumlah tamu TIDAK boleh ditebak —
 * "bawa teman-teman" bisa 3 orang, bisa 10.
 */
const COMPANION_PLURAL_RE =
  /\b(?:teman[-\s]?teman|temen[-\s]?temen|teman2|temen2|kawan[-\s]?kawan|sahabat[-\s]?sahabat|saudara[-\s]?saudara|rombongan|keluarga|geng|grup|group|beberapa|banyak|para)\b/i;

/**
 * Deteksi "tamu + 1 pendamping" dari bahasa natural tanpa angka.
 *
 * Ini menutup celah transcript 10 Agu 2026: tamu menjawab "Ato bawa pacar"
 * saat ditanya jumlah tamu, bot tidak menangkapnya sebagai 2 orang lalu
 * mengulang pertanyaan "berapa orang total" untuk ketiga kalinya.
 *
 * @returns 2 bila frasa pendamping tunggal terdeteksi, selain itu undefined.
 */
export function extractCompanionAdults(message: string): number | undefined {
  const text = message.trim();
  if (!text) return undefined;
  if (COMPANION_PLURAL_RE.test(text)) return undefined;
  return COMPANION_RE.test(text) ? 2 : undefined;
}

// ─── Main extractor ───────────────────────────────────────────────────────────

/**
 * Ekstrak semua kemungkinan slot dari sebuah pesan.
 *
 * @param message  Pesan teks dari user
 * @param rooms    Katalog tipe kamar dari DB
 * @param chatPhone  Nomor WA user (opsional, untuk fallback phone)
 * @param today    Tanggal hari ini format YYYY-MM-DD
 */
export function extractAllSlots(
  message: string,
  rooms: Array<{ id: string; name: string; base_rate?: number | null }>,
  chatPhone?: string,
  today?: string,
): ExtractedSlots {
  const result: ExtractedSlots = {};
  const text = stripBotExampleText(message).trim();
  const textLower = text.toLowerCase();

  // ── 1. Nama ───────────────────────────────────────────────────────────────
  // Label di baris mana pun (termasuk "• Nama:") dan jawaban bernomor
  // setelah prompt "Mohon lengkapi data". Baris template tidak jadi nama.
  const guestName = extractGuestNameFromMessage(text, {
    rooms,
    allowUnlabeled: false,
  });
  if (guestName) result.guest_name = guestName;

  // ── 2. Email ──────────────────────────────────────────────────────────────
  if (SKIP_EMAIL_RE.test(text)) {
    result.is_skip_email = true;
  } else if (text.includes("@")) {
    const emailMatch = text.match(EMAIL_RE);
    if (emailMatch) {
      result.email = emailMatch[0];
    }
  }

  // ── 3. Phone ──────────────────────────────────────────────────────────────
  const phoneCleaned = text.replace(/[\s\-().]/g, "");
  const phoneMatch = phoneCleaned.match(PHONE_RE);
  if (phoneMatch) {
    result.phone = phoneMatch[0];
  }
  const phoneSpans = Array.from(text.matchAll(PHONE_WITH_SEPARATORS_RE)).map((m) => ({
    start: m.index ?? 0,
    end: (m.index ?? 0) + m[0].length,
  }));

  // ── 4. Jumlah tamu ────────────────────────────────────────────────────────
  // "dewasa 5", "5 orang dewasa", "5 dewasa", "dewasa 5 anak 2".
  // Angka usia ("Usia anak 14 dan 6 th") tidak masuk ke children.
  const guestReading = readGuestCount(text);
  if (guestReading?.adults !== undefined) result.adults = guestReading.adults;
  if (guestReading?.children !== undefined) result.children = guestReading.children;
  if (guestReading?.childAges?.length) result.childAges = guestReading.childAges;

  // Fallback: "5 orang" (tanpa dewasa/anak qualifier)
  if (result.adults === undefined) {
    const genericPeople = text.match(/(\d+)\s*orang\b/i);
    if (genericPeople) {
      const n = Number(genericPeople[1]);
      if (n >= 1 && n <= MAX_STATED_PARTY) result.adults = n;
    }
  }

  // Fallback bahasa natural: "kami bertiga", "berdua", "untuk tiga orang".
  if (result.adults === undefined) {
    const wordPeople = text.match(/\b(?:kami|kita|saya|aku|untuk)?\s*(berdua|bertiga|berempat|berlima|berenam|bertujuh|berdelapan|bersembilan|bersepuluh|satu|seorang|sendiri|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)(?:\s+orang)?\b/i);
    if (wordPeople) {
      const n = indonesianWordNumber(wordPeople[1]!);
      if (n && n >= 1 && n <= 20) result.adults = n;
    }
  }

  // Fallback terakhir: frasa pendamping tanpa angka ("bawa pacar", "sama istri").
  if (result.adults === undefined) {
    const companion = extractCompanionAdults(text);
    if (companion !== undefined) result.adults = companion;
  }

  // Jika tamu sudah menyebut jumlah orang/dewasa tetapi tidak menyebut anak,
  // jangan tanya jumlah anak lagi. Anggap anak = 0 secara eksplisit.
  // Kecuali pesan ini menyebut usia: jumlah anak = banyaknya usia
  // ("3 dewasa, usia anak 5 dan 7 tahun" → 2 anak), bukan 0 dan bukan usia itu.
  if (result.adults !== undefined && result.children === undefined) {
    result.children = result.childAges?.length ? result.childAges.length : 0;
  }

  // ── 5. Tanggal ────────────────────────────────────────────────────────────
  // Resolver bersama menangani nama hari, weekend, dan tanggal angka.
  // Bila ia sudah memutuskan, jalur lama tidak boleh menimpa
  // ("besok tgl 5 6" tetap 5–6). needsConfirm = jangan simpan slot.
  const resolvedStay = resolveRelativeDayRange(text, nowForStayParsing(today));
  if (resolvedStay && !resolvedStay.needsConfirm) {
    result.check_in = resolvedStay.checkIn;
    result.check_out = resolvedStay.checkOut;
    if (resolvedStay.checkoutAssumed) result.checkout_assumed = true;
  }
  const dates: string[] = [];

  if (!resolvedStay) {

  // Pattern: "tgl 7-9", "tanggal 7 sampai 9", "7-9 kak 2 malam".
  // Ini umum muncul sebagai reply singkat ke pertanyaan tanggal. Tanpa guard,
  // "7-9" bisa keliru dibaca sebagai 7/9 (7 September), bukan rentang menginap.
  const bareRangeRe =
    /(?:\b(?:tgl|tanggal|date|check\s*in|ci|menginap|nginap)\b\D*)?(\d{1,2})\s*(?:-|–|—|s\/d|sd|sampai|sampe|hingga|to)\s*(\d{1,2})(?=\D|$)/i;
  const bareRangeMatch = text.match(bareRangeRe);
  if (bareRangeMatch) {
    const startDay = Number(bareRangeMatch[1]);
    const endDay = Number(bareRangeMatch[2]);
    const range = resolveBareDayRange(startDay, endDay, today);
    if (range) {
      dates.push(range[0], range[1]);
    }
  }

  // Pattern: "25 Juni 2026" atau "25 Juni"
  // Nama bulan tidak lagi di-hardcode di sini: tangkap kata apa pun setelah
  // angka, lalu biarkan `parseIndonesianDate` (→ resolveMonthName) yang
  // memutuskan apakah itu bulan. Ini yang membuat typo "8 sepember" dan pola
  // kuantitas "2 malam" ditangani konsisten dengan jalur WhatsApp (B6).
  const idDateRe = /(\d{1,2})\s+([a-z]{3,})\.?(?:\s+(\d{4}|\d{2}))?/gi;
  let idMatch;
  while ((idMatch = idDateRe.exec(text)) !== null) {
    const d = parseIndonesianDate(
      Number(idMatch[1]),
      idMatch[2]!,
      idMatch[3],
      today,
    );
    if (d) dates.push(d);
  }

  // Pattern: ISO "2026-06-25"
  const isoRe = /\b(\d{4}-\d{2}-\d{2})\b/g;
  let isoMatch;
  while ((isoMatch = isoRe.exec(text)) !== null) {
    dates.push(isoMatch[1]!);
  }

  // Pattern: slash/dash "25/06/2026" or "25-06-2026" or "25/6"
  const slashRe = /\b(\d{1,2})[/\-](\d{1,2})(?:[/\-](\d{2,4}))?\b/g;
  let slashMatch;
  while ((slashMatch = slashRe.exec(text)) !== null) {
    const matchStart = slashMatch.index;
    const matchEnd = slashMatch.index + slashMatch[0].length;
    if (phoneSpans.some((span) => matchStart >= span.start && matchEnd <= span.end)) {
      continue;
    }
    if (!slashMatch[3] && slashMatch[0].includes("-") && bareRangeMatch?.[0]?.includes(slashMatch[0])) {
      continue;
    }
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    let year = slashMatch[3] ? Number(slashMatch[3]) : undefined;
    if (year !== undefined && year < 100) year += 2000;
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      const y = year ?? Number((today ?? todayWIB()).slice(0, 4));
      dates.push(
        `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      );
    }
  }

  // Relative: "malam ini", "besok", "lusa", "hari ini"
  if (today) {
    if (/\b(malam ini|nanti malam|hari ini|today)\b/i.test(textLower)) dates.push(today);
    if (/\b(besok|tomorrow)\b/i.test(textLower)) dates.push(addDays(today, 1));
    if (/\blusa\b/i.test(textLower)) dates.push(addDays(today, 2));
  }

  // Assign check_in / check_out dari tanggal yang ditemukan
  const uniqueDates = [...new Set(dates)].sort();
  if (uniqueDates.length >= 2) {
    result.check_in = uniqueDates[0];
    result.check_out = uniqueDates[1];
  } else if (uniqueDates.length === 1) {
    result.check_in = uniqueDates[0];
    if (/\b(malam ini|nanti malam)\b/i.test(textLower)) {
      result.check_out = addDays(uniqueDates[0]!, 1);
    }
    // Cek pola "X malam" untuk menghitung check_out
    const nightsMatch = text.match(/(\d+)\s*malam/i);
    if (nightsMatch) {
      const nights = Number(nightsMatch[1]);
      if (nights >= 1 && nights <= 30) {
        result.check_out = addDays(uniqueDates[0]!, nights);
      }
    }
  }
  }

  // Tolak tanggal lampau (kemungkinan tamu salah ketik tahun / merujuk tahun lalu).
  if (today) {
    if (result.check_in && result.check_in < today) {
      delete result.check_in;
      delete result.check_out;
    } else if (result.check_out && result.check_out < today) {
      delete result.check_out;
    }
  }

  // Tanggal survei/kunjungan BUKAN tanggal menginap (insiden Andika 2 Nov 2026:
  // "soalnya pengen survey dulu besok kak" menimpa 9–10 Nov jadi 3–4 Nov).
  if ((result.check_in || result.check_out) && isVisitOnlyDateMention(text)) {
    delete result.check_in;
    delete result.check_out;
    delete result.checkout_assumed;
  }

  // ── 6. Tipe kamar ─────────────────────────────────────────────────────────
  if (rooms.length > 0) {
    const matched = findMentionedRoomType(text, rooms);
    if (matched) {
      result.room_type = matched.name;
      result.room_type_id = matched.id;
    }
  }

  // Room quantity: "2 kamar", "3x Deluxe"
  const qtyMatch = text.match(/(\d+)\s*(?:kamar|room|x)\b/i);
  if (qtyMatch) {
    const qty = Number(qtyMatch[1]);
    if (qty >= 1 && qty <= 10) result.room_quantity = qty;
  }

  // Extra bed eksplisit: simpan sebagai slot booking, bukan sekadar catatan.
  // Pertanyaan harga/ketersediaan sengaja menghasilkan undefined.
  const requestedExtraBeds = extractRequestedExtraBeds(text);
  if (requestedExtraBeds !== undefined) {
    result.extra_beds = requestedExtraBeds;
  }

  // ── 7. Signal detection ───────────────────────────────────────────────────
  if (PAYMENT_QUESTION_RE.test(text)) result.is_payment_question = true;
  if (BANK_ACCOUNT_RE.test(text)) result.is_bank_account_request = true;
  if (INVOICE_RE.test(text)) result.is_invoice_request = true;
  if (CHECKIN_POLICY_RE.test(text)) result.is_checkin_policy = true;
  if (ROOM_DETAIL_RE.test(text)) result.is_room_detail_question = true;
  if (EARLY_ARRIVAL_RE.test(text)) result.is_early_arrival = true;

  return result;
}

/**
 * Cek slot mana yang masih kosong di BookingContext.
 * Mengembalikan array label slot yang missing (dalam bahasa Indonesia).
 */
export function getMissingSlots(context: {
  checkIn?: string;
  checkOut?: string;
  roomName?: string;
  guestName?: string;
  guestPhone?: string;
}): string[] {
  const missing: string[] = [];
  if (!context.checkIn || !context.checkOut) missing.push("tanggal check-in/check-out");
  if (!context.roomName) missing.push("tipe kamar");
  if (!context.guestName) missing.push("nama lengkap");
  if (!context.guestPhone) missing.push("nomor HP");
  return missing;
}

/**
 * Format ringkasan booking sementara untuk recovery / interrupt responses.
 */
export function formatPartialBookingSummary(context: {
  checkIn?: string;
  checkOut?: string;
  roomName?: string;
  guestName?: string;
  guestPhone?: string;
  adults?: number;
  children?: number;
  childAges?: number[];
}): string {
  const lines: string[] = [];
  // Tanggal ditampilkan format Indonesia ("7 Juli 2026"), bukan ISO — ISO
  // hanya untuk argumen tool/DB.
  const fmt = (iso: string): string => {
    try {
      return fmtDateID(iso);
    } catch {
      return iso;
    }
  };
  if (context.roomName) lines.push(`Kamar: ${context.roomName}`);
  if (context.checkIn) lines.push(`Check-in: ${fmt(context.checkIn)}`);
  if (context.checkOut) lines.push(`Check-out: ${fmt(context.checkOut)}`);
  if (context.guestName) {
    const name = formatGuestNameForSummary(context.guestName);
    if (name !== "—") lines.push(`Nama: ${name}`);
  }
  if (context.guestPhone) lines.push(`No HP: ${context.guestPhone}`);
  if (context.adults) lines.push(`Dewasa: ${context.adults}`);
  if (context.children) lines.push(`Anak: ${context.children}`);
  if (context.childAges?.length) lines.push(`Usia anak: ${context.childAges.join(" dan ")} th`);
  return lines.length > 0 ? lines.join(", ") : "(belum ada data)";
}

const VISIT_INTENT_RE =
  /\b(survei|survey|survai|suvey|surve|lihat\s+lokasi|liat\s+lokasi|cek\s+lokasi|lihat\s+tempat(?:nya)?|liat\s+tempat(?:nya)?|lihat\s+kamar(?:nya)?\s+langsung|mampir|berkunjung|kunjungan|visit)\b|\b(?:besok|lusa|nanti)\s+(?:saya\s+|aku\s+|kami\s+)?(?:datang|ke\s+sana|kesana|ke\s+lokasi)\b/i;
const STAY_INTENT_RE =
  /\b(nginep|menginap|nginap|inap|check[\s-]?in|checkin|check[\s-]?out|checkout|ci|co|booking|book|booked|pesan\s+kamar|reservasi|keep|malam|tanggal\s+(?:menginap|nginep|inap))(?:nya)?\b/i;

/**
 * Pesan yang hanya menyebut tanggal kunjungan/survei lokasi, bukan tanggal
 * menginap. Bila tamu menyebut keduanya ("survei besok, nginep 9-10"), pesan
 * TIDAK dianggap visit-only sehingga tanggal menginap tetap diambil.
 */
export function isVisitOnlyDateMention(message: string): boolean {
  const t = String(message ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!t) return false;
  if (!VISIT_INTENT_RE.test(t)) return false;
  return !STAY_INTENT_RE.test(t);
}
