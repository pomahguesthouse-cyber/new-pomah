import { mentionsExplicitDateSignal } from "@/lib/id-date";

/** Barang kamar bukan stok kamar, termasuk pertanyaan fasilitas tanpa nama barang ulang. */
const ROOM_ITEM_RE = /\b(?:meja|kursi|cermin|bantal|selimut|guling|handuk|sajadah|setrika|hair\s*dryer|hairdryer|galon|gelas|colokan|stop\s*kontak|kipas)(?:nya)?\b/i;
const EXPLICIT_ROOM_STOCK_RE = /\b(?:ada|sisa|cek)\s+(?:kamar|room)\b|\b(?:kamar|room)(?:\s+(?:grand|deluxe|family|suite|single|\d+)){0,4}\s+(?:masih\s+ada|kosong|penuh|full|ready|tersedia|available|avail)\b|\b(?:harga|tarif|rate)\s+(?:kamar|room)\b/i;

export function isRoomServiceMessage(message: string): boolean {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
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

export function planActiveRoomServiceRequest(input: {
  message: string;
  hasActiveBooking: boolean;
  guestName?: string | null;
  bookingCodes: string[];
}): { reply: string; instructions: string; staffMessage: string } | null {
  if (!input.hasActiveBooking || !isRoomServiceMessage(input.message)) return null;
  return {
    reply: "Baik Kak, untuk permintaan tersebut kami cek terlebih dahulu dengan tim ya. Kami belum dapat memastikan barang atau penataannya tersedia 🙏",
    instructions: "PERMINTAAN BARANG/LAYANAN UNTUK BOOKING AKTIF: jawab bahwa kami cek terlebih dahulu dengan tim. Jangan menjanjikan barang tersedia atau sudah ditaruh. Jangan cek stok kamar, menyebut penuh/daftar tunggu, atau menawarkan booking baru.",
    staffMessage: `Permintaan barang/layanan kamar — ${input.guestName?.trim() || "Tamu"}${input.bookingCodes.length ? ` | Booking ${input.bookingCodes.join(", ")}` : ""}\n${input.message}\nMohon cek ketersediaan barang/penataan terlebih dahulu; belum dijanjikan kepada tamu.`,
  };
}