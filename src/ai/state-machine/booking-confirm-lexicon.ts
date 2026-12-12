/**
 * Satu daftar kata untuk langkah konfirmasi ringkasan (CONFIRMING_BOOKING).
 *
 * Daftar afirmasi sengaja pendek: hanya jawaban singkat yang sama artinya
 * dengan "Ya" / "sudah sesuai". "Terima kasih" sendiri bukan konfirmasi.
 * Kalimat panjang, angka jam, atau kata "malam" sebagai waktu tiba tidak
 * masuk daftar ini dan tidak dianggap koreksi.
 *
 * Perubahan perilaku (perlu persetujuan pemilik): oke, ok, oke kak, ok kak,
 * siap, baik, baik kak, iya, betul, dan benar menulis booking yang sama dengan "Ya".
 * Kata longgar yang dulu ikut menulis ("gas", "boleh", "mantap", "cocok", "fix",
 * "deal", "monggo", "correct") tidak lagi cukup sendiri; bot minta "Ya" / "sudah sesuai".
 *
 * Frasa utuh untuk melanjutkan ("lanjut proses", "lanjut booking", "bisa lanjut",
 * "boleh lanjut", "gas proses", "silakan proses", "diproses", "proses kak") sama
 * dengan "Ya". "gas", "boleh", dan "bisa" sendiri tetap bukan konfirmasi.
 * Negasi, penundaan ("nanti dulu", "tunda"), dan pertanyaan tidak menulis booking.
 */
import { mentionsPayAtCheckin } from "@/lib/deposit-policy";

/** Kata yang berdiri sendiri (plus sapaan) = setuju ringkasan. */
export const SUMMARY_AFFIRMATIVE_WORDS = [
  "ya",
  "iya",
  "yes",
  "yup",
  "yoi",
  "ok",
  "oke",
  "okay",
  "okey",
  "siap",
  "sip",
  "baik",
  "betul",
  "benar",
  "bener",
  "setuju",
  "lanjut",
  "lanjutkan",
  "sesuai",
] as const;

/** Sapaan/partikel yang boleh menempel, bukan isi konfirmasi. */
export const SUMMARY_APPROVAL_PARTICLES = [
  "kak",
  "ka",
  "kk",
  "kakak",
  "min",
  "mbak",
  "mak",
  "mas",
  "bang",
  "pak",
  "bu",
  "deh",
  "aja",
  "saja",
  "dong",
  "sih",
] as const;

/**
 * Penolakan ringkasan. "kurang" tidak mencakup "kurang lebih" (perkiraan jam).
 */
export const BOOKING_NEGATION_WORDS = [
  "belum",
  "blm",
  "blom",
  "tidak",
  "tdk",
  "tak",
  "gak",
  "ga",
  "gk",
  "nggak",
  "ngga",
  "enggak",
  "engga",
  "bukan",
  "bkn",
  "jangan",
  "salah",
  "keliru",
  "kurang",
  "no",
  "nope",
  "not",
] as const;

/** Kata yang meminta ubah data, bukan sekadar menyebut jam atau "malam". */
export const BOOKING_CORRECTION_WORDS = [
  "ganti",
  "ubah",
  "diubah",
  "rubah",
  "koreksi",
  "revisi",
  "tapi",
  "tp",
  "tetapi",
  "namun",
  "seharusnya",
  "harusnya",
  "mestinya",
  "maksud",
  "maksudnya",
  "ralat",
  "batal",
  "cancel",
] as const;

const AFFIRMATIVE_PATTERN =
  "ya|iyaa+|iya|yess+|yes|yup|yoi|ok+|oke|okey|okay|siap|sip|baik|betul|btul|benar|bener|bnr|bner|setuju|lanjutkan|lanjut|sesuai";

const PARTICLE_PATTERN =
  "ya|iya|yaa+|betul|benar|bener|kak|ka|kk|kakak|min|mba?k|mak|mas|bang|pak|bu|deh|aja|saja|dong|sih|banget|sesuai|lanjutkan|lanjut";

const THANKS_PATTERN = "terima\\s*kasih|terimakasih|makasih|trims?|thanks?|thank\\s*you|thx|tq";

/** Seluruh pesan harus afirmasi singkat. Bukan "ya" yang terselip di kalimat. */
const PURE_BOOKING_APPROVAL_RE = new RegExp(
  `^(?:(?:ya|iya|oke|ok|baik)[\\s,.!]+)*(?:(?:sudah|udah)\\s+)?(?:${AFFIRMATIVE_PATTERN})` +
    `(?:[\\s,.!]+(?:${PARTICLE_PATTERN}|${THANKS_PATTERN}))*[\\s.!,🙏👍]*$`,
  "iu",
);

const THANKS_ONLY_RE = new RegExp(
  `^(?:${THANKS_PATTERN})(?:[\\s.!,🙏]+(?:kak|ka|kk|kakak|ya|iya|min|mba?k|mas|pak|bu))*[\\s.!,🙏]*$`,
  "iu",
);

const NEGATION_RE =
  /\b(?:belum|blm|blom|tidak|tdk|tak|gak|ga|gk|nggak|ngga|enggak|engga|bukan|bkn|jangan|salah|keliru|no|nope|not)\b|\bkurang\b(?!\s+lebih)/i;

const CORRECTION_VERB_RE =
  /\b(?:ganti|ubah|diubah|rubah|koreksi|revisi|tapi|tp|tetapi|namun|seharusnya|harusnya|mestinya|maksud(?:nya)?|ralat|batal|cancel)\b/i;

/**
 * Seluruh pesan meminta booking diproses.
 * "gas" / "boleh" / "bisa" hanya sah sebagai pengantar frasa ini, bukan sendiri.
 * Insiden 12 Des 2026: "Lanjut proses" tidak lolos PURE_BOOKING_APPROVAL_RE
 * karena "proses" bukan partikel, lalu jatuh ke balasan "saya tunggu kabarnya".
 */
const PROCEED_PARTICLE =
  "kak|ka|kk|kakak|min|mba?k|mak|mas|bang|pak|bu|deh|aja|saja|dong|sih|banget|ya|iya|yaa+|dulu";
const PROCEED_OBJECT = "proses(?:nya)?|booking(?:nya)?|pemesanan(?:nya)?|reservasi(?:nya)?";
const PROCEED_BOOKING_RE = new RegExp(
  `^(?:(?:${PROCEED_PARTICLE})[\\s,.!]+)*` +
    `(?:(?:ya|iyaa+|iya|oke|okey|okay|ok|baik)[\\s,.!]+)*` +
    `(?:(?:silakan|silahkan|tolong|mohon|langsung)[\\s,.!]+|(?:bisa|boleh)[\\s,.!]+|gas+[\\s,.!]+|(?:siap|sip)[\\s,.!]+)?` +
    `(?:` +
    `(?:lanjutkan|lanjut)(?:[\\s,.!]+(?:${PROCEED_OBJECT}))?` +
    `|` +
    `(?:di\\s*)?proses(?:kan)?(?:nya)?(?:[\\s,.!]+(?:booking(?:nya)?|pemesanan(?:nya)?|reservasi(?:nya)?))?` +
    `)` +
    `(?:[\\s,.!]+(?:${PROCEED_PARTICLE}|${THANKS_PATTERN}))*` +
    `[\\s.!,🙏👍]*$`,
  "iu",
);

/** Menunda, bukan menyetujui. "nanti saat check-in" (cara bayar) bukan penundaan. */
const BOOKING_DEFERRAL_RE =
  /\b(?:di|ter)?tunda\b|\bnanti\s+(?:dulu|aja|saja)\b|\b(?:nunggu|tunggu|menunggu)\s+dulu\b/iu;

const PROCEED_QUESTION_RE =
  /\b(?:apakah|apa|berapa|bagaimana|gimana|kapan|kenapa|mengapa|kalau|kalo|klo|kl|harus)\b/iu;

export function isBookingDeferralMessage(message: string): boolean {
  const text = normalizeConfirmText(message);
  if (!text || text.includes("?")) return false;
  return BOOKING_DEFERRAL_RE.test(text);
}

export function isProceedBookingPhrase(message: string): boolean {
  const text = normalizeConfirmText(message);
  if (!text || text.includes("?")) return false;
  if (BOOKING_DEFERRAL_RE.test(text) || PROCEED_QUESTION_RE.test(text)) return false;
  if (NEGATION_RE.test(text) || CORRECTION_VERB_RE.test(text)) return false;
  return PROCEED_BOOKING_RE.test(text);
}

const CHECK_IN_RE = /\b(?:check[\s-]?in|checkin|cek[\s-]?in|cekin)\b/i;
const CHECK_OUT_RE = /\b(?:check[\s-]?out|checkout|cek[\s-]?out|cekout)\b/i;
const CLOCK_RE = /\bjam\s*(?:setengah\s*)?\d{1,2}(?:[:.]\d{2})?\b/i;
const TIME_OF_DAY_RE = /\b(?:pagi|siang|sore|malam)\b|\bagak\s+malam\b/i;
const ARRIVAL_VERB_RE = /\b(?:datang|tiba|sampai|sampe|nyampe|nyampai|kedatangan|arrive|arrival)\b/i;
const DAY_MONTH_RE =
  /\b\d{1,2}\s+(?:jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu(?:stus)?|agt|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)\b|\b(?:jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu(?:stus)?|agt|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)\s+\d{1,2}\b/i;
/** "2 malam" = durasi menginap. "jam 7 malam" = jam, bukan durasi. */
const STAY_NIGHTS_RE = /(?<!jam\s)\b\d{1,2}\s*malam\b/i;

export function normalizeConfirmText(message: string): string {
  return (message ?? "")
    .replace(/\u200b|\u200c|\u200d|\ufeff/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Buang klausa bayar di tempat, termasuk "saat check in" yang menempel.
 * "check in" di dalam frasa pembayaran bukan koreksi tanggal menginap.
 */
export function stripPayAtPropertyClause(message: string): string {
  if (!mentionsPayAtCheckin(message)) return normalizeConfirmText(message);
  return message
    .replace(
      /,?\s*\b(?:bayar(?:nya)?\s+(?:di\s*tempat|ditempat|dtempat|di\s+lokasi|langsung(?:\s+(?:di\s*tempat|ditempat|dtempat))?|pas\s+(?:datang|check[\s-]?in|sampai)|saat\s+(?:datang|check[\s-]?in|tiba))|lunas\s+(?:di\s*tempat|ditempat|dtempat)|cash\s+(?:di\s*tempat|ditempat|dtempat|saat\s+check[\s-]?in|pas\s+datang)|cod)(?:\s+(?:ya|aja|saja|kak|ka|kk|dong|deh))*?(?:\s+(?:nanti\s+)?(?:saat|pas|waktu)\s+check[\s-]?in)?/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!])/g, "$1")
    .replace(/^[,\s]+|[,\s]+$/g, "")
    .trim();
}

function confirmText(message: string): string {
  const raw = normalizeConfirmText(message).toLowerCase();
  if (!raw) return "";
  return mentionsPayAtCheckin(raw) ? stripPayAtPropertyClause(raw).toLowerCase() : raw;
}

/** Tanggal, durasi menginap, jumlah tamu, kamar, nama, atau nomor — bukan jam tiba. */
export function messageIndicatesBookingSlotChange(message: string): boolean {
  const text = confirmText(message);
  if (!text) return false;
  if (/\b(?:tanggal|tgl)\b/i.test(text)) return true;
  if (DAY_MONTH_RE.test(text)) return true;
  if (CHECK_OUT_RE.test(text)) return true;
  if (STAY_NIGHTS_RE.test(text)) return true;
  if (CHECK_IN_RE.test(text) && !isClockOrLateArrivalPhrase(text)) return true;
  if (/\b(?:nama|email|e-mail)\b/i.test(text)) return true;
  if (/\b(?:hp|whatsapp)\b/i.test(text) && /\d/.test(text)) return true;
  if (/\bnomor\b/i.test(text) && /\d{6,}/.test(text.replace(/\D/g, ""))) return true;
  if (/\b(?:deluxe|single|family|suite|grand)\b/i.test(text)) return true;
  if (/\b\d+\s*kamar\b/i.test(text)) return true;
  if (/\bkamar\b/i.test(text) && /\b(?:ganti|ubah|tambah|jadi|pindah)\b/i.test(text)) return true;
  if (/\b(?:tamu|dewasa|anak|orang|pax)\b/i.test(text) && /\d/.test(text)) return true;
  if (/\bjumlah\s+(?:tamu|orang|dewasa|anak|kamar)\b/i.test(text)) return true;
  if (/\bextra\s*bed\b|\bextrabed\b/i.test(text)) return true;
  return false;
}

function isClockOrLateArrivalPhrase(text: string): boolean {
  if (/\b(?:tanggal|tgl)\b/i.test(text)) return false;
  if (DAY_MONTH_RE.test(text)) return false;
  if (STAY_NIGHTS_RE.test(text)) return false;
  if (CHECK_OUT_RE.test(text)) return false;
  return (
    CLOCK_RE.test(text) ||
    TIME_OF_DAY_RE.test(text) ||
    /\b(?:telat|terlambat|larut)\b/i.test(text)
  );
}

/**
 * Info jam tiba / ETA saat ringkasan, bukan permintaan ubah tanggal atau kamar.
 * Contoh: "datang jam 7 malam", "sampai sore", "nyampe sekitar jam 9", "check in agak malam".
 */
export function isArrivalTimeNote(message: string): boolean {
  const text = confirmText(message);
  if (!text || text.includes("?")) return false;
  if (/\b(?:berapa|apakah|gimana|bagaimana|kenapa|mengapa)\b/i.test(text)) return false;
  if (NEGATION_RE.test(text) || CORRECTION_VERB_RE.test(text)) return false;
  if (messageIndicatesBookingSlotChange(text)) return false;

  const clock = CLOCK_RE.test(text);
  const timeOfDay = TIME_OF_DAY_RE.test(text);
  const arrivalVerb = ARRIVAL_VERB_RE.test(text);
  const lateCheckIn =
    CHECK_IN_RE.test(text) &&
    (timeOfDay || /\b(?:telat|terlambat|larut)\b/i.test(text) || clock);
  if (lateCheckIn) return true;
  if (arrivalVerb && (clock || timeOfDay)) return true;
  if (clock && timeOfDay) return true;
  if (clock && /\b(?:sekitar|kira-kira|kira2|kurang\s+lebih)\b/i.test(text)) return true;
  return false;
}

/** "Terima kasih" saja, boleh dengan sapaan. Bukan "oke terima kasih". */
export function isThanksOnlyMessage(message: string): boolean {
  const text = normalizeConfirmText(message);
  if (!text || text.includes("?")) return false;
  return THANKS_ONLY_RE.test(text);
}

/** "Sudah betul, bayar di lokasi nanti saat check in" = setuju + bayar di tempat. */
function isAffirmationPlusPayAtProperty(message: string): boolean {
  if (!mentionsPayAtCheckin(message) || message.includes("?")) return false;
  const match = message.match(/^([\s\S]+?)[,.]?\s+\b(?:bayar(?:nya)?|lunas|cash|cod)\b/i);
  if (!match) return false;
  const prefix = match[1].replace(/[,.\s]+$/g, "").trim();
  if (!prefix || isBookingNegationOrCorrection(prefix)) return false;
  if (BOOKING_DEFERRAL_RE.test(message) || BOOKING_DEFERRAL_RE.test(prefix)) return false;
  return PURE_BOOKING_APPROVAL_RE.test(prefix) || isProceedBookingPhrase(prefix);
}

export function isBookingConfirmationMessage(message: string): boolean {
  const text = normalizeConfirmText(message);
  if (!text || text.includes("?")) return false;
  if (isThanksOnlyMessage(text)) return false;
  // Penundaan ("nanti dulu", "tunda") bukan persetujuan, juga bukan koreksi slot.
  if (isBookingDeferralMessage(text)) return false;
  // Negasi/koreksi SELALU didahulukan: "belum sesuai", "iya, jumlah tamu 5"
  // bukan persetujuan ringkasan.
  if (isBookingNegationOrCorrection(text)) return false;
  // Jam tiba yang diakhiri "ya kak" bukan persetujuan booking.
  if (isArrivalTimeNote(text)) return false;
  if (PURE_BOOKING_APPROVAL_RE.test(text)) return true;
  if (isProceedBookingPhrase(text)) return true;
  return isAffirmationPlusPayAtProperty(text);
}

/**
 * True hanya bila pesan menolak ringkasan atau meminta ubah slot
 * (tanggal, jumlah tamu, kamar, nama, nomor, "bukan"/"salah"/"ganti"/"ubah").
 * Angka jam dan "malam" sebagai waktu tiba bukan koreksi.
 */
export function isBookingNegationOrCorrection(message: string): boolean {
  const text = confirmText(message);
  if (!text) return false;
  if (NEGATION_RE.test(text)) return true;
  if (CORRECTION_VERB_RE.test(text)) return true;
  if (isArrivalTimeNote(text)) return false;
  return messageIndicatesBookingSlotChange(text);
}

const ARRIVAL_NOTE_PREFIX = "Perkiraan kedatangan:";

export function describeArrivalTime(message: string): string {
  const text = normalizeConfirmText(message);
  const clock = text.match(
    /\bjam\s*(?:setengah\s*)?\d{1,2}(?:[:.]\d{2})?(?:\s*(?:pagi|siang|sore|malam))?\b/i,
  );
  if (clock) {
    const sekitar = /\b(?:sekitar|kira-kira|kira2|kurang\s+lebih)\b/i.test(text) ? "sekitar " : "";
    return `kedatangan ${sekitar}${clock[0].toLowerCase().replace(/\s+/g, " ")}`;
  }
  if (/\bagak\s+malam\b/i.test(text)) return "check-in agak malam";
  if (/\b(?:telat|terlambat|larut)\b/i.test(text)) return "kedatangan lebih malam";
  const tod = text.match(/\b(pagi|siang|sore|malam)\b/i);
  if (tod) return `kedatangan ${tod[1].toLowerCase()}`;
  return "perkiraan waktu kedatangan";
}

/** Simpan ETA di specialRequests yang sudah ada. Tidak menambah kolom. */
export function rememberArrivalNote(context: { specialRequests?: string }, message: string): void {
  const body = normalizeConfirmText(message).slice(0, 300);
  if (!body) return;
  const line = `${ARRIVAL_NOTE_PREFIX} ${body}`;
  const kept = (context.specialRequests ?? "")
    .split("\n")
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(ARRIVAL_NOTE_PREFIX));
  context.specialRequests = [...kept, line].join("\n");
}

/** Ack singkat + minta "Ya" / "sudah sesuai". Tidak mengulang ringkasan. */
export function buildArrivalTimeAck(message: string): string {
  const when = describeArrivalTime(message);
  return (
    `Baik Kak, ${when} saya catat. Check-in mulai pukul 14.00, kedatangan lebih malam tidak masalah ya. ` +
    `Kalau data booking tadi sudah sesuai, balas "Ya" atau "sudah sesuai" ya Kak.`
  );
}
