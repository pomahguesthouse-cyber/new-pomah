/**
 * Jangan kirim balasan yang menjanjikan daftar kamar lalu berhenti di titik dua.
 *
 * Thread 5609d945 (11 Des 2026): "Berikut pilihan kamar …:" tersimpan ±180
 * karakter, tanpa baris kamar dan tanpa harga. Daftar harus diisi dari hasil
 * ketersediaan (harga kalender / harga dasar sudah ada di payload tool),
 * atau diganti kalimat serah ke admin.
 */

import { buildAdminHandoffGuestReply } from "@/services/wa-autoreply/admin-handoff";

const PROMISE_RE =
  /\b(berikut pilihan kamar|pilihan kamar yang|kamar yang (?:masih )?tersedia|masih tersedia kamar|kamar yang bisa)\b/i;
const LIST_ITEM_RE = /(?:^|\n)\s*(?:[-•*]|\d+[.)])\s+\S/;
const PRICE_RE = /Rp\s?[\d.]+/i;
const ROOM_WORD_RE = /\b(kamar|deluxe|single|family|suite|grand)\b/i;
const STOCK_RE = /\d+\s+(?:kamar|unit)\s+tersedia/i;

export function replyPromisesRoomList(reply: string): boolean {
  const text = (reply ?? "").trim();
  if (!text) return false;
  if (PROMISE_RE.test(text)) return true;
  return /:\s*$/.test(text) && /\b(pilihan kamar|kamar yang)\b/i.test(text);
}

export function replyHasRoomListItems(reply: string): boolean {
  const text = reply ?? "";
  if (LIST_ITEM_RE.test(text)) return true;
  if (STOCK_RE.test(text)) return true;
  return PRICE_RE.test(text) && ROOM_WORD_RE.test(text);
}

/** True bila teks menjanjikan daftar tetapi tidak memuat satu pun kamar/harga. */
export function replyPromisesRoomListWithoutItems(reply: string): boolean {
  return replyPromisesRoomList(reply) && !replyHasRoomListItems(reply);
}

/**
 * `replacement` adalah balasan ketersediaan yang sudah dihitung (boleh penuh).
 * Null atau pengganti yang sendiri kosong → kalimat handoff yang sudah ada.
 */
export function replaceEmptyRoomListPromise(
  reply: string,
  replacement: string | null,
): { reply: string; handoff: boolean } {
  if (!replyPromisesRoomListWithoutItems(reply)) return { reply, handoff: false };
  const next = (replacement ?? "").trim();
  if (next && !replyPromisesRoomListWithoutItems(next)) return { reply: next, handoff: false };
  return { reply: buildAdminHandoffGuestReply("unknown_answer"), handoff: true };
}
