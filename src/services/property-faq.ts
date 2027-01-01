/**
 * Property FAQ builder — SATU-SATUNYA sumber jawaban FAQ deterministik
 * (greeting, thanks, alamat, kontak, jam check-in/out, wifi, parkir,
 * fasilitas, aturan tamu satu kamar).
 *
 * Konsolidasi 3 Jul 2026 (O3): sebelumnya logika ini terpecah di DUA builder
 * dalam wa-autoreply.service.ts (`buildFastFaqReply` dijalankan sebelum jalur
 * availability, `buildDeterministicPropertyFaqReply` sesudahnya) dengan regex
 * dan template yang saling berbeda — bug "checkout" harus ditambal dua kali.
 * Kini satu builder dengan `mode`:
 *   - "early": dipanggil SEBELUM fast-path availability → blocklist kata
 *     booking/harga/tanggal aktif agar "halo, ada kamar ga?" tetap sampai ke
 *     jalur availability.
 *   - "late": dipanggil SETELAH jalur availability mendapat kesempatan →
 *     blocklist dilewati.
 *
 * Pure function — tanpa I/O — sehingga scripts/test-chatbot-fastpath.ts bisa
 * mengimpor langsung (tidak ada lagi salinan manual yang bisa drift).
 */

import {
  bookingMethodGuestText,
  buildFacilityReply,
  buildPaymentPolicyAnswer,
  findMentionedRooms,
  isGuestPaymentQuestion,
  isGuestCompletedPaymentStatement,
  parseStayNightsFromMessage,
  type FacilityRoom,
} from "@/ai/state-machine/booking-inline-answers";
import { mentionsExplicitDateSignal } from "@/lib/id-date";
import { isGeneralFacilityQuestion } from "@/lib/guest-media-request";
import { buildRoomSharingReply } from "@/services/room-sharing-policy";
import { detectFacilityTopic } from "@/services/room-facility-kb";
import { findNearbyCategory, formatNearbyReply } from "./nearby-places";
import { buildRoomComparisonReply, isRoomComparisonQuestion } from "./room-comparison";
import {
  planGuestArrivalTurn,
  type ArrivalStaffAlert,
  type PendingStaffCheck,
} from "./wa-autoreply/arrival-time-request";

export interface PropertyFaqReply {
  reply: string;
  intent: string;
  /** Pertanyaan fasilitas umum: kirim brosur bersama teks ini. */
  sendBrochure?: boolean;
  /** Diisi bila balasan menjanjikan konfirmasi tim dan alert belum terkirim. */
  staffAlert?: ArrivalStaffAlert | null;
}

export interface PropertyFaqInput {
  message: string;
  property: Record<string, unknown> | null | undefined;
  rooms?: FacilityRoom[];
  /** true → jangan tambahkan opener "Halo Kak 👋 " (tamu sudah disapa / bot
   *  sudah membalas di sesi berjalan). */
  greetingUsed?: boolean;
  /** Nama tamu lama terverifikasi dari tabel guests (bukan display name mentah). */
  guestName?: string;
  mode: "early" | "late";
  /** Konfirmasi staf yang masih terbuka. Terima kasih tidak boleh menutupnya. */
  pendingStaffCheck?: PendingStaffCheck | null;
  /** Kamar yang sudah ditawarkan di turn sebelumnya. */
  offeredRoom?: string | null;
  /** Jam acuan untuk uji regresi. Default: sekarang. */
  now?: Date;
  /**
   * true bila jalur ketersediaan sudah dapat kesempatan. Pesan "kamar ready
   * + jam" baru dijawab di sini kalau ketersediaan tidak menghasilkan balasan.
   */
  availabilityAttempted?: boolean;
}

// ─── Guard patterns ──────────────────────────────────────────────────────────

/** Kata yang menandakan pesan milik jalur booking/availability, bukan FAQ. */
export const FAQ_BLOCK_RE =
  /\b(booking|pesan|reservasi|available|availability|tersedia|kamar|room|harga|rate|tarif|tanggal|check.?in|check.?out|malam|orang|tamu|bayar|transfer|dp|invoice)\b/i;

/** Sinyal komplain/kerusakan — template FAQ dilarang menjawab keluhan. */
export const COMPLAINT_SIGNAL_RE =
  /\b(rusak|patah|mati|lemot|lambat|putus|bocor|kotor|bau|berisik|bising|tidak bisa|ga bisa|gak bisa|nggak bisa|gabisa|g bisa|gbs|error|eror|bermasalah|komplain|keluhan|kecewa|baret|lecet|hilang|kemalingan|denda)\b/i;

// Kata tanya umum (dimana/gimana/where) sengaja tidak ada di sini: "kuncinya di mana?"
// biasanya ditanyakan tamu yang baru tiba, bukan yang mau pulang.
const KEY_RETURN_ACTION = String.raw`(?:taruh|taro|taroh|ditaruh|naruh|simpan|tinggal|di\s*tinggal|balikin|kembalikan|dikembalikan|serahkan|kasih|titip|leave|put|return|hand\s+in|drop\s+off)`;
const KEY_CHECKOUT_CONTEXT = String.raw`(?:(?:check|ceck|cek)\s*[- ]?\s*out|checkout|co|keluar|pulang)`;

/** Topik penarikan/pengembalian kunci; kata "terkunci" dan "dikunci" tidak cocok. */
export const KEY_RETURN_RE = new RegExp(
  `(?:\\b(?:kunci(?:\\s*nya)?|keys?)\\b.{0,120}\\b(?:${KEY_RETURN_ACTION}|${KEY_CHECKOUT_CONTEXT})\\b|\\b(?:${KEY_RETURN_ACTION}|${KEY_CHECKOUT_CONTEXT})\\b.{0,120}\\b(?:kunci(?:\\s*nya)?|keys?)\\b)`,
  "i",
);

const CHECKIN_KEY_CONTEXT_RE =
  /\b(?:(?:check|ceck|cek)\s*[- ]?\s*in|checkin|cekin|datang\s+(?:malam|pagi)|tiba\s+(?:malam|pagi)|baru\s+(?:datang|tiba|sampai)|ambil|diambil|ngambil|mengambil|dapet(?:in)?|dapatkan|minta|pick\s*up|collect|get)\b/i;
const KEY_RETURN_MULTI_INTENT_RE =
  /\b(?:late\s*(?:check|ceck|cek)\s*[- ]?\s*out|perpanjang|extend|tambah\s+malam|harga|tarif|rate|kamar\s+kosong|ada\s+kamar|booking|reservasi)\b/i;

export const KEY_RETURN_REPLY =
  "Untuk check-out, kuncinya cukup dibiarkan menempel di pintu kamar saja ya, Kak. Terima kasih sudah menginap di Pomah Guesthouse 🙏";

/** Topik kunci check-out harus lolos dari KB titik check-in, termasuk saat multi-intent. */
export function isCheckoutKeyTopic(message: string): boolean {
  const text = String(message ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return KEY_RETURN_RE.test(text) && !CHECKIN_KEY_CONTEXT_RE.test(text);
}

/** Hanya pertanyaan kunci saat check-out satu topik yang boleh dijawab template. */
export function isKeyReturnQuestion(message: string): boolean {
  const text = String(message ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!isCheckoutKeyTopic(text)) return false;
  // Tanda tanya berulang pada satu kalimat ("???") tetap satu pertanyaan.
  if ((text.match(/\?+/g) ?? []).length >= 2) return false;
  return !KEY_RETURN_MULTI_INTENT_RE.test(text);
}

/** Sinyal tanggal/durasi menginap — pesan begini adalah jawaban tanggal. */
const DATE_SIGNAL_RE =
  /\b(tgl\.?|tanggal|\d{1,2}\s*[-–/]\s*\d{1,2}|\d{1,2}\s*(?:jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu(?:stus)?|ags|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)|besok|lusa|minggu\s+depan|bulan\s+depan|malam\s+ini|nanti\s+malam|menginap(?:nya)?|senin|selasa|rabu|kamis|juma?t|sabtu|malming|weekend|akhir\s+pekan|hari\s+(?:senin|selasa|rabu|kamis|jumat|jum'?at|sabtu|minggu|ahad))\b/i;

/** Tanggal angka, kata relatif, atau nama hari — termasuk yang hanya resolver yang kenali (malam minggu). */
function hasStayDateSignal(raw: string): boolean {
  // "04.00 - 05.00" bukan rentang tanggal. Angka jam dilepas dulu supaya
  // "00 - 05" tidak kena pola tanggal `\d{1,2}-\d{1,2}`.
  const withoutClocks = raw.replace(/\b\d{1,2}[.:]\d{2}\b/g, " ");
  return DATE_SIGNAL_RE.test(withoutClocks) || mentionsExplicitDateSignal(raw);
}

/** Pertanyaan kamar mandi harus dijawab deterministik karena ini fakta bisnis tetap. */
const BATHROOM_TOPIC_RE =
  /\b(kamar\s*mandi|mandi(?:nya)?|toilet|wc|bathroom|bath\s*room|private\s*bathroom)\b/i;

/**
 * Pengunjung penjemput bukan tamu menginap. Jangan jadikan jumlah orang di
 * pesan seperti ini sebagai guest_count / adults / children booking.
 */
const VISITOR_PICKUP_TOPIC_RE =
  /\b(keluarga|teman|saudara|rombongan|orang tua|ortu).{0,80}\b(datang|dtg|jemput|menjemput|menunggu|nunggu|mampir|berkunjung)\b|\b(datang|dtg|jemput|menjemput|menunggu|nunggu|mampir|berkunjung).{0,80}\b(keluarga|teman|saudara|rombongan|orang tua|ortu)\b|\b(sebelum\s+check\s*[- ]?out|sebelum\s+checkout|menunggu\s+di\s+kamar)\b|\b(mua|perias|tukang\s+rias)\b.{0,80}\b(datang|dtg|masuk|ke\s+kamar)\b|\b(datang|dtg|masuk|ke\s+kamar)\b.{0,80}\b(mua|perias|tukang\s+rias)\b/i;

export function isVisitorPickupTopic(message: string): boolean {
  return VISITOR_PICKUP_TOPIC_RE.test(String(message ?? "").toLowerCase());
}

/**
 * Tamu berencana datang ke lokasi untuk survey/lihat kamar. Jangan dianggap
 * sekadar "terima kasih" atau penutup; balas dengan meminta estimasi jam.
 */
const VISIT_SURVEY_TOPIC_RE =
  /\b(?:nanti\s+)?(?:pagi|siang|sore|malam)?\s*(?:ini)?\s*(?:saya|kami|aku|kita)?\s*(?:akan|mau|ingin|rencana|kemungkinan)?\s*(?:ke|datang\s+ke|dtg\s+ke|menuju\s+ke)\s+(?:lokasi|penginapan|pomah|guesthouse|gh)\b|\b(?:survey|survei|lihat\s+kamar|cek\s+kamar|lihat\s+lokasi|cek\s+lokasi|mampir\s+ke\s+lokasi|datang\s+survey|datang\s+survei)\b/i;

/**
 * Tamu minta titik/share lokasi, termasuk ejaan chat yang tidak baku.
 * "Nt minta sharelooknya kak" = nanti minta share lokasinya (22 Nov 2026).
 * Bukan pertanyaan "kode booking dimana" / rekening.
 */
export function isLocationShareRequest(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (
    /\b(kode|booking(?:nya)?|reservasi(?:nya)?|pesanan(?:nya)?|invoice(?:nya)?|rekening|norek|no\.?\s*rek|pembayaran|bayar(?:nya)?|transfer(?:nya)?|tagihan(?:nya)?)\b/i.test(
      text,
    )
  ) {
    return false;
  }
  if (/\bshare\s*l(?:ook|ok|oc)(?:asi)?(?:nya)?\b/i.test(text)) return true;
  if (/\b(?:kirim(?:kan)?|minta|kasih(?:in|kan)?|kasi)\s+(?:share\s*)?(?:lokasi|maps?|google\s*maps|pin|titik)(?:nya)?\b/i.test(text)) return true;
  if (/\btitik\s+lokasi(?:nya)?\b/i.test(text)) return true;
  if (/\b(?:share|kirim(?:kan)?)\s+(?:pin|titik)(?:\s+lokasi(?:nya)?)?\b/i.test(text)) return true;
  if (/\bgoogle\s*maps(?:nya)?\b/i.test(text)) return true;
  if (/\b(?:minta|share|kirim(?:kan)?|kasih(?:in|kan)?)\s+maps?(?:nya)?\b/i.test(text)) return true;
  return false;
}

/** Filler ekor: "kak", "min", "yaa", "dong", dst. — boleh berulang. */
const FILLER = "(?:\\s+(?:kak|kakak|ka|min|admin|pak|bu|y+a+h?|dong|banget|banyak|deh|nih|loh|lho))*";

/** Interjeksi awal yang bukan isi pesan ("Yahh, oke kak makasih ya"). */
const LEAD_INTERJECTION_RE =
  /^(?:(?:y+a+h*|wah|waduh|oalah|aduh|hmm+|oh+|nah|deh|dong|ya\s?udah?|yaudah|yasudah|baik(?:lah)?|ok|oke?y?|okay|kak|kakak|ka|min|admin|pak|bu)[\s,!.…~-]+)+/i;

const GREET_RE = new RegExp(
  `^(halo|hai|hi|hello|assalamu?alaikum|salam|permisi|selamat (pagi|siang|sore|malam))${FILLER}[\\s!.\\-,]*$`,
  "i",
);

const THANKS_RE = new RegExp(
  `^(makasih|terima\\s*kasih|t(e)?rima?\\s*kasih|trims?|thanks|thank\\s*you|thx|tq|ty|oke\\s*(makasih|thanks)?|sip|siap)${FILLER}[^a-z0-9]*$`,
  "i",
);

// O5 — batas panjang untuk branch template satu-baris (wifi/parkir/kontak):
// pesan panjang hampir pasti multi-intent ("wifi ada? terus saya juga mau
// tanya soal ...") — branch pertama yang cocok akan MENELAN sisa pesan.
// Biarkan AI menjawab utuh.
const ONE_LINER_MAX_LEN = 80;

// ─── Fakta bisnis tetap ──────────────────────────────────────────────────────
//
// Nilai-nilai di bawah HARUS sama dengan yang tertulis di prompt Front Office
// (`src/ai/agents/front-office.agent.ts`). Kalau salah satunya diubah tanpa
// yang lain, tamu bisa mendapat dua angka berbeda tergantung pesannya kebetulan
// kena fast-path atau tidak. `scripts/test-property-faq.ts` menjaga keduanya
// tetap sinkron dan akan gagal kalau angkanya berbeda.

/** Tarif early check-in / late check-out, per jam berjalan. */
export const EARLY_LATE_HOURLY_FEE_IDR = 25_000;

/** Area properti, dipakai saat menjawab pertanyaan jarak. */
export const PROPERTY_AREA = "Sampangan, Semarang";

/** Alamat resmi Pomah — sumber tunggal untuk jawaban lokasi bot (bukan dari DB). */
export const POMAH_ADDRESS = "Jl. Dewi Sartika IV No. 71, Sampangan, Semarang 50221";

/**
 * Lokasi yang SALAH dikira tamu (mis. "Pomah Guest House Lumbungsari Raya").
 * Pomah TIDAK berada di Lumbung/Lumbungsari — bot wajib meluruskan.
 */
export const WRONG_LOCATION_RE = /\blumbung\s*sari\b|\blumbungsari\b|\blumbung\b/i;

export const WRONG_LOCATION_CORRECTION =
  `Sebagai info Kak, Pomah Guesthouse berlokasi di ${POMAH_ADDRESS} ya, bukan di Lumbungsari 🙏`;

/** Tambahkan koreksi lokasi kalau tamu menyebut lokasi salah dan balasan belum meluruskannya. */
export function ensureLocationCorrection(reply: string, inbound: string): string {
  let out = reply.replace(/[^.\n]*\blumbung\s*sari\b[^.\n]*|[^.\n]*\blumbung(?:sari)?\b[^.\n]*/gi, (m) =>
    /\bbukan\b/i.test(m) ? m : "").replace(/\n{3,}/g, "\n\n").trim();
  if (WRONG_LOCATION_RE.test(inbound) && !/dewi\s+sartika/i.test(out)) {
    out = `${WRONG_LOCATION_CORRECTION}\n\n${out}`.trim();
  }
  return out;
}

/**
 * Landmark yang jarak tempuhnya sudah diketahui pasti. Landmark DI LUAR daftar
 * ini sengaja tidak dijawab fast-path — mengarang angka jarak jauh lebih mahal
 * daripada satu panggilan AI.
 */
export const KNOWN_LANDMARKS: ReadonlyArray<{ re: RegExp; label: string; distance: string }> = [
  { re: /\bakpelni\b|\bpawiyatan\s+luhur\b/i, label: "AKPELNI", distance: "sekitar 5 menit berkendara — dekat sekali" },
  { re: /\bunnes\b|\bsekaran\b|\buniversitas\s+negeri\s+semarang\b/i, label: "UNNES Sekaran", distance: "sekitar 4,5 km, kurang lebih 10–15 menit berkendara" },
  { re: /\bsimpang\s*lima\b|\bpusat\s+kota\b/i, label: "Simpang Lima / pusat kota", distance: "sekitar 15–20 menit berkendara" },
  { re: /\bunika\b|\bsoegijapranata\b|\bsoegija\b/i, label: "UNIKA Soegijapranata", distance: "sekitar 2,8 km, kurang lebih 8–10 menit berkendara" },
  { re: /\buntag\b|\btujuh\s+belas\s+agustus\b|\bfakultas\s+hukum\b/i, label: "Fakultas Hukum UNTAG", distance: "sekitar 1,9 km, kurang lebih 5 menit berkendara" },
  { re: /\bahmad\s*yani\b|\bbandara\b/i, label: "Bandara Ahmad Yani", distance: "sekitar 9 km, kurang lebih 25–35 menit berkendara" },
  { re: /\bponcol\b/i, label: "Stasiun Poncol", distance: "sekitar 7 km, kurang lebih 15–20 menit berkendara" },
  { re: /\btawang\b/i, label: "Stasiun Tawang", distance: "sekitar 9 km, kurang lebih 20–25 menit berkendara" },
  { re: /\blawang\s*sewu\b/i, label: "Lawang Sewu", distance: "sekitar 6 km, kurang lebih 12–17 menit berkendara" },
  { re: /\bundip\b|\btembalang\b|\buniversitas\s+diponegoro\b/i, label: "UNDIP Tembalang", distance: "sekitar 9,5 km, kurang lebih 25–30 menit berkendara" },
];

const idr = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;

/**
 * Pesan yang juga menanyakan ketersediaan/harga adalah pesan gabungan. Cabang
 * FAQ satu-topik hanya akan menjawab separuhnya lalu menelan sisanya — lebih
 * baik biarkan AI menjawab utuh. (Cabang OTA dikecualikan: "di Agoda lebih
 * murah?" memang pertanyaan harga, dan jawabannya sudah baku.)
 */
const AVAILABILITY_OR_PRICE_RE =
  /\b(tersedia|available|kosong|masih\s+ada|cek\s+(?:kamar|ketersediaan)|harga|tarif|rate|bookingkan|book\s*kan)\b/i;

const OTA_RE = /\b(traveloka|agoda|booking\.?com|tiket\.?com|trip\.?com|airbnb|ota)\b/i;
const EXTRA_BED_RE = /\b(extra\s*bed|ekstra\s*bed|kasur\s+tambahan|bed\s+tambahan)\b/i;
const BREAKFAST_RE = /\b(sarapan|breakfast|makan\s+pagi)(?:nya)?\b/i;
/** Air hangat belum tersedia. "shower" sendiri tidak cukup — jangan disamakan. */
const HOT_WATER_RE =
  /\b(?:air(?:nya)?\s*(?:panas|hangat)(?:nya)?|hot\s*water|water\s*heater|pemanas\s*air)\b/i;
const DISTANCE_INTENT_RE = /\b(dekat|deket|jauh|jarak|berapa\s*(?:menit|km|kilo|jauh)|akses|menuju)\b/i;
const BOOKING_METHOD_RE =
  /\b(cara\s+(?:booking|pesan|order|reservasi)|gimana\s+(?:cara\s+)?(?:booking|pesan)|bagaimana\s+cara\s+(?:booking|pesan)|booking\s+(?:online|lewat\s+wa|via\s+wa|dari\s+sini|di\s*sini)|pesan\s+online|harus\s+(?:datang|ke\s+(?:tempat|lokasi))|datang\s+ke\s+tempat)\b/i;
const DAY_USE_RE =
  /\b(day\s*use|dayuse|transit|sewa\s+per\s*jam|per\s*jam(?:an)?|hitungan\s+jam|istirahat\s+(?:sebentar|siang)|sampai\s+siang\s+(?:saja|aja)|beberapa\s+jam\s+(?:saja|aja))\b/i;
const NEGOTIATION_RE =
  /\b(nego(?:siasi)?|harga\s+pas|bisa\s+(?:kurang|diskon)|boleh\s+(?:kurang|nego)|minta\s+(?:kurang|diskon)|potong\s+harga|harga\s+(?:belum|tidak|nggak|gak|ga)\s+cocok|kalau\s+di\s+harga\s+(?:rp\s*)?\d|(?:rp\s*)?\d[\d.,]*\s*(?:ribu|rb|k|ribu)?\s+(?:boleh|bisa))\b/i;
const NEGOTIATION_CLOSING_RE =
  /\b(kalau\s+(?:tidak|nggak|gak|ga)\s+(?:juga\s+)?(?:tidak|nggak|gak|ga)\s+apa[ -]?apa|kalau\s+(?:tidak|nggak|gak|ga)\s+bisa\s+(?:tidak|nggak|gak|ga)\s+apa[ -]?apa|(?:tidak|nggak|gak|ga)\s+jadi|belum\s+jadi|saya\s+cari\s+(?:yang\s+)?lain|terima\s*kasih|makasih|thanks)\b/i;

/** Pertanyaan tentang MASUK LEBIH AWAL / KELUAR LEBIH SORE, bukan jam standar. */
const EARLY_CHECKIN_RE =
  /\b(early\s*check\s*[- ]?in|check\s*[- ]?in\s+(?:lebih\s+)?(?:awal|pagi|cepat)|masuk\s+(?:kamar\s+)?lebih\s+(?:awal|pagi)|datang\s+lebih\s+(?:awal|pagi))\b/i;
const LATE_CHECKOUT_RE =
  /\b(late\s*check\s*[- ]?out|check\s*[- ]?out\s+(?:lebih\s+)?(?:siang|sore|lambat|telat)|keluar\s+lebih\s+(?:siang|sore)|perpanjang\s+(?:jam|waktu))\b/i;

/**
 * Ambil jam dari pesan tamu. `direction` dipakai untuk membaca angka yang
 * ambigu: "check-out jam 5" hampir pasti 17.00, "check-in jam 9" hampir pasti
 * 09.00. Tanpa konteks itu tebakannya tidak aman, jadi arahnya wajib diberikan.
 */
export function parseRequestedHour(text: string, direction: "in" | "out"): number | null {
  const m = /\b(?:jam|pukul)\s*(\d{1,2})(?:[.:](\d{2}))?\s*(pagi|siang|sore|malam)?/i.exec(text);
  if (!m) return null;
  let hour = Number(m[1]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  const suffix = (m[3] ?? "").toLowerCase();

  if (suffix === "pagi") {
    if (hour === 12) hour = 0;
  } else if (suffix === "siang" || suffix === "sore" || suffix === "malam") {
    if (hour < 12) hour += 12;
  } else if (hour <= 12) {
    // Tanpa keterangan waktu: pakai arah pertanyaan untuk membaca angkanya.
    if (direction === "out" && hour < 12) hour += 12;
  }
  return hour >= 0 && hour <= 23 ? hour : null;
}

/**
 * Tamu sudah tiba tetapi tidak ada staf yang berjaga (permintaan Faizal,
 * 28 Okt 2026): arahkan tamu menekan bel di pintu masuk.
 */
const ARRIVED_RE =
  /\b(sudah|udah|udh|sdh|baru|barusan)\s+(?:saya\s+|kami\s+|aku\s+)?(sampai|sampe|nyampe|nyampai|tiba|datang|dateng|di depan|di lokasi|di pomah|di penginapan)\b|\b(saya|kami|aku)\s+(?:sudah\s+|udah\s+)?(di depan|di lokasi|di depan pintu|di depan gerbang)\b/i;
const NOBODY_RE =
  /\b(tidak ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|g ada|gaada|gada|kok sepi|sepi|kosong|tutup|dikunci|terkunci|belum dibuka|gak dibuka|ga dibuka|tidak dibuka|gak bisa masuk|ga bisa masuk|tidak bisa masuk|gabisa masuk)\b/i;
const STAFF_RE =
  /\b(orang|orangnya|yang jaga|jaga|penjaga|staf|staff|petugas|resepsionis|receptionist|admin|front ?desk|front office|siapa.?siapa|pintu|pintunya|gerbang|gerbangnya|masuk)\b/i;

export const ARRIVAL_BELL_REPLY =
  "Mohon maaf Kak, silakan tekan bel yang ada di pintu masuk ya 🙏 Staf kami akan segera membukakan dan membantu check-in Kakak.";

export function isArrivedNobodyOnDuty(raw: string): boolean {
  const t = raw.toLowerCase().replace(/\s+/g, " ").trim();
  const nobody = NOBODY_RE.test(t) && STAFF_RE.test(t);
  if (nobody && ARRIVED_RE.test(t)) return true;
  // "kok gak ada yang jaga?", "resepsionisnya kosong", "pintunya dikunci"
  return /\b(tidak ada|gak ada|ga ada|nggak ada|gaada|gada|g ada)\b.{0,20}\b(yang jaga|penjaga|orang|staf|staff|petugas|resepsionis|receptionist)\b/i.test(t) ||
    /\b(resepsionis|receptionist|front ?desk|lobby|lobi|pintu|pintunya|gerbang|gerbangnya)\b.{0,15}\b(kosong|sepi|dikunci|terkunci|tutup|belum dibuka)\b/i.test(t);
}

// ─── Builder ─────────────────────────────────────────────────────────────────

export function buildPropertyFaqReply(input: PropertyFaqInput): PropertyFaqReply | null {
  const raw = input.message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!raw) return null;
  if (isGuestCompletedPaymentStatement(raw)) return null;
  const checkoutKeyTopic = isCheckoutKeyTopic(raw);
  const keyReturnQuestion = isKeyReturnQuestion(raw);

  // Aturan satu kamar (suami-istri / keluarga / teman sesama jenis) dijawab
  // sebelum FAQ_BLOCK dan sebelum batas 260 karakter. Pesan seperti
  // "satu kamar sama pacar" memuat kata "kamar", dan "teman cewek semua 3 orang"
  // memuat "orang" — keduanya ada di blocklist mode early.
  const sharing = buildRoomSharingReply(input.message);
  if (sharing) return sharing;

  if (raw.length > 260) return null;

  // WiFi password, dapur/alat masak, handuk, hairdryer, titik check-in dijawab
  // dari knowledge base fasilitas (room-facility-kb), bukan template di sini.
  // Pertanyaan kunci saat check-out bukan pertanyaan titik check-in.
  if (detectFacilityTopic(raw) && !checkoutKeyTopic) return null;

  // Tamu sudah tiba & tidak ada yang jaga → arahkan ke bel di pintu masuk.
  // Sebelum COMPLAINT_SIGNAL ("gak bisa masuk") dan FAQ_BLOCK ("tamu", "check in").
  if (isArrivedNobodyOnDuty(raw)) {
    return { reply: ARRIVAL_BELL_REPLY, intent: "arrival_ring_bell" };
  }

  // Pertanyaan DP / bayar di tempat harus dijawab sebelum sinyal komplain
  // ("tidak bisa") dan sebelum FAQ_BLOCK yang memuat kata dp/bayar/malam.
  if (
    isGuestPaymentQuestion(raw) &&
    !hasStayDateSignal(raw) &&
    findMentionedRooms(raw, input.rooms ?? []).length === 0
  ) {
    return {
      reply: buildPaymentPolicyAnswer({
        nights: parseStayNightsFromMessage(raw),
        property: input.property,
      }),
      intent: "faq_payment_policy",
    };
  }

  if (COMPLAINT_SIGNAL_RE.test(raw)) return null;

  // Kunci yang ditinggal saat check-out tidak perlu diserahkan ke resepsionis.
  // Kandidat yang ternyata check-in/multi-intent dikembalikan ke AI utuh.
  if (KEY_RETURN_RE.test(raw)) {
    if (!keyReturnQuestion) return null;
    return { reply: KEY_RETURN_REPLY, intent: "faq_key_return" };
  }

  // Guard khusus: keluarga/teman yang datang menjemput atau menunggu sebentar
  // sebelum check-out adalah PENGUNJUNG, bukan penambahan tamu menginap.
  // Jangan rekomendasikan upgrade kamar hanya karena ada angka jumlah orang.
  if (VISITOR_PICKUP_TOPIC_RE.test(raw)) {
    return {
      reply:
        "Tidak apa-apa, Kak. Keluarga yang hanya menjemput atau menunggu sebentar sebelum check-out tidak dihitung sebagai tamu tambahan.\n\n" +
        "Silakan saja, asalkan tetap menjaga kenyamanan dan tidak ikut menginap ya 🙏",
      intent: "visitor_pickup_policy",
    };
  }

  // Guard khusus: tamu mau datang ke lokasi/survey. Ini harus ditangani sebelum
  // thanks/penutup karena pesan sering berisi "terima kasih" di ujung kalimat.
  if (VISIT_SURVEY_TOPIC_RE.test(raw)) {
    return {
      reply: "Boleh sekali, Kak. Rencana datang jam berapa? Biar kami siapkan untuk menyambut 😊",
      intent: "visit_survey_plan",
    };
  }

  // Tamu sudah menawar sekaligus memberi sinyal tidak melanjutkan. Jangan
  // mengulang daftar kamar, menanyakan jumlah tamu, atau membuka booking lagi.
  if (NEGOTIATION_RE.test(raw) && NEGOTIATION_CLOSING_RE.test(raw)) {
    return {
      reply:
        "Baik Kak, tarif yang tampil sudah harga terbaik kami saat ini. Tidak apa-apa kalau belum cocok. Terima kasih sudah mempertimbangkan Pomah Guesthouse, semoga lain waktu kami bisa menyambut Kakak 🙏",
      intent: "negotiation_closed",
    };
  }

  // Air hangat/air panas belum ada di kamar mana pun (fakta pemilik 3 Okt 2026).
  // Diletakkan sebelum FAQ kamar mandi dan sebelum early-block (kata "kamar")
  // supaya model tidak mengarang "shower dengan air hangat".
  if (
    HOT_WATER_RE.test(raw) &&
    (raw.match(/\?/g) ?? []).length < 2 &&
    !hasStayDateSignal(raw) &&
    !AVAILABILITY_OR_PRICE_RE.test(raw) &&
    !/\b(booking|pesan|reservasi)\b/i.test(raw)
  ) {
    return {
      reply:
        "Mohon maaf Kak, saat ini belum ada air hangat di kamar mana pun, shower memakai air biasa. Ada yang lain yang bisa kami bantu, misalnya cek kamar kosong atau info fasilitas lainnya?",
      intent: "faq_hot_water",
    };
  }

  // Guard khusus: FAQ_BLOCK_RE memuat kata "kamar", jadi pertanyaan kamar mandi
  // harus ditangani sebelum early block. Ini mencegah LLM/SOP lama menjawab
  // keliru seperti kamar mandi terpisah untuk Single.
  if (BATHROOM_TOPIC_RE.test(raw)) {
    const mentionedRooms = findMentionedRooms(raw, input.rooms ?? []);
    const hasSingle = /\bsingle\b/i.test(raw) || mentionedRooms.some((r) => /single/i.test(String(r.name ?? "")));
    return {
      reply: hasSingle
        ? "Betul Kak, kamar Single juga sudah memiliki kamar mandi di dalam kamar. Semua tipe kamar Pomah Guesthouse menggunakan kamar mandi dalam."
        : "Betul Kak, semua kamar di Pomah Guesthouse sudah dilengkapi kamar mandi dalam (termasuk kamar Single).",
      intent: "faq_private_bathroom",
    };
  }

  // Jam datang / early check-in operasional (cekin pukul 04.00, check-in pagi
  // ini, datang jam …). Sebelum blocklist "check-in"/"kamar" dan sebelum
  // cabang tarif per jam, supaya permintaan hari ini tidak dijanjikan bisa
  // atau dikenai biaya yang tidak diminta.
  const arrivalPlan = planGuestArrivalTurn({
    message: input.message,
    property: input.property,
    now: input.now,
    pending: input.pendingStaffCheck ?? null,
    offeredRoom: input.offeredRoom ?? input.pendingStaffCheck?.room ?? null,
    availabilityAttempted: input.availabilityAttempted === true,
  });
  if (arrivalPlan.applies && arrivalPlan.reply && arrivalPlan.intent) {
    return {
      reply: arrivalPlan.reply,
      intent: arrivalPlan.intent,
      staffAlert: arrivalPlan.alert,
    };
  }

  const standardCheckoutTimeQuestion =
    /\b(?:jam|waktu|pukul)\b/i.test(raw) &&
    /\b(?:(?:check|ceck|cek)\s*[- ]?\s*out|checkout)\b/i.test(raw) &&
    !hasStayDateSignal(raw);
  if (input.mode === "early" && FAQ_BLOCK_RE.test(raw) && !standardCheckoutTimeQuestion) return null;
  // ≥2 pertanyaan dalam satu pesan ("Lokasi dimana? Ke UNNES jauh?") — branch
  // template hanya menjawab satu topik dan menelan sisanya. Serahkan ke AI.
  if ((raw.match(/\?/g) ?? []).length >= 2) return null;

  const p = input.property ?? {};
  const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  const propertyName = str(p.name) || str(p.title) || "Pomah Guesthouse";
  const address = str(p.address) || str(p.location);
  const phone = str(p.whatsapp_number) || str(p.phone) || str(p.whatsapp);
  const email = str(p.email);
  const instagram = str(p.instagram_url);
  const mapUrl = str(p.google_maps_url) || str(p.maps_url);
  const placeId = str(p.google_place_id);
  const checkInTime = (str(p.check_in_time) || str(p.checkin_time) || "14:00").slice(0, 5);
  const checkOutTime = (str(p.check_out_time) || str(p.checkout_time) || "12:00").slice(0, 5);
  const opener = input.greetingUsed ? "" : "Halo Kak 👋 ";
  const verifiedFirstName = (() => {
    // CATATAN: backslash di sini HARUS tunggal. Versi sebelumnya menulis
    // `/^\\d+$/`, `/\\s+/`, dan `/[^\\p{L}'-]/gu` — di dalam literal regex,
    // `\\d` berarti "backslash lalu huruf d", bukan digit. Akibatnya nomor HP
    // lolos filter, nama tidak pernah terpecah per kata, dan filter karakter
    // membuang SELURUH huruf sehingga `verifiedFirstName` selalu kosong —
    // sapaan personal untuk tamu lama tidak pernah muncul.
    const value = String(input.guestName ?? "").trim();
    if (!value || /^\d+$/.test(value)) return "";
    const first = value.split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, "") ?? "";
    return first.length >= 2 ? first : "";
  })();
  const rooms = input.rooms ?? [];

  const core = raw.replace(LEAD_INTERJECTION_RE, "");

  // — Greeting murni —
  if (GREET_RE.test(core) || GREET_RE.test(raw)) {
    return {
      reply:
        `Halo Kak${verifiedFirstName ? ` ${verifiedFirstName}` : ""}, terima kasih sudah menghubungi ${propertyName} 🙏\n` +
        `Saya asisten otomatis Pomah Guesthouse, siap membantu. Kakak ingin cek kamar kosong, harga, atau info fasilitas?`,
      intent: "greeting",
    };
  }

  // — Terima kasih / penutup —
  if (THANKS_RE.test(core) || THANKS_RE.test(raw)) {
    return {
      reply: `Sama-sama, Kak 🙏 Kalau ada yang ingin ditanyakan lagi, kabari kami kapan saja ya.`,
      intent: "thanks",
    };
  }

  // — Tempat terdekat (minimarket, ATM, apotek, masjid, …) — data OSM tetap
  // di nearby-places.ts. Kategori di luar daftar dilewatkan ke AI.
  const nearby = findNearbyCategory(raw);
  if (nearby && !AVAILABILITY_OR_PRICE_RE.test(raw)) {
    return { reply: `${opener}${formatNearbyReply(nearby)}`, intent: "faq_nearby_place" };
  }

  // "laundry terdekat dimana?" — tempat di luar daftar, bukan tanya alamat Pomah.
  // Biarkan AI menjawab "kami cek terlebih dahulu" alih-alih mengirim alamat.
  if (/\b(terdekat|dekat sini|deket sini|di sekitar|sekitar sini)\b/i.test(raw) &&
    !/\b(alamat|lokasi|lokasinya|maps?|google maps|pomah)\b/i.test(raw)) {
    return null;
  }

  // — Alamat / lokasi —
  if (
    (isLocationShareRequest(raw) ||
      /\b(alamat|lokasi|dimana|di mana|dmn|maps?|map|lokasinya|rute|arah|arahan|posisi|google maps)\b/i.test(raw)) &&
    !/\b(kode|booking(?:nya)?|reservasi(?:nya)?|pesanan(?:nya)?|invoice(?:nya)?|rekening|norek|no\.?\s*rek|pembayaran|bayar(?:nya)?|transfer(?:nya)?|tf|dp|lunas|pelunasan|tagihan(?:nya)?|nota|bukti|kwitansi|kuitansi|voucher|qris)\b/i.test(raw)) {
    const mapsLink =
      mapUrl ||
      (placeId
        ? `https://www.google.com/maps/place/?q=place_id:${placeId}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`Pomah Guesthouse ${POMAH_ADDRESS}`)}`);
    const wrong = WRONG_LOCATION_RE.test(raw) ? " (bukan di Lumbungsari ya Kak)" : "";
    const lines = [`${opener}Alamat kami${wrong}:\n📍 ${POMAH_ADDRESS}`, `Maps: ${mapsLink}`];
    if (phone) lines.push(`Kalau Kakak kesulitan mencari lokasi, bisa hubungi kami di ${phone}.`);
    return { reply: lines.join("\n\n"), intent: "location_question" };
  }

  // — Kontak — (satu-baris → batas panjang O5)
  if (
    raw.length <= ONE_LINER_MAX_LEN &&
    /\b(kontak|nomor|no\.?\s*wa|whatsapp|telepon|telp|hp|email|ig|instagram)\b/i.test(raw)
  ) {
    const bits: string[] = [];
    if (phone) bits.push(`📱 WA/Telp: ${phone}`);
    if (email) bits.push(`✉️ Email: ${email}`);
    if (instagram) bits.push(`📸 Instagram: ${instagram}`);
    if (bits.length === 0) return null;
    return { reply: `${opener}Berikut kontak kami:\n${bits.join("\n")}`, intent: "contact_request" };
  }

  // — Early check-in / late check-out — tarifnya kebijakan tetap, jadi jawab
  //   langsung lengkap dengan hitungannya. Prompt Front Office menyuruh hal
  //   yang sama; menjawabnya di sini menghemat satu giliran AI penuh DAN
  //   menghilangkan peluang model mengarang angka.
  if (!hasStayDateSignal(raw)) {
    const wantsEarly = EARLY_CHECKIN_RE.test(raw);
    const wantsLate = LATE_CHECKOUT_RE.test(raw);
    if (wantsEarly !== wantsLate) {
      const direction = wantsEarly ? "in" : "out";
      const standard = Number((wantsEarly ? checkInTime : checkOutTime).slice(0, 2));
      const hour = parseRequestedHour(raw, direction);
      const hours =
        hour === null || !Number.isFinite(standard)
          ? null
          : wantsEarly
            ? standard - hour
            : hour - standard;

      const head = wantsEarly
        ? `${opener}Untuk early check-in (masuk sebelum pukul ${checkInTime})`
        : `${opener}Untuk late check-out (keluar setelah pukul ${checkOutTime})`;
      const rate = `dikenakan biaya tambahan ${idr(EARLY_LATE_HOURLY_FEE_IDR)} per jam berjalan`;
      const calc =
        hours !== null && hours > 0
          ? `.\nKalau dari pukul ${String(hour).padStart(2, "0")}.00, jadinya ${idr(EARLY_LATE_HOURLY_FEE_IDR)} × ${hours} jam = ${idr(EARLY_LATE_HOURLY_FEE_IDR * hours)}`
          : "";
      return {
        reply:
          `${head} ${rate}${calc}, Kak.\n` +
          `Ketersediaannya menyesuaikan kondisi kamar hari itu ya 🙏`,
        intent: "early_late_checkin_policy",
      };
    }
  }

  // — Jam check-in / check-out — (guard sinyal tanggal: "tgl 8 udh checkout"
  //   adalah jawaban tanggal, bukan pertanyaan kebijakan)
  if (
    /\b(check\s*[- ]?in|checkin|jam\s*masuk|waktu\s*masuk|check\s*[- ]?out|checkout|jam\s*keluar|waktu\s*keluar)\b/i.test(raw) &&
    !hasStayDateSignal(raw)
  ) {
    return {
      reply:
        `${opener}Check-in mulai pukul *${checkInTime}* dan check-out paling lambat *${checkOutTime}*, Kak.\n` +
        `Early check-in / late check-out bisa, dikenakan ${idr(EARLY_LATE_HOURLY_FEE_IDR)} per jam berjalan ` +
        `dan menyesuaikan ketersediaan kamar 🙏`,
      intent: "policy_question",
    };
  }

  // — Sarapan — kebijakan tetap, jawab jujur dan langsung.
  if (BREAKFAST_RE.test(raw) && !AVAILABILITY_OR_PRICE_RE.test(raw)) {
    return {
      reply:
        `${opener}Mohon maaf Kak, saat ini kami belum menyediakan sarapan. ` +
        `Tapi di sekitar Pomah ada banyak pilihan kuliner, jadi mudah cari makan pagi 🙏`,
      intent: "faq_breakfast",
    };
  }

  // — Jarak ke landmark yang jaraknya sudah pasti —
  // Landmark di luar daftar sengaja dilewatkan ke AI: mengarang angka jarak
  // jauh lebih mahal daripada satu panggilan LLM.
  const landmark = KNOWN_LANDMARKS.find((l) => l.re.test(raw));
  if (landmark && DISTANCE_INTENT_RE.test(raw) && !AVAILABILITY_OR_PRICE_RE.test(raw)) {
    const lines = [`${opener}Dari ${landmark.label}, ${propertyName} ${landmark.distance}, Kak.`];
    if (address) lines.push(`Alamat kami: 📍 ${address}`);
    return { reply: lines.join("\n"), intent: "faq_distance" };
  }

  // — Pertanyaan OTA (rate parity & extra bed) —
  if (OTA_RE.test(raw)) {
    if (EXTRA_BED_RE.test(raw)) {
      return {
        reply:
          `${opener}Extra bed tetap tersedia apapun channel bookingnya, Kak — properti dan tarif extra bed ` +
          `sama saja (tarifnya mengikuti tipe kamar & tanggal menginap).\n` +
          `Kalau booking lewat OTA, konfirmasikan kebutuhan extra bed ke kami setelah reservasi selesai ya, nanti kami siapkan.`,
        intent: "faq_ota_extra_bed",
      };
    }
    return {
      reply:
        `${opener}Kami memang terdaftar di beberapa OTA, tapi harga booking langsung via WhatsApp ini biasanya ` +
        `sama atau lebih hemat karena tidak ada biaya layanan OTA, Kak.\n` +
        `Kami juga bisa lebih fleksibel soal jam check-in/out kalau memang tersedia. Mau saya bantu cek tanggalnya?`,
      intent: "faq_ota",
    };
  }

  // — Cara / metode booking — (bukan permintaan booking itu sendiri) —
  // "Bisa langsung datang?" adalah walk-in, bukan "harus datang ke tempat?".
  if (
    BOOKING_METHOD_RE.test(raw) &&
    !/\b(?:walk[\s-]?in|langsung\s+datang|datang\s+langsung)\b/i.test(raw) &&
    !hasStayDateSignal(raw) &&
    !AVAILABILITY_OR_PRICE_RE.test(raw) &&
    findMentionedRooms(raw, rooms).length === 0
  ) {
    return {
      reply: `${opener}${bookingMethodGuestText()}\n\nMau saya bantu cek tanggalnya sekarang, Kak?`,
      intent: "faq_booking_method",
    };
  }

  // — Istirahat singkat / day-use — tawarkan solusinya, bukan penolakan.
  if (DAY_USE_RE.test(raw) && !AVAILABILITY_OR_PRICE_RE.test(raw)) {
    return {
      reply:
        `${opener}Bisa Kak — Kakak check-in sekarang dan check-out standar besok pukul ${checkOutTime}, ` +
        `jadi tetap bisa istirahat sampai siang.\n` +
        `Untuk saat ini kami memang melayani menginap minimal 1 malam ya Kak, belum ada sewa per jam 🙏`,
      intent: "faq_day_use",
    };
  }

  // — WiFi — (satu-baris → batas panjang O5)
  if (raw.length <= ONE_LINER_MAX_LEN && /\b(wifi|wi-fi|internet)(?:nya)?\b/i.test(raw)) {
    return { reply: "Iya Kak, ada WiFi gratis untuk tamu.", intent: "faq_wifi" };
  }

  // — Parkir — (satu-baris → batas panjang O5)
  if (raw.length <= ONE_LINER_MAX_LEN && /\b(parkir(?:an)?|parking|mobil|motor)(?:nya)?\b/i.test(raw)) {
    return {
      reply:
        "Iya Kak, ada area parkir untuk tamu. Kalau membawa kendaraan besar atau rombongan, " +
        "kabari kami dulu ya supaya bisa dibantu arahkan.",
      intent: "faq_parking",
    };
  }

  // — Perbandingan tipe kamar — data room_types + tawaran brosur (31 Okt 2026).
  if (isRoomComparisonQuestion(raw)) {
    const reply = buildRoomComparisonReply(raw, rooms as never[]);
    if (reply) return { reply, intent: "faq_room_compare" };
  }

  // — Fasilitas: per tipe kamar / perbandingan —
  // Pertanyaan umum ("fasilitasnya apa saja", "ada apa aja", "rincian fasilitas")
  // mengirim brosur + teks ini. Ya/tidak satu item (parkir/dapur/kulkas/sarapan)
  // tidak masuk sini.
  const facilityKeyword = isGeneralFacilityQuestion(raw);
  const diffKeyword = /\b(perbedaan|bedanya|beda)\b/i.test(raw);
  const priceOnlyQuestion = /\b(harga|tarif|price|rate)\b/i.test(raw) && !facilityKeyword;
  if (facilityKeyword || (diffKeyword && !priceOnlyQuestion)) {
    const mentionedRooms = findMentionedRooms(raw, rooms);
    if (facilityKeyword || mentionedRooms.length >= 2) {
      const reply = buildFacilityReply(raw, rooms);
      if (reply) return { reply, intent: "faq_facility", sendBrochure: facilityKeyword };
      if (facilityKeyword) {
        return {
          reply: "Fasilitas tergantung tipe kamar yang dipilih Kak. Sebutkan tipe kamarnya ya, nanti saya rincikan.",
          intent: "faq_facility",
          sendBrochure: true,
        };
      }
    }
  }

  return null;
}
