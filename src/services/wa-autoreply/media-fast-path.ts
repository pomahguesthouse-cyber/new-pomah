import { isPricelistAsk } from "./pricelist-ask";
/**
 * Rencana balasan foto/brosur tanpa giliran LLM.
 *
 * Sejak 28 Sep 2026 (permintaan owner): permintaan foto kamar dijawab dengan
 * brosur PDF sebagai dokumen WhatsApp (berisi foto semua tipe kamar). Foto per
 * kamar hanya dipakai sebagai cadangan bila brosur tidak tersedia.
 *
 * Hanya pesan yang murni minta media (bukan harga, ketersediaan, atau booking
 * dalam burst yang sama). Permintaan campuran tetap ke Front Office supaya
 * jawaban harga tidak tertelan — insiden 9 Agu 2026.
 */

import {
  isGeneralFacilityQuestion,
  isGuestMediaExcluded,
  mentionsGuestPhotoWord,
  normalizeGuestMediaText,
} from "@/lib/guest-media-request";
import {
  guestsFromStoredSlots,
  isMediaRequest,
  isViewRoomRequest,
  parseAvailabilityDateRange,
  parseGuestCountFollowup,
  shouldAnswerMediaWithAi,
} from "@/services/wa-autoreply/message-parsers";

export interface GalleryRoom {
  name: string;
  hero_image_url?: string | null;
  images?: Array<string | null> | null;
}

export const MEDIA_FAST_PATH_PHOTO_REPLY =
  "Dengan senang hati, Kak 😊 Ini foto kamarnya. Rencana menginap tanggal berapa dan untuk berapa orang? Nanti kami cekkan kamarnya.";

export const MEDIA_FAST_PATH_ALREADY_SENT_REPLY =
  "Foto kamarnya sudah kami kirim di atas ya, Kak 😊 Kalau sudah ada rencana tanggal, kami bantu cekkan kamarnya.";

export const MEDIA_FAST_PATH_BROCHURE_REPLY =
  "Dengan senang hati, Kak 😊 Ini brosur kami. Rencana menginap tanggal berapa dan untuk berapa orang?";

export const MEDIA_FAST_PATH_PHOTO_BROCHURE_REPLY =
  "Dengan senang hati, Kak 😊 Ini brosur kamar kami, lengkap dengan foto tiap tipe kamar. Rencana menginap tanggal berapa dan untuk berapa orang?";

export const MEDIA_FAST_PATH_BROCHURE_ALREADY_SENT_REPLY =
  "Brosurnya sudah kami kirim di atas ya, Kak 😊 Kalau sudah ada rencana tanggal, kami bantu cekkan kamarnya.";

export interface RoomPhotosPlan {
  kind: "room_photos";
  roomType: string | null;
  maxPhotos: number;
  maxRooms: number;
  alsoBrochure: boolean;
  reply: string;
}

export type MediaFastPathPlan =
  | RoomPhotosPlan
  | {
      kind: "brochure";
      reply: string;
      /** Foto per kamar bila brosur PDF tidak ditemukan. `null` = serahkan ke LLM. */
      photoFallback: RoomPhotosPlan | null;
    };

const PHOTO_RE = mentionsGuestPhotoWord;
const BROCHURE_RE =
  /\b(?:(?:brosur|brochure|katalog|catalog|catalogue)(?:nya)?|pricelist|price list|daftar harga bergambar)\b/i;
const TOUR_OR_VIDEO_RE = /\b(virtual tour|tour 360|tur 360|walkthrough|video|videonya|reels?)\b/i;
const MIXED_LLM_RE =
  /\b(berapa|harga|tarif|rate|biaya|kosong|tersedia|available|availability|booking|pesan(?:kan)?(?:\s+kamar)?|reservasi|check-?in|check-?out|malam ini|nanti malam|hari ini|tanggal|tgl|refund|bayar|transfer|invoice|dp)\b/i;
const GENERIC_ROOM_WORDS = new Set([
  "foto",
  "fotonya",
  "gambar",
  "gambarnya",
  "photo",
  "image",
  "kamar",
  "kamarnya",
  "room",
  "minta",
  "kirim",
  "brosur",
  "brochure",
  "katalog",
]);
const ROOM_HINT_RE =
  /\b(deluxe|family|suite|single|twin|superior|standard|standar|grand|vip|executive)\b/i;
const COMPLAINT_RE =
  /\b(rusak|mati|bocor|kotor|komplain|kecewa|air mati|tidak bisa|ga bisa|gak bisa)\b/i;

/** Tamu minta brosur dikirim ulang karena file sebelumnya tidak terbuka. */
export const BROCHURE_RESEND_RE =
  /\b(?:lagi|ulang|belum masuk|(?:tidak|gak|ga|nggak|ngga)\s+(?:bisa\s+)?(?:di)?buka|(?:gak|ga|nggak|ngga|tidak)\s+kebuka)\b/i;

export function isBrochureResendRequest(text: string): boolean {
  return BROCHURE_RESEND_RE.test(normalizeGuestMediaText(text ?? ""));
}

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function roomHasGallery(room: GalleryRoom): boolean {
  if (typeof room.hero_image_url === "string" && room.hero_image_url.trim()) return true;
  return (room.images ?? []).some((u) => typeof u === "string" && u.trim().length > 0);
}

/** Cocokkan nama tipe kamar yang disebut tamu. `null` bila tidak spesifik atau ambigu. */
export function matchGalleryRoom<T extends { name: string }>(text: string, rooms: T[]): T | null {
  const q = normalizeName(text);
  if (!q) return null;
  const exact = rooms.find((r) => normalizeName(r.name) === q);
  if (exact) return exact;
  const contains = [...rooms]
    .sort((a, b) => normalizeName(b.name).length - normalizeName(a.name).length)
    .find((r) => {
      const n = normalizeName(r.name);
      return n.length >= 3 && q.includes(n);
    });
  if (contains) return contains;
  const words = new Set(q.split(" ").filter((w) => w.length >= 4 && !GENERIC_ROOM_WORDS.has(w)));
  const alias = rooms.filter((r) =>
    normalizeName(r.name)
      .split(" ")
      .some((part) => part.length >= 4 && words.has(part)),
  );
  return alias.length === 1 ? alias[0]! : null;
}

export function roomsForPhotoPlan<T extends GalleryRoom>(
  rooms: T[],
  plan: RoomPhotosPlan,
): T[] {
  const withGallery = rooms.filter(roomHasGallery);
  if (plan.roomType) {
    const matched = matchGalleryRoom(plan.roomType, withGallery);
    return matched ? [matched] : withGallery;
  }
  return withGallery.slice(0, plan.maxRooms);
}

function pendingInbound(messages: Array<{ direction: string; body?: string }>): string[] {
  const bodies: string[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.direction !== "in") break;
    bodies.push(m.body ?? "");
  }
  return bodies.reverse();
}

export function inboundBurstText(messages: Array<{ direction: string; body?: string }>): string {
  return pendingInbound(messages).join("\n").trim();
}

export interface MediaFastPathContext {
  /** Tipe kamar dari last_entity / slots percakapan. */
  roomType?: string | null;
  /** Brosur PDF sudah terkirim dalam jendela dedup. */
  brochureAlreadySent?: boolean;
}

/** Setelah kiriman terakhir, brosur boleh dikirim lagi. */
export const BROCHURE_RESEND_AFTER_MS = 30 * 60_000;
/** Plafon kiriman brosur per tamu. */
export const BROCHURE_DAILY_CAP = 3;
export const BROCHURE_DAILY_WINDOW_MS = 24 * 60 * 60_000;

export type BrochureRepeatAction =
  | { action: "send" }
  | { action: "room_photos"; roomType: string }
  | { action: "already_sent" };

/**
 * Aturan ulang brosur. `already_sent` hanya bila ada jejak kiriman di thread
 * yang sama. Tipe kamar yang disebut di pesan menang atas draf booking.
 */
export function decideBrochureRepeat(input: {
  text: string;
  rooms: Array<{ name: string }>;
  now: number;
  /** Waktu kirim brosur yang tercatat di thread ini (epoch ms). */
  threadSendAts: number[];
  draftRoomType?: string | null;
}): BrochureRepeatAction {
  const text = normalizeGuestMediaText(input.text ?? "");
  const sends = [...(input.threadSendAts ?? [])]
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  const logged = sends.length > 0;
  if (!logged) return { action: "send" };

  const last = sends[sends.length - 1]!;
  const since24 = input.now - BROCHURE_DAILY_WINDOW_MS;
  const count24 = sends.filter((t) => t >= since24).length;
  const age = input.now - last;
  const resendPhrase = isBrochureResendRequest(text);
  const named = matchGalleryRoom(text, input.rooms);

  if (resendPhrase) {
    if (count24 >= BROCHURE_DAILY_CAP) return { action: "already_sent" };
    return { action: "send" };
  }
  if (named) return { action: "room_photos", roomType: named.name };
  if (age > BROCHURE_RESEND_AFTER_MS) {
    if (count24 >= BROCHURE_DAILY_CAP) return { action: "already_sent" };
    return { action: "send" };
  }
  // Draf booking hanya cadangan bila pesan minta foto tanpa menyebut tipe.
  const draft = (input.draftRoomType ?? "").trim();
  const photoAsk = mentionsGuestPhotoWord(text) || isViewRoomRequest(text);
  if (draft && photoAsk && !isGeneralFacilityQuestion(text)) {
    const draftRoom = matchGalleryRoom(draft, input.rooms);
    if (draftRoom) return { action: "room_photos", roomType: draftRoom.name };
  }
  return { action: "already_sent" };
}

/**
 * `null` = jangan short-circuit; biarkan Front Office (harga, tour, atau
 * galeri belum diketahui).
 */
export function planMediaFastPath(
  messages: Array<{ direction: string; body?: string }>,
  rooms: GalleryRoom[],
  context?: MediaFastPathContext,
): MediaFastPathPlan | null {
  const burst = pendingInbound(messages);
  if (burst.length === 0) return null;
  const raw = burst.join("\n").trim();
  const text = normalizeGuestMediaText(raw);
  if (!text || raw.length > 280) return null;
  if (isGuestMediaExcluded(text)) return null;
  // "lihat pricelist" tanpa brosur/foto → tanya tanggal (pricelist-ask), bukan PDF.
  if (isPricelistAsk(raw)) return null;

  const wantsPhoto = PHOTO_RE(text);
  const wantsBrochure = BROCHURE_RE.test(text);
  const wantsView = isViewRoomRequest(text);
  if (!wantsPhoto && !wantsBrochure && !wantsView && !isMediaRequest(text)) return null;
  // Burst campuran (keluhan + minta foto) tidak boleh dijawab hanya dengan foto.
  const fillerOnly = /^(?:halo+|hai+|hi+|hey+|kak|kakak|ya+|ok|oke|permisi|min)[\s!.]*$/i;
  const mixedBurst = burst.some((body) => {
    const line = body.trim();
    if (!line) return false;
    if (PHOTO_RE(line) || BROCHURE_RE.test(line) || isMediaRequest(line)) return false;
    if (isViewRoomRequest(line)) return false;
    if (fillerOnly.test(line)) return false;
    return true;
  });
  if (mixedBurst) return null;
  // "wifi"/"ac" bukan keluhan. Frasa "tidak bisa dibuka" adalah minta kirim ulang.
  if (COMPLAINT_RE.test(text) && !isBrochureResendRequest(text)) return null;
  if (TOUR_OR_VIDEO_RE.test(text)) return null;
  if (MIXED_LLM_RE.test(text)) return null;
  // Daftar fasilitas dijawab teks FAQ + brosur, bukan balasan kaleng saja.
  if (isGeneralFacilityQuestion(text)) return null;
  // Foto + pertanyaan lain, atau pesan panjang: brosur dulu, sisanya ke AI.
  if (shouldAnswerMediaWithAi(text)) return null;

  if (!wantsPhoto && !wantsBrochure && !wantsView) return null;

  // Brosur sudah pernah dikirim: foto tipe yang disebut di pesan, baru draf booking.
  if (context?.brochureAlreadySent && (wantsPhoto || wantsView) && !wantsBrochure) {
    const named = matchGalleryRoom(text, rooms);
    const roomSource = named?.name ?? context.roomType;
    if (roomSource) {
      const photos = planRoomPhotos(roomSource, rooms);
      if (photos) return photos;
    }
  }

  if (wantsBrochure && !wantsPhoto) {
    return { kind: "brochure", reply: MEDIA_FAST_PATH_BROCHURE_REPLY, photoFallback: null };
  }

  const photoSource =
    context?.roomType && !matchGalleryRoom(text, rooms) ? context.roomType : text;

  // Permintaan foto atau "lihat kamar" → brosur PDF.
  return {
    kind: "brochure",
    reply: wantsBrochure ? MEDIA_FAST_PATH_BROCHURE_REPLY : MEDIA_FAST_PATH_PHOTO_BROCHURE_REPLY,
    photoFallback: wantsPhoto ? planRoomPhotos(photoSource, rooms) : null,
  };
}

/** Rencana foto per kamar (cadangan saat brosur tidak ada). */
export function planRoomPhotos(text: string, rooms: GalleryRoom[]): RoomPhotosPlan | null {
  const matched = matchGalleryRoom(text, rooms);
  if (ROOM_HINT_RE.test(text) && !matched) return null;
  if (matched && !roomHasGallery(matched)) return null;
  if (!matched && !rooms.some(roomHasGallery)) return null;

  return {
    kind: "room_photos",
    roomType: matched?.name ?? null,
    maxPhotos: matched ? 3 : 1,
    maxRooms: matched ? 1 : 4,
    alsoBrochure: false,
    reply: MEDIA_FAST_PATH_PHOTO_REPLY,
  };
}

/** Kalimat penutup baku balasan media — lihat konstanta di atas. */
export const MEDIA_SLOT_QUESTION = "Rencana menginap tanggal berapa dan untuk berapa orang?";

/** Ketersediaan sudah disebut: lanjut dari pilihan itu, jangan cek ulang. */
export const MEDIA_CONTINUE_FROM_LISTED_OPTIONS =
  "Kalau sudah cocok, mau lanjut dari pilihan kamar yang tadi?";

/** "Ya" setelah brosur/foto yang sudah terkirim, bila daftar kamar sudah ada. */
export const MEDIA_AFFIRM_AFTER_LISTED_OPTIONS =
  "Baik Kak 😊 Pilihan kamar yang tadi masih berlaku. Kalau sudah cocok, mau saya bantu lanjutkan pemesanannya?";

const BARE_AFFIRM_RE =
  /^(?:(?:iya|iy|ya|yaa|yup|yes|y|boleh|bole|mau|oke|ok|okay|okey|siap|sip)[\s,!.]*){1,3}(?:(?:kak|ka|kakak|min|dong|ya|deh|aja|saja)[\s,!.]*)*$/i;
const AFFIRM_NEGATIVE_RE = /\b(?:tidak|gak|ga|nggak|ngga|jangan|nanti)\b/i;
const DELIVERED_MEDIA_RE =
  /brosur pomah guesthouse|ini brosur|ini foto kamarnya|brosurnya sudah kami kirim|foto kamarnya sudah kami kirim/i;

/** Balasan bot yang sudah menampilkan daftar kamar (bukan janji kosong). */
export function outboundAlreadyListedRooms(body: string): boolean {
  return /\bberikut pilihan\b|\bmasih tersedia\b/i.test(body ?? "");
}

export function isBareAffirmation(text: string): boolean {
  const normalized = (text ?? "").replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > 40 || AFFIRM_NEGATIVE_RE.test(normalized)) return false;
  return BARE_AFFIRM_RE.test(normalized);
}

export function recentOutboundDeliveredMedia(
  messages: Array<{ direction: string; body?: string }>,
): boolean {
  return messages.some((m) => m.direction === "out" && DELIVERED_MEDIA_RE.test(m.body ?? ""));
}

/**
 * Slot yang sudah ada di percakapan untuk balasan media.
 * `partialAdults` adalah kunci yang ditulis jalur ketersediaan; "ber 6" dibaca dari pesan.
 */
export function mediaSlotsFromContext(input: {
  slots?: Record<string, unknown> | null;
  summary?: { check_in?: unknown; check_out?: unknown; guest_count?: unknown } | null;
  recentInbound: string[];
  recentOutbound: string[];
  today: string;
}): { hasDates: boolean; hasGuests: boolean; availabilityAlreadyShown: boolean } {
  const slots = input.slots ?? {};
  const summary = input.summary ?? null;
  const summaryCheckIn =
    typeof summary?.check_in === "string" && summary.check_in >= input.today ? summary.check_in : null;
  const hasDates =
    (typeof slots.checkIn === "string" && slots.checkIn >= input.today) ||
    !!summaryCheckIn ||
    input.recentInbound.some((body) => !!parseAvailabilityDateRange(body, input.today));
  const hasGuests =
    guestsFromStoredSlots(slots) != null ||
    (!!summaryCheckIn && Number(summary?.guest_count ?? 0) > 0) ||
    input.recentInbound.some((body) => !!parseGuestCountFollowup(body));
  return {
    hasDates,
    hasGuests,
    availabilityAlreadyShown: input.recentOutbound.some((body) => outboundAlreadyListedRooms(body)),
  };
}

/**
 * "Ya" setelah brosur/foto yang sudah terkirim bukan permintaan media baru.
 * Tawaran eksplisit ("Mau saya kirimkan foto ...?") tetap null supaya jalur brosur jalan.
 * Balasan yang sama tidak diulang.
 */
export function planAffirmationAfterDeliveredMedia(input: {
  message: string;
  messages: Array<{ direction: string; body?: string }>;
  explicitMediaOffer: boolean;
}): string | null {
  if (input.explicitMediaOffer || !isBareAffirmation(input.message)) return null;
  let lastMedia = -1;
  input.messages.forEach((m, i) => {
    if (m.direction === "out" && DELIVERED_MEDIA_RE.test(m.body ?? "")) lastMedia = i;
  });
  if (lastMedia < 0) return null;
  const movedOn = input.messages.slice(lastMedia + 1).some((m) => {
    if (m.direction !== "out") return false;
    const body = m.body ?? "";
    if (DELIVERED_MEDIA_RE.test(body) || body.includes("Pilihan kamar yang tadi masih berlaku")) return false;
    return /\?/.test(body) || /\b(?:nama lengkap|bukti transfer)\b/i.test(body);
  });
  if (movedOn) return null;
  const listed = input.messages.some(
    (m) => m.direction === "out" && outboundAlreadyListedRooms(m.body ?? ""),
  );
  return listed ? MEDIA_AFFIRM_AFTER_LISTED_OPTIONS : null;
}

/**
 * Invarian #5 ("satu slot ditanya sekali"). Insiden 28 Sep 2026: tamu sudah
 * menyebut "29-30" dan "dewasa 5 anak 2", lalu minta foto — balasan media
 * tetap bertanya "tanggal berapa dan untuk berapa orang?". Ganti pertanyaan
 * baku dengan pertanyaan untuk slot yang BELUM diketahui saja.
 */
export function adaptMediaSlotQuestion(
  reply: string,
  known: { hasDates: boolean; hasGuests: boolean; availabilityAlreadyShown?: boolean },
): string {
  if (!reply || !reply.includes(MEDIA_SLOT_QUESTION)) return reply;
  let question: string;
  if (known.hasDates && known.hasGuests) {
    question = known.availabilityAlreadyShown
      ? MEDIA_CONTINUE_FROM_LISTED_OPTIONS
      : "Kalau sudah cocok, mau saya lanjutkan cek kamarnya untuk tanggal yang Kakak sebut?";
  } else if (known.hasDates) {
    question = "Untuk berapa orang ya Kak?";
  } else if (known.hasGuests) {
    question = "Rencana menginap tanggal berapa ya Kak?";
  } else {
    return reply;
  }
  return reply.replace(MEDIA_SLOT_QUESTION, question);
}
