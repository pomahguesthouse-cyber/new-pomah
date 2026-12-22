/**
 * Jawaban deterministik inline untuk pertanyaan tamu di tengah alur booking.
 *
 * Latar (analisa 3 Juli 2026): tamu bertanya "dp dulu apa gimana?" saat bot
 * sedang mengumpulkan data booking, dan bot MENUNDA jawabannya ("akan kami
 * informasikan setelah nama lengkap ada"). Kebijakan DP itu statis — jawab
 * langsung, jangan digantungkan pada slot lain. Modul ini juga memperbaiki
 * jawaban fasilitas yang generik ("Fasilitas tergantung tipe kamar...")
 * padahal tamu menanyakan PERBEDAAN dua tipe kamar tertentu.
 *
 * Pure function — tanpa I/O, tanpa database call — agar mudah di-unit-test.
 */

import {
  formatTransferAccountLine,
  resolveBotTransferAccount,
  type PropertyPaymentFields,
} from "@/lib/payment-account";
import { requiresFullPayment } from "@/lib/deposit-policy";

// ─── Pembayaran / DP ──────────────────────────────────────────────────────────

export interface PaymentAnswerOpts {
  /** Total harga booking bila sudah diketahui (untuk menghitung nominal DP). */
  totalPrice?: number;
  /** Persentase DP default properti (0-1). Default 0.5 — selaras dengan
   *  fallback `dpAmount` di CONFIRMING_BOOKING (booking-machine.ts).
   *  Jangan diubah: DP 2 malam atau lebih tetap memakai angka ini. */
  dpRatio?: number;
  /** Sertakan info rekening (untuk pertanyaan "minta norek"). */
  includeBank?: boolean;
  bankName?: string;
  accountNumber?: string;
  accountHolder?: string;
  /** Jumlah malam. < 2 = tanpa DP. >= 2 = aturan DP yang sudah ada. Kosong = belum diketahui. */
  nights?: number | null;
  property?: PropertyPaymentFields | null;
}

/** Pertanyaan cara bayar / DP / bayar di tempat, termasuk "tidak bisa bayar di tempat?". */
export function isGuestPaymentQuestion(message: string): boolean {
  if (isGuestCompletedPaymentStatement(message)) return false;
  return /\b(bisa\s+dp|dp\b|down\s*payment|uang\s*muka|bayar\s+di\s+tempat|lunas\s+di\s+tempat|tidak\s+bisa\s+bayar\s+di\s+tempat|nggak\s+bisa\s+bayar\s+di\s+tempat|ga(?:k)?\s+bisa\s+bayar\s+di\s+tempat|cara\s+bayar|metode\s+(?:pembayaran|bayar)|bayar(?:nya)?\s+(?:gimana|bagaimana|berapa)|transfer(?:nya)?\s+(?:ke\s*mana|kemana|gimana|bagaimana)|minta\s+(?:norek|rekening)|nomor\s+rekening)\b/i.test(
    message,
  );
}

/** Pernyataan pembayaran, bukan pertanyaan kebijakan atau pembayaran yang belum dilakukan. */
export function isGuestCompletedPaymentStatement(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (/\?|\b(?:bisa|boleh|berapa|harus|cara|gimana|bagaimana|kapan|metode)\b/.test(text)) return false;
  if (/\b(?:belum|belom|blm|tidak|nggak|ngga|gak|ga|mau|akan|nanti)\b/.test(text)) return false;
  return /\b(?:sudah|udah|udh|sdh|td|tadi)\b.{0,40}\b(?:dp|transfer|bayar|tf)\b/.test(text);
}

export const COMPLETED_PAYMENT_PROOF_REQUEST =
  "Baik Kak, terima kasih. Boleh dikirimkan foto bukti transfernya di chat ini? Kami cek terlebih dahulu ya, Kak 🙏";

/** Tamu sudah mengirim lampiran bukti: jangan diminta lagi, jangan mengklaim terverifikasi. */
export const COMPLETED_PAYMENT_PROOF_RECEIVED =
  "Baik Kak, terima kasih 🙏 Bukti transfernya sudah kami terima dan sedang kami cek. Begitu selesai dicek, langsung kami kabari di chat ini ya.";

/** Jendela lampiran bukti yang masih dianggap milik pembayaran yang sama. */
export const PAYMENT_PROOF_RECENT_MS = 24 * 60 * 60 * 1000;

export function completedPaymentStatementReply(proofAlreadySent: boolean): string {
  return proofAlreadySent ? COMPLETED_PAYMENT_PROOF_RECEIVED : COMPLETED_PAYMENT_PROOF_REQUEST;
}

const NIGHT_WORDS: Record<string, number> = {
  satu: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
};

export function parseStayNightsFromMessage(message: string): number | null {
  const match = message
    .toLowerCase()
    .match(/\b(\d{1,2}|satu|dua|tiga|empat|lima|enam|tujuh)\s+malam\b/);
  if (!match) return null;
  const raw = match[1];
  const nights = /^\d+$/.test(raw) ? Number(raw) : NIGHT_WORDS[raw];
  if (!Number.isInteger(nights) || nights < 0 || nights > 30) return null;
  return nights;
}

export function bookingMethodGuestText(): string {
  const transfer = formatTransferAccountLine();
  return (
    `Booking bisa langsung via WhatsApp ini Kak, tidak perlu datang ke tempat. ` +
    `Setelah data lengkap, kamar langsung kami amankan dan invoice otomatis dikirim ke sini juga. ` +
    `Untuk pembayaran, Kakak bisa pilih bayar di tempat saat check-in, atau transfer ke ${transfer} ` +
    `(menginap 1–2 malam transfer lunas; 3 malam atau lebih bisa DP 50%).`
  );
}

const fmtRp = (n: number) => `Rp${n.toLocaleString("id-ID")}`;

/**
 * Jawaban kebijakan pembayaran yang bisa langsung dikirim tanpa menunggu
 * data booking lengkap.
 */
function transferLine(opts: PaymentAnswerOpts): string {
  const fromProperty = resolveBotTransferAccount(opts.property);
  if (!opts.property && opts.bankName && opts.accountNumber) {
    const number = opts.accountNumber.replace(/\s+/g, "");
    if (number === fromProperty.accountNumber) {
      return formatTransferAccountLine({
        bankName: opts.bankName.trim() || fromProperty.bankName,
        accountNumber: number,
        accountHolder: (opts.accountHolder ?? "").trim() || fromProperty.accountHolder,
      });
    }
  }
  return formatTransferAccountLine(fromProperty);
}

export function buildPaymentPolicyAnswer(opts: PaymentAnswerOpts = {}): string {
  const transfer = transferLine(opts);
  const nights = opts.nights;

  if (requiresFullPayment(nights)) {
    const amount = opts.totalPrice && opts.totalPrice > 0 ? ` sebesar ${fmtRp(opts.totalPrice)}` : "";
    return (
      `Bisa Kak, pembayarannya bisa bayar di tempat saat check-in 🙏 ` +
      `Kalau Kakak lebih nyaman transfer, untuk menginap ${nights} malam dibayar lunas${amount} ke ${transfer} (tanpa DP).`
    );
  }

  const ratio = opts.dpRatio ?? 0.5;
  const pct = Math.round(ratio * 100);
  const parts: string[] = [];

  if (nights == null) {
    parts.push(
      `Pembayaran bisa bayar di tempat saat check-in, atau transfer ke ${transfer}. ` +
        `Kalau transfer: menginap 1–2 malam dibayar lunas (tanpa DP); untuk menginap 3 malam atau lebih, Kakak bisa DP dulu ${pct}% dari total dan sisanya dilunasi saat check-in, ` +
        `atau langsung bayar lunas.`,
    );
    return parts.join(" ");
  }

  if (opts.totalPrice && opts.totalPrice > 0) {
    const dp = Math.round(opts.totalPrice * ratio);
    parts.push(
      `Untuk pembayaran, Kakak bisa DP dulu ${pct}% (${fmtRp(dp)} dari total ${fmtRp(opts.totalPrice)}) ` +
        `dan sisanya dilunasi saat check-in, atau langsung bayar lunas — dua-duanya bisa. ` +
        `Transfer ke ${transfer}. Atau kalau lebih nyaman, bisa juga bayar di tempat saat check-in.`,
    );
  } else {
    parts.push(
      `Untuk pembayaran, Kakak bisa DP dulu ${pct}% dari total dan sisanya dilunasi saat check-in, ` +
        `atau langsung bayar lunas. Transfer ke ${transfer}. Atau kalau lebih nyaman, bisa juga bayar di tempat saat check-in.`,
    );
  }

  return parts.join(" ");
}

// ─── Fasilitas per tipe kamar ─────────────────────────────────────────────────

export interface FacilityRoom {
  name?: unknown;
  amenities?: unknown;
  floor_info?: unknown;
  size_sqm?: unknown;
}

const PRIVATE_BATHROOM_AMENITY = "Kamar mandi dalam";

const MISLEADING_BATHROOM_RE =
  /\b(kamar\s+mandi\s+(?:terpisah|luar|bersama)|toilet\s+(?:luar|bersama)|wc\s+(?:luar|bersama)|shared\s+bathroom|bathroom\s+outside|bukan\s+di\s+dalam)\b/i;

const BATHROOM_AMENITY_RE = /\b(kamar\s+mandi|toilet|wc|bathroom|bath\s*room)\b/i;

/**
 * Fakta pemilik 3 Okt 2026: air hangat / air panas / water heater BELUM ada
 * di kamar mana pun. Item fasilitas yang menyebutkannya tidak boleh ikut
 * ke jawaban tamu, walaupun masih tersimpan di data kamar.
 */
const UNAVAILABLE_HOT_WATER_AMENITY_RE =
  /\b(?:air(?:nya)?\s*(?:panas|hangat)(?:nya)?|hot\s*water|water\s*heater|pemanas\s*air)\b/i;

export function isUnavailableHotWaterAmenity(value: string): boolean {
  return UNAVAILABLE_HOT_WATER_AMENITY_RE.test(value);
}

/** Buang fasilitas air panas/air hangat sebelum teks dikirim ke tamu. */
export function omitUnavailableHotWaterAmenities(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => String(v ?? "").trim())
    .filter((s) => s.length > 0 && !isUnavailableHotWaterAmenity(s));
}

/**
 * Hapus klaim air panas/air hangat dari teks yang ikut dirender ke bot
 * (deskripsi kamar di prompt atau tool). Teks lain dikembalikan apa adanya.
 */
export function redactUnavailableHotWaterText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (!isUnavailableHotWaterAmenity(value)) return value;
  const cleaned = value
    .replace(UNAVAILABLE_HOT_WATER_AMENITY_RE, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/([,.;])(?:\s*[,.;])+/g, "$1")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

/** Normalisasi untuk dedup: "WI-FI", "WIfi", "wifi" → "wifi". */
function amenityKey(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function roomNameKey(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function dedupeAmenities(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const pushUnique = (value: string) => {
    const s = value.trim();
    if (!s) return;
    const key = amenityKey(s);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };

  for (const v of raw) {
    const s = String(v).trim();
    if (!s || MISLEADING_BATHROOM_RE.test(s) || isUnavailableHotWaterAmenity(s)) continue;
    pushUnique(BATHROOM_AMENITY_RE.test(s) ? PRIVATE_BATHROOM_AMENITY : s);
  }

  // Fakta bisnis Pomah Guesthouse: semua tipe kamar punya kamar mandi di dalam.
  // Guard ini sengaja ada di formatter agar jawaban fasilitas tetap benar
  // meskipun data amenities di database/seed belum lengkap.
  pushUnique(PRIVATE_BATHROOM_AMENITY);
  return out;
}

function buildDeluxeGrandDeluxeComparison(mentioned: FacilityRoom[]): string | null {
  const names = new Set(mentioned.map((r) => roomNameKey(r.name)));
  if (!names.has("granddeluxe") || !names.has("deluxe")) return null;

  const grand = mentioned.find((r) => roomNameKey(r.name) === "granddeluxe");
  const deluxe = mentioned.find((r) => roomNameKey(r.name) === "deluxe");
  const grandItems = dedupeAmenities(grand?.amenities);
  const deluxeItems = dedupeAmenities(deluxe?.amenities);

  return [
    "Perbandingan fasilitasnya ya Kak:",
    "",
    `*Grand Deluxe*: ${grandItems.length ? grandItems.join(", ") : "AC, WI-FI, Kamar mandi dalam"}`,
    `*Deluxe*: ${deluxeItems.length ? deluxeItems.join(", ") : "WIfi, AC, Shower, Dapur Bersama, View Taman, Kamar mandi dalam"}`,
    "",
    "Perbedaan utamanya: Kamar *Deluxe* berada di Lantai 2 (View Taman & Dapur Bersama), sedangkan kamar *Grand Deluxe* berada di Lantai 1 (Area lebih luas).",
  ].join("\n");
}

/**
 * Deteksi tipe kamar yang disebut dalam pesan. Nama terpanjang dicek dulu dan
 * span yang cocok dihapus dari teks, supaya "grand deluxe" tidak tertangkap
 * dobel sebagai "Grand Deluxe" + "Deluxe".
 */
export function findMentionedRooms<T extends FacilityRoom>(text: string, rooms: T[]): T[] {
  const lower = text.toLowerCase();
  const sorted = [...rooms].sort(
    (a, b) => String(b.name ?? "").length - String(a.name ?? "").length,
  );
  let scan = lower;
  const mentioned: T[] = [];
  for (const r of sorted) {
    const nm = String(r.name ?? "")
      .toLowerCase()
      .trim();
    if (nm.length >= 3 && scan.includes(nm)) {
      mentioned.push(r);
      scan = scan.split(nm).join(" ");
    }
  }
  return mentioned;
}

/**
 * Jawaban pertanyaan fasilitas.
 * - ≥2 kamar disebut → perbandingan per kamar + sorot perbedaannya.
 * - 1 kamar disebut → daftar fasilitas kamar itu.
 * - Tidak ada kamar disebut → ringkasan umum (amenities gabungan, dedup).
 * Mengembalikan null bila tidak ada data fasilitas sama sekali.
 */
export function buildFacilityReply(text: string, rooms: FacilityRoom[]): string | null {
  const mentioned = findMentionedRooms(text, rooms);

  if (mentioned.length >= 2) {
    const lockedDeluxeComparison = buildDeluxeGrandDeluxeComparison(mentioned);
    if (lockedDeluxeComparison) return lockedDeluxeComparison;

    const lines: string[] = ["Perbandingan fasilitasnya ya Kak:", ""];
    let anyData = false;
    for (const r of mentioned) {
      const items = dedupeAmenities(r.amenities);
      if (items.length > 0) anyData = true;
      lines.push(
        `*${String(r.name)}*: ${items.length ? items.join(", ") : "(data fasilitas belum tersedia)"}`,
      );
    }
    if (!anyData) return null;

    // Sorot perbedaan dua kamar pertama yang disebut.
    const [a, b] = mentioned;
    const aItems = dedupeAmenities(a.amenities);
    const bItems = dedupeAmenities(b.amenities);
    const aKeys = new Set(aItems.map(amenityKey));
    const bKeys = new Set(bItems.map(amenityKey));
    const onlyA = aItems.filter((v) => !bKeys.has(amenityKey(v)));
    const onlyB = bItems.filter((v) => !aKeys.has(amenityKey(v)));
    const diffs: string[] = [];
    if (onlyB.length) diffs.push(`*${String(b.name)}* punya ${onlyB.join(", ")}`);
    if (onlyA.length) diffs.push(`*${String(a.name)}* punya ${onlyA.join(", ")}`);
    lines.push("");
    lines.push(
      diffs.length
        ? `Perbedaan utamanya: ${diffs.join(", sedangkan ")}.`
        : "Fasilitas keduanya sama; perbedaannya di ukuran/harga kamar.",
    );
    return lines.join("\n");
  }

  if (mentioned.length === 1) {
    const r = mentioned[0]!;
    const items = dedupeAmenities(r.amenities);
    if (items.length === 0) return null;
    return `Fasilitas kamar *${String(r.name)}*: ${items.join(", ")}.`;
  }

  // Generik: gabungan semua kamar, dedup case-insensitive.
  const all = dedupeAmenities(
    rooms.flatMap((r) => (Array.isArray(r.amenities) ? r.amenities : [])),
  );
  if (all.length === 0) return null;
  return (
    `Fasilitas tergantung tipe kamar yang dipilih Kak. Beberapa di antaranya: ${all.slice(0, 8).join(", ")}. ` +
    `Sebutkan tipe kamarnya kalau mau saya rincikan ya.`
  );
}
