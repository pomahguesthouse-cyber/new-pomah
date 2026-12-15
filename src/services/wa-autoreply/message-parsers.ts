// Primitif tanggal Indonesia hidup di @/lib/id-date — satu sumber kebenaran
// yang juga dipakai availability.tool, orchestrator, dan slot extractor
// (audit 7 Agu 2026 — B6). Di-re-export supaya pemanggil lama tidak berubah.
import {
  mentionsExplicitDateSignal,
  nowForStayParsing,
  resolveMonthName,
  resolveRelativeDayRange,
} from "@/lib/id-date";
import {
  GUEST_MEDIA_WORD_RE,
  isGeneralFacilityQuestion,
  isGuestMediaExcluded,
  isRoomLookAsk,
  normalizeGuestMediaText,
} from "@/lib/guest-media-request";
import { MAX_STATED_PARTY, readGuestCount } from "@/lib/guest-party";
import { isRoomServiceMessage } from "./room-service-request";

export { mentionsExplicitDateSignal, resolveMonthName };

export type ParsedGuestCount = {
  adults: number;
  children: number;
  total: number;
};

export function parseAvailabilityDateRange(
  message: string,
  today: string,
  now?: Date | string,
): { checkIn: string; checkOut: string } | null {
  const resolved = resolveRelativeDayRange(message, nowForStayParsing(today, now));
  // Tanggal ambigu ("minggu depan", "besok" dini hari) tidak boleh dipakai
  // diam-diam oleh fast-path. Biarkan agent mengonfirmasi.
  if (!resolved || resolved.needsConfirm) return null;
  return { checkIn: resolved.checkIn, checkOut: resolved.checkOut };
}

/** Satu tanggal kalender yang check-out-nya kita asumsikan +1 hari. */
export function availabilityCheckoutWasAssumed(
  message: string,
  today: string,
  now?: Date | string,
): boolean {
  const resolved = resolveRelativeDayRange(message, nowForStayParsing(today, now));
  return resolved?.checkoutAssumed === true && !resolved.needsConfirm;
}

/**
 * Pertanyaan PROSES booking ("sistem bookingnya gimana", "cara pesannya",
 * "syarat DP-nya apa") — bukan pertanyaan ketersediaan. Insiden 16 Sep 2026:
 * kata "booking" membuat fast-path kontekstual membalas daftar ketersediaan
 * yang sama untuk keempat kalinya.
 */
const BOOKING_PROCESS_RE =
  /\b(sistem(?:nya)?|cara(?:nya)?|prosedur(?:nya)?|alur(?:nya)?|proses(?:nya)?|syarat(?:nya)?|mekanisme(?:nya)?|gimana|gmn|bagaimana|bgmn)\b/i;
const BOOKING_NOUN_RE = /\b(booking(?:nya)?|book|pesan(?:nya)?|reservasi(?:nya)?|dp(?:nya)?|bayar(?:nya)?|pembayaran(?:nya)?)\b/i;
export function isBookingProcessQuestion(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return false;
  return BOOKING_PROCESS_RE.test(text) && BOOKING_NOUN_RE.test(text);
}

/**
 * Permintaan HITUNG harga dengan jumlah kamar dan/atau jumlah malam
 * ("deluxe 2 kamar 2 malam harganya berapa", "totalnya jadi berapa").
 * Fast-path availability hanya bisa mengirim daftar harga per malam untuk
 * tanggal sesi — jumlah malam baru di pesan diabaikan dan totalnya tidak
 * pernah dijawab. Serahkan ke agent.
 */
export function isPriceCalculationRequest(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return false;
  // "total 8 orang" adalah jumlah tamu, bukan permintaan hitung harga.
  // Insiden 12 Des 2026: frasa itu mematikan fast-path ketersediaan.
  const headcountTotal = /\btotal(?:nya)?\s+\d{1,2}\s*(?:orang|tamu|pax|dewasa|anak)\b/i.test(text);
  if (/\b(semuanya|jadi(?:nya)? berapa|jadi brp|dikali|kali berapa)\b/i.test(text)) return true;
  if (/\btotal(?:nya)?\b/i.test(text) && !headcountTotal) return true;
  const hasRoomCount = /\b\d{1,2}\s*(?:kamar|kmr|unit|rooms?)\b/i.test(text);
  const hasNightCount = /\b\d{1,2}\s*(?:malam|mlm|hari|nights?)\b/i.test(text);
  return hasRoomCount && hasNightCount;
}

/**
 * Pesan yang menyebut kata kamar/booking/harga tetapi BUKAN pertanyaan
 * ketersediaan: proses booking atau hitung total. Dipakai kedua fast-path
 * availability sebagai rem.
 */
export function isNonAvailabilityFollowup(message: string): boolean {
  return isRoomServiceMessage(message) || isBookingProcessQuestion(message) || isPriceCalculationRequest(message);
}

export function shouldUseDeterministicAvailability(message: string): boolean {
  const text = message.toLowerCase();
  const asksAvailability =
    /\b(ready|tersedia|available|avail|kosong|ada kamar|ada yg|ada yang|ada untuk|masih ada|sisa kamar|kamar.*ada|ada\s+\d{1,2}\s*kamar|cek.*kamar|booking|pesan kamar|menginap|penuh)\b/i.test(
      text,
    ) ||
    (/\bpilihan(?:nya)?\s+(?:kamar|apa|yg|yang|mana)\b/i.test(text) &&
      !/\b(bayar|pembayaran|transfer|rekening)\b/i.test(text));
  const hasDateSignal =
    mentionsExplicitDateSignal(text) ||
    /\b\d{1,2}\s*(?:-|–|—|sampai|sd|s\/d|to)\s*\d{1,2}\b/i.test(text);
  if (isNonAvailabilityFollowup(text)) return false;
  return asksAvailability && hasDateSignal;
}

const ORDER_VERB_RE =
  /\b(pesan|pesankan|booking|bookingkan|book|ambil|fix(?:kan)?|deal|jadi\s+(?:pesan|booking|ambil))\b/i;

export function looksLikeAvailabilityQuestion(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (isRoomServiceMessage(text)) return false;
  // Insiden 18 Nov 2026 (Agus Santoso 6281181114035): "Saya pesan kamar deluxe"
  // lolos karena mengandung "pesan kamar", lalu fast-path need-dates menanyakan
  // tanggal lagi padahal tamu sedang memesan tipe yang sudah ditawarkan.
  // Perintah pemesanan (bukan pertanyaan cek ketersediaan) tidak boleh masuk sini.
  if (
    ORDER_VERB_RE.test(text) &&
    !/\?/.test(text) &&
    !/\b(ada|kosong|tersedia|available|avail|ready|cek)\b/i.test(text)
  ) {
    return false;
  }
  if (
    /\b(ready|tersedia|available|availability|avail|kosong|ada kamar|ada room|cek kamar|booking|pesan kamar|menginap)\b/i.test(
      text,
    )
  ) {
    return true;
  }
  return (
    /\b(kamar|room|guesthouse|guest house|penginapan)\b/i.test(text) &&
    /\b(available|availability|avail|tersedia|kosong|ready)\b/i.test(text)
  );
}

export function isPerRoomRentalClarification(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text || text.length > 180) return false;
  if (!/\b(kamar|room)\b/i.test(text) || !/\brumah\b/i.test(text)) return false;
  return (
    /\b(bukan|bkn|tidak)\s+(?:satu\s+)?rumah\b/i.test(text) ||
    /\bper\s+(kamar|room)\b/i.test(text) ||
    /\b(h?itungannya|sistemnya|berarti)\b/i.test(text)
  );
}

export function isAvailabilityNeedDatesQuestion(message: string, today: string): boolean {
  if (!looksLikeAvailabilityQuestion(message)) return false;
  const resolved = resolveRelativeDayRange(message, nowForStayParsing(today));
  // Sudah ada tanggal, atau tanggalnya ambigu dan harus dikonfirmasi agent
  // (bukan template "tanggal berapa?" yang menelan konfirmasinya).
  if (resolved) return false;
  return true;
}

export function isAvailabilitySourceContext(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return false;
  return (
    /^\[lampiran\b/i.test(text) ||
    /\b(tiktok|tik tok|instagram|ig|facebook|fb|google|maps?|iklan|promo|dapat|dapet|lihat|nemu)\b/i.test(
      text,
    )
  );
}

export function parseGuestCountFollowup(message: string): ParsedGuestCount | null {
  // "bocil"/"bocah" = slang lazim untuk anak — insiden 4 Jul 2026.
  // Gaya "5 dewasa 2 anak" vs "dewasa 5 anak 2" — insiden 28 Sep 2026.
  // Usia ("Usia anak 14 dan 6 th") bukan jumlah — insiden 3 Okt 2026.
  // Logika jumlah + penyembunyian angka usia ada di @/lib/guest-party.
  const reading = readGuestCount(message);
  if (!reading) return null;
  // Jawaban usia saja bukan follow-up jumlah tamu. Slot yang sudah punya
  // jumlah anak tidak boleh ditimpa; pengisian awal (jumlah = banyaknya usia)
  // dilakukan oleh pemanggil yang memegang slot.
  if (reading.adults === undefined && reading.children === undefined) return null;

  const adults = reading.adults ?? 0;
  const children =
    reading.children !== undefined
      ? reading.children
      : adults > 0
        ? (reading.childAges?.length ?? 0)
        : 0;

  if (!Number.isFinite(adults) || !Number.isFinite(children)) return null;
  if (adults < 0 || adults > MAX_STATED_PARTY || children < 0 || children > MAX_STATED_PARTY) return null;
  const total = adults + children;
  if (total < 1 || total > MAX_STATED_PARTY) return null;

  return { adults, children, total };
}

/**
 * Jumlah tamu untuk balasan ketersediaan.
 * "2 kamar" tidak boleh menimpa 4 tamu yang sudah tersimpan.
 */
export function resolveDisplayedGuests(
  message: string,
  slots?: Record<string, unknown> | null,
): ParsedGuestCount | null {
  const parsed = parseGuestCountFollowup(message);
  const stored = guestsFromStoredSlots(slots);
  if (!parsed) return stored;
  if (!stored || parsed.total >= stored.total) return parsed;
  const roomCount = parseRequestedRoomCount(message);
  if (roomCount != null && parsed.total === roomCount && stored.total > parsed.total) return stored;
  return parsed;
}

/** Jumlah tamu yang sudah ada di slot percakapan. Tidak memakai ringkasan sesi lama. */
export function guestsFromStoredSlots(
  slots?: Record<string, unknown> | null,
): ParsedGuestCount | null {
  if (!slots) return null;
  const read = (value: unknown): number | undefined => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > MAX_STATED_PARTY) return undefined;
    return n;
  };
  const adults = read(slots.partialAdults) ?? read(slots.adults);
  const children = read(slots.partialChildren) ?? read(slots.children) ?? 0;
  if (adults === undefined && children < 1) return null;
  const adultCount = adults ?? 0;
  const total = adultCount + children;
  if (total < 1 || total > MAX_STATED_PARTY) return null;
  return { adults: adultCount, children, total };
}

/** Ambil jumlah kamar eksplisit dari pesan, tanpa menganggapnya sebagai jumlah tamu. */
export function parseRequestedRoomCount(message: string): number | null {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return null;
  const match =
    text.match(/\b(\d{1,2})\s*(?:kamar|rooms?)\b/i) ??
    text.match(/\b(?:kamar|rooms?)\s*(?::?\s*)?(\d{1,2})\b/i);
  if (!match) return null;
  const count = Number(match[1]);
  if (!Number.isInteger(count) || count < 1 || count > 20) return null;
  return count;
}

/**
 * Permintaan kuantitas kamar seperti "mau 3 kamar" adalah kebutuhan booking,
 * bukan pertanyaan availability biasa. Pesan ini harus diteruskan ke agent agar
 * agent membandingkan kebutuhan dengan stok dan menawarkan kombinasi/alternatif,
 * alih-alih fast-path mengulang daftar lalu menanyakan jumlah tamu lagi.
 */
export function isExplicitRoomCountRequirement(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text || text.length > 180 || parseRequestedRoomCount(text) === null) return false;
  if (/\b(hanya|cuma|tinggal|tersedia|available|ada)\b/i.test(text)) return false;
  return (
    /\b(mau|ingin|butuh|perlu|memerlukan|cari|ambil|pesan|booking|book|reserve|rencana|rencananya|jadinya)\b/i.test(text) ||
    /^\d{1,2}\s*(?:kamar|rooms?)\b/i.test(text)
  );
}

/** True bila pesan tamu DIBUKA dengan sapaan — agar bot membalas sapaan
 *  hanya saat tepat (turn pembuka), tidak mengulang di tengah percakapan. */
export function messageOpensWithGreeting(message: string): boolean {
  return /^\s*(halo|hai|hi|hei|hey|hello|assalam|selamat\s+(pagi|siang|sore|malam)|pagi|siang|sore|malam)\b/i.test(
    message,
  );
}

export function isExplicitBookingOrder(message: string, rooms: Array<{ name?: unknown }>): boolean {
  const text = message.toLowerCase();
  if (!ORDER_VERB_RE.test(text)) return false;
  const mentionsRoom = (rooms ?? []).some((r) => {
    const nm = String(r?.name ?? "")
      .toLowerCase()
      .trim();
    return nm.length >= 3 && text.includes(nm);
  });
  return mentionsRoom || /\b(extra\s*-?\s*bed|extrabed|atas\s+nama)\b/i.test(text);
}

/**
 * Tamu meminta DETAIL satu tipe kamar ("boleh lihat type family room?",
 * "family room isinya 2 kamar tidur?", "kamarnya seperti apa?") — bukan
 * pertanyaan ketersediaan. Insiden 26 Agu 2026: fast-path availability
 * mengirim ulang daftar kamar yang sama tiga kali karena pesan ini lolos
 * lewat kata "room/kamar". Turn seperti ini harus sampai ke agent supaya
 * bisa memakai `get_room_specifications` / `send_room_photos`.
 */
export function isRoomTypeDetailQuestion(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text || text.length > 200) return false;
  // Pesan yang jelas menanyakan stok/tanggal tetap jalur availability.
  if (/\b(ready|tersedia|available|avail|kosong|masih ada|tanggal|tgl)\b/i.test(text)) return false;
  const mentionsType =
    /\b(family\s*(room|suite)|grand\s*deluxe|deluxe|single|suite|tipe|type|unit)\b/i.test(text);
  const asksDetail =
    /\b(lihat|liat|liatin|lihatin|detail|detil|seperti apa|spek|spesifikasi|isinya|isi|fasilitas|berapa kamar tidur|kamar tidurnya|layout|denah|gimana|bagaimana)\b/i.test(
      text,
    );
  return mentionsType && asksDetail;
}

const ROOM_WORD_TYPO_RE = /\b(kamqr|kamarq|kamrq|kmqr|kmar|kmrr|kamr|kmr)\b/gi;
const BERARTI_TYPO_RE = /\b(brarti|brartinya|brati|berati)\b/gi;

/** Typo kamar/berarti yang sering muncul di WhatsApp (`kamqr`, `kmr`, `brarti`). */
export function normalizeRoomWordTypos(message: string): string {
  return message
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(ROOM_WORD_TYPO_RE, "kamar")
    .replace(BERARTI_TYPO_RE, "berarti")
    .trim();
}

/**
 * Tamu menanyakan struktur unit vs kamar tidur
 * ("1 unit itu 1 kamar?", "1 unit isi berapa kamar?", "bedanya 1 unit sama 1 kamar"),
 * termasuk typo `kamqr` / `kmr`. Bukan pertanyaan stok.
 *
 * Insiden 12 Des 2026 (Kak Berlian): "1 unit itu 1 kamqr brarti ya?" tidak
 * dikenali, lalu dibalas daftar ketersediaan semua tipe.
 */
export function isUnitBedroomClarification(message: string): boolean {
  const text = normalizeRoomWordTypos(message);
  if (!text || text.length > 280) return false;
  const mentionsRoom = /\bkamar\s+tidur\b/.test(text) || /\bkamar(?!\s+mandi)\b/.test(text);
  if (!/\bunit\b/.test(text) || !mentionsRoom) return false;
  const asksStructure =
    /\b(berarti|maksudnya|artinya|itu|adalah|yaitu|isi|isinya|berapa|beda|bedanya|perbedaan|sama)\b/.test(
      text,
    );
  if (!asksStructure) return false;
  const unitNearRoom =
    /\bunit\b[^?\n]{0,48}\bkamar(?!\s+mandi)\b/.test(text) ||
    /\bkamar(?!\s+mandi)\b[^?\n]{0,48}\bunit\b/.test(text) ||
    /\bunit\b[^?\n]{0,48}\bkamar\s+tidur\b/.test(text) ||
    /\bkamar\s+tidur\b[^?\n]{0,48}\bunit\b/.test(text);
  if (!unitNearRoom) return false;
  // Cek stok bertanggal tetap jalur availability, kecuali tamu memang membandingkan unit dan kamar.
  if (
    shouldUseDeterministicAvailability(text) &&
    !/\b(berarti|maksudnya|artinya|isi|isinya|beda|bedanya|perbedaan)\b/.test(text)
  ) {
    return false;
  }
  return true;
}

/**
 * Konfirmasi jumlah kamar dari daftar yang baru dikirim ("berarti dapatnya
 * 1 kamar ya kak?"). Bukan permintaan cek ulang ketersediaan.
 */
export function isRoomCountConfirmationQuestion(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text || text.length > 140) return false;
  return (
    /\b(berarti|jadi|jd|maksudnya)\b/i.test(text) &&
    /\b(kamar|unit|room)\b/i.test(text) &&
    !/\b(tanggal|tgl|tersedia|ready|kosong)\b/i.test(text)
  );
}

export function looksLikeBookingInquiry(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text || text.length > 240) return false;
  if (isPerRoomRentalClarification(text)) return false;
  if (isExplicitRoomCountRequirement(text)) return false;
  if (isRoomTypeDetailQuestion(text)) return false;
  if (isRoomCountConfirmationQuestion(text)) return false;
  if (isUnitBedroomClarification(text)) return false;
  if (isNonAvailabilityFollowup(text)) return false;
  if (
    /\b(ukuran|kasur|bed|tempat tidur|ruang tamu|ruang tengah|ruang keluarga|ruang kumpul|living room|dapur|pantry|mushola|musholla|lift|fasilitas|sarapan|breakfast|wifi|ac\b|tv\b|air panas|handuk|kamar mandi|toilet|shower|luas|meter|m2|lantai|view|pemandangan|smoking|merokok|parkir|kolam|balkon|bersih|kebersihan|berisik|bising|tenang|aman|keamanan)\b/i.test(
      text,
    )
  ) {
    return false;
  }
  if (
    /\b(ready|tersedia|available|avail|kosong|ada kamar|cek kamar|cek ketersediaan|booking|pesan kamar|menginap|masih ada|masih available|harga|rate|tarif|per malam|permalam|penuh)\b/i.test(
      text,
    )
  ) {
    return true;
  }
  if (
    /\bpilihan(?:nya)?\s+(?:kamar|apa|yg|yang|mana)\b/i.test(text) &&
    !/\b(bayar|pembayaran|transfer|rekening)\b/i.test(text)
  ) {
    return true;
  }
  return /\b(kamar|room|guesthouse|guest house|penginapan)\b/i.test(text);
}

/**
 * Satu sumber kebenaran untuk "tamu minta media" (foto / gambar / video /
 * brosur / katalog / virtual tour).
 *
 * Dipakai bersama oleh:
 *   - wa-autoreply.service  → mematikan fast-path deterministik supaya turn
 *     ini sampai ke agent yang bisa memanggil `send_room_photos`.
 *   - multi-agent-orchestrator → memaksa routing ke Front Office, satu-satunya
 *     agent yang memegang tool media.
 *
 * Insiden 9 Agu 2026: definisi ini sebelumnya hanya hidup sebagai regex lokal
 * di service dan tidak dikenal router, sehingga permintaan foto bisa mendarat
 * di Pricing Agent dan dijawab "kami belum bisa menampilkan gambar kamar".
 */
/**
 * "Lihat kamar" tanpa kata foto: "mau lihat kamar", "boleh melihat kamarnya",
 * "pengen liat kamar2nya", "show me the room", "contoh kamarnya".
 *
 * Insiden 1 Okt 2026: "apakah saya boleh melihat kamarnya kak?" tidak dikenali
 * karena pola hanya mengenal "lihat/liat" tanpa awalan "me-"; bot menjawab
 * deskripsi kamar tanpa brosur. Kunjungan langsung ("lihat kamar langsung",
 * "datang survei") BUKAN permintaan media — lihat `IN_PERSON_VISIT_RE`.
 */
const VIEW_ROOM_RE =
  /\b(?:me|di)?(?:lihatt?|liatt?)(?:in|kan)?(?:[-\s]+(?:me|di)?(?:lihatt?|liatt?)(?:in|kan)?)?\b|\b(?:me)?(?:perlihat|tunjuk|nunjuk)(?:kan|in)?\b|\bshow(?:\s+me)?\b|\bsee\b/i;
const VIEW_ROOM_TARGET_RE =
  /\b(?:kamar(?:2|-kamar)?(?:nya)?(?!\s+mandi)|rooms?|interior(?:nya)?)\b/i;
const IN_PERSON_VISIT_RE = /\b(langsung|datang|survei|survey|ke lokasi|on ?site|in person)\b/i;

export function isViewRoomRequest(message: string): boolean {
  const text = normalizeGuestMediaText(message ?? "");
  if (IN_PERSON_VISIT_RE.test(text)) return false;
  if (/\bcontoh\s+kamar(?:nya)?\b/i.test(text)) return true;
  // Kata kerja "lihat" lalu kamar dalam ±25 karakter (bukan "kamar" lalu "lihat" saja).
  const m = VIEW_ROOM_RE.exec(text);
  if (!m) return false;
  const after = text.slice(m.index + m[0].length, m.index + m[0].length + 25);
  return VIEW_ROOM_TARGET_RE.test(after);
}

export function isMediaRequest(message: string): boolean {
  const text = normalizeGuestMediaText(message ?? "");
  if (isGuestMediaExcluded(text)) return false;
  return GUEST_MEDIA_WORD_RE.test(text) || isViewRoomRequest(text) || isRoomLookAsk(text);
}

/**
 * Pertanyaan lain di pesan yang sama (kamar mandi, harga, wifi/ac yang
 * ditanyakan, atau pesan panjang multi-pertanyaan). Fast-path kaleng tidak
 * boleh menelan sisanya — brosur dikirim dulu, jawabannya diserahkan ke AI.
 */
/** Pertanyaan lain yang bukan sopan-santun di sekitar minta foto/lihat kamar. */
const SUBSTANTIVE_COMPANION_RE =
  /\b(?:berapa|kenapa|mengapa|kapan|kamar\s*mandi|toilet|\bwc\b|dalam\s+atau|di\s*luar|diluar|harga|tarif|kosong|tersedia|bayar|transfer|lokasi|alamat|check-?in|check-?out)\b/i;
/** "apakah saya boleh melihat…" dan "kayak gimana" adalah permintaan media, bukan pertanyaan kedua. */
const POLITE_MEDIA_RE = /\b(?:apakah|gimana|bagaimana)\b/i;

function hasCompanionQuestion(text: string): boolean {
  const n = normalizeGuestMediaText(text);
  if (/[?]/.test(n) && /\b(?:wifi|wi-fi|\bac\b)\b/i.test(n)) return true;
  const parts = n
    .split(/[?\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const clauses = parts.length > 0 ? parts : [n];
  return clauses.some((clause) => {
    if (SUBSTANTIVE_COMPANION_RE.test(clause)) {
      if (
        isGeneralFacilityQuestion(clause) &&
        !/\b(?:kamar\s*mandi|toilet|harga|tarif|berapa|kosong|tersedia|bayar)\b/i.test(clause)
      ) {
        return false;
      }
      return true;
    }
    if (!POLITE_MEDIA_RE.test(clause)) return false;
    return !(isMediaRequest(clause) || isViewRoomRequest(clause) || isRoomLookAsk(clause));
  });
}

export function shouldAnswerMediaWithAi(text: string): boolean {
  const n = normalizeGuestMediaText(text ?? "");
  if (!n.trim() || !isMediaRequest(n)) return false;
  if (n.length > 280) return true;
  if (isGeneralFacilityQuestion(n) && !hasCompanionQuestion(n)) return false;
  return hasCompanionQuestion(n);
}

/**
 * Versi burst: benar bila SALAH SATU pesan tamu yang belum terjawab meminta
 * media. Memakai hanya pesan terakhir tidak cukup — pada insiden 9 Agu 2026
 * tamu menulis "apakah ada gambarnya kak?" lalu "harganya berapa ya ka",
 * sehingga pemeriksaan pesan-terakhir kehilangan permintaan fotonya dan turn
 * itu dirutekan sebagai pertanyaan harga.
 */
export function burstWantsMedia(messages: Array<{ direction: string; body?: string }>): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.direction !== "in") break;
    if (isMediaRequest(m.body ?? "")) return true;
  }
  return false;
}

export function isTonightReply(message: string): boolean {
  return /\b(malam ini|nanti malam|hari ini|today)\b/i.test(message);
}

export function hasRecentPriceContext(
  messages: Array<{ direction: string; body: string }>,
): boolean {
  const recent = messages
    .slice(-6)
    .map((m) => m.body)
    .join("\n")
    .toLowerCase();
  return /\b(harga|rate|tarif|kamar|guest house|guesthouse|tanggal spesifik|check-in|check.?in|ketersediaan)\b/i.test(
    recent,
  );
}
