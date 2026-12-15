import { mentionsExplicitDateSignal } from "@/lib/id-date";
import { detectFacilityTopic } from "@/services/room-facility-kb";

/** MUA / keluarga menjemput — bukan permintaan barang. Disalin ringkas supaya
 *  modul ini tidak mengimpor property-faq (itu mengimpor arrival → parsers → sini). */
const VISITOR_NOT_ITEM_RE =
  /\b(?:mua|perias|tukang\s+rias)\b.{0,80}\b(?:datang|dtg|masuk|ke\s+kamar)\b|\b(?:datang|dtg|masuk|ke\s+kamar)\b.{0,80}\b(?:mua|perias|tukang\s+rias)\b|\b(?:keluarga|teman|saudara|rombongan|orang tua|ortu).{0,80}\b(?:jemput|menjemput|menunggu|nunggu)\b|\bsebelum\s+check\s*[- ]?out\b|\bsebelum\s+checkout\b|\bmenunggu\s+di\s+kamar\b/i;

/** Barang kamar bukan stok kamar, termasuk pertanyaan fasilitas tanpa nama barang ulang. */
const ROOM_ITEM_RE = /\b(?:meja|kursi|cermin|bantal|selimut|guling|handuk|sajadah|setrika|hair\s*dryer|hairdryer|make[\s-]*up|makeup|rias|galon|gelas|colokan|stop\s*kontak|kipas)(?:nya)?\b/i;
const EXPLICIT_ROOM_STOCK_RE = /\b(?:ada|sisa|cek)\s+(?:kamar|room)\b|\b(?:kamar|room)(?:\s+(?:grand|deluxe|family|suite|single|\d+)){0,4}\s+(?:masih\s+ada|kosong|penuh|full|ready|tersedia|available|avail)\b|\b(?:harga|tarif|rate)\s+(?:kamar|room)\b/i;

export function isRoomServiceMessage(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  // MUA / keluarga menjemput tetap FAQ pengunjung, bukan permintaan barang.
  if (!text || VISITOR_NOT_ITEM_RE.test(text)) return false;
  if (EXPLICIT_ROOM_STOCK_RE.test(text)) return false;
  return ROOM_ITEM_RE.test(text) || /\bdi\s+kamar\s+(?:sudah|udah|udh)\s+ada\b/i.test(text);
}

export function hasExplicitAvailabilityInquiry(message: string): boolean {
  if (isRoomServiceMessage(message)) return false;
  if (
    /\bpilihan(?:nya)?\s+(?:kamar|apa|yg|yang|mana)\b/i.test(message) &&
    !/\b(bayar|pembayaran|transfer|rekening)\b/i.test(message)
  ) {
    return true;
  }
  return mentionsExplicitDateSignal(message) || /\b(?:ready|tersedia|available|availability|avail|kosong|penuh|full|masih\s+ada|sisa|harga|tarif|rate|pricelist|price\s*list|tanggal|tgl|malam\s+ini|hari\s+ini|besok|lusa|senin|selasa|rabu|kamis|jumat|sabtu|minggu)\b|\b(?:ada|cek)\s+kamar\b|\b\d{1,2}\s*[-/–]\s*\d{1,2}\b/i.test(message);
}

const AMENITY_NEEDLES: Array<{ re: RegExp; keys: string[] }> = [
  { re: /\bmeja\b/i, keys: ["meja"] },
  { re: /\bkursi\b/i, keys: ["kursi"] },
  { re: /\b(make[\s-]*up|makeup|rias)\b/i, keys: ["rias", "makeup", "make up", "make-up"] },
  { re: /\bcermin\b/i, keys: ["cermin"] },
  { re: /\b(setrika|seterika)\b/i, keys: ["setrika", "seterika"] },
  { re: /\b(hair\s*dryer|hairdryer|pengering\s+rambut)\b/i, keys: ["hairdryer", "hair dryer", "pengering"] },
  { re: /\bbantal\b/i, keys: ["bantal"] },
  { re: /\bselimut\b/i, keys: ["selimut"] },
  { re: /\bguling\b/i, keys: ["guling"] },
  { re: /\bhanduk\b/i, keys: ["handuk"] },
  { re: /\bsajadah\b/i, keys: ["sajadah"] },
  { re: /\bgalon\b/i, keys: ["galon"] },
  { re: /\bgelas\b/i, keys: ["gelas"] },
  { re: /\b(colokan|stop\s*kontak)\b/i, keys: ["colokan", "stop kontak", "stopkontak"] },
  { re: /\bkipas\b/i, keys: ["kipas"] },
];

/** Label amenities yang benar-benar tertulis di data kamar. Tidak mengarang. */
export function matchingAmenityLabels(
  message: string,
  rooms: Array<{ amenities?: unknown }> = [],
): string[] {
  const text = message.toLowerCase();
  const keys = AMENITY_NEEDLES.filter((n) => n.re.test(text)).flatMap((n) => n.keys);
  if (keys.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const room of rooms) {
    const items = Array.isArray(room.amenities) ? room.amenities : [];
    for (const item of items) {
      const label = String(item ?? "").trim();
      if (!label) continue;
      const hay = label.toLowerCase();
      if (!keys.some((k) => hay.includes(k))) continue;
      const id = hay.replace(/[^a-z0-9]+/g, "");
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(label);
    }
  }
  return out;
}

const CHECK_WITH_TEAM =
  "Baik Kak, untuk permintaan tersebut kami cek terlebih dahulu dengan tim ya. Kami belum dapat memastikan barang atau penataannya tersedia 🙏";

export function planActiveRoomServiceRequest(input: {
  message: string;
  hasActiveBooking: boolean;
  guestName?: string | null;
  bookingCodes: string[];
  rooms?: Array<{ amenities?: unknown }>;
}): { reply: string; instructions: string; staffMessage: string } | null {
  if (!input.hasActiveBooking || !isRoomServiceMessage(input.message)) return null;
  const labels = matchingAmenityLabels(input.message, input.rooms ?? []);
  const reply = labels.length
    ? `Di data fasilitas kamar tercatat: ${labels.join(", ")}. Penataannya kami cek terlebih dahulu dengan tim ya. Kami belum dapat memastikan barangnya sudah disiapkan 🙏`
    : CHECK_WITH_TEAM;
  return {
    reply,
    instructions: "PERMINTAAN BARANG/LAYANAN UNTUK BOOKING AKTIF: jawab bahwa kami cek terlebih dahulu dengan tim. Jangan menjanjikan barang tersedia atau sudah ditaruh. Jangan cek stok kamar, menyebut penuh/daftar tunggu, atau menawarkan booking baru. Kutip fasilitas hanya bila labelnya ada di data kamar.",
    staffMessage: `Permintaan barang/layanan kamar — ${input.guestName?.trim() || "Tamu"}${input.bookingCodes.length ? ` | Booking ${input.bookingCodes.join(", ")}` : ""}\n${input.message}\nMohon cek ketersediaan barang/penataan terlebih dahulu; belum dijanjikan kepada tamu.`,
  };
}

/** Tamu belum punya booking: kutip data bila ada, kalau tidak teruskan ke admin. */
export function planUnbookedAmenityReply(
  message: string,
  rooms: Array<{ amenities?: unknown }> = [],
): string | null {
  // WiFi, dapur, handuk, hairdryer, titik check-in tetap di knowledge base.
  if (detectFacilityTopic(message)) return null;
  if (!isRoomServiceMessage(message)) return null;
  const labels = matchingAmenityLabels(message, rooms);
  if (labels.length > 0) return `Iya Kak, yang tercatat di data fasilitas kamar: ${labels.join(", ")}.`;
  return "Untuk hal tersebut kami teruskan ke admin Pomah Guesthouse dulu ya, Kak 🙏 Admin akan membalas langsung di chat ini.";
}