/**
 * Auto-issue a smart-lock PIN to a guest when their booking is fully paid.
 *
 * Called from `notifyPaymentStatusChange` on the paid (LUNAS) transition. Only
 * rooms that have a smart lock get a code (see ROOM_LOCKS). The code is valid
 * from check-in to check-out and sent to the guest over WhatsApp.
 *
 * Idempotent: before creating, it checks the lock for an existing code whose
 * name carries this booking's reference, so repeated paid events don't issue
 * duplicates. Any failure here is swallowed by the caller so the payment
 * notification is never blocked.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendGuestWhatsApp } from "./guest-whatsapp.service";
import { toMetaRecipient } from "./whatsapp-meta.service";
import {
  lockForRoomNumber,
  listTempPasswords,
  createTempPassword,
  generatePin7,
} from "@/admin/lib/tuya-lock.server";

export type LockCodeOutcome =
  | { status: "sent"; pin: string; deviceLabel: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; reason: string };

function epochAt(dateStr: string, timeStr: string | null | undefined, fallback: string): number {
  const t = timeStr && /^\d{2}:\d{2}/.test(timeStr) ? timeStr.slice(0, 5) : fallback;
  // Booking dates are wall-clock in Asia/Jakarta (UTC+7).
  return Math.floor(Date.parse(`${dateStr}T${t}:00+07:00`) / 1000);
}

const fmt = (epoch: number) =>
  new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(epoch * 1000));

export function buildLockCodeMessage(p: {
  guestName?: string | null;
  deviceLabel: string;
  pin: string;
  start: number;
  end: number;
}): string {
  const hi = p.guestName ? `Halo ${p.guestName},` : "Halo,";
  return [
    `${hi} pembayaran Anda sudah *LUNAS*. Terima kasih! 🔑`,
    "",
    `Kode akses ${p.deviceLabel}: *${p.pin}*`,
    `Berlaku: ${fmt(p.start)} s/d ${fmt(p.end)}`,
    "",
    "Masukkan kode di keypad pintu kamar untuk membuka. Simpan pesan ini ya. Selamat beristirahat 🙏",
  ].join("\n");
}

export async function issueAndSendGuestLockCode(params: {
  supabase: SupabaseClient;
  bookingId: string;
  deps?: {
    send?: (
      phone: string,
      body: string,
      opts?: { fileUrl?: string; filename?: string },
    ) => Promise<{ ok: boolean; error?: string | null }>;
  };
}): Promise<LockCodeOutcome> {
  const db = params.supabase as any;
  const send =
    params.deps?.send ??
    ((phone: string, body: string, opts?: { fileUrl?: string; filename?: string }) =>
      sendGuestWhatsApp(phone, body, opts));

  const { data: b, error } = await db
    .from("bookings")
    .select(
      "id, reference_code, check_in, check_in_time, check_out, check_out_time, room_id, status, guests ( full_name, phone ), properties ( public_domain )",
    )
    .eq("id", params.bookingId)
    .single();
  if (error || !b) return { status: "failed", reason: error?.message ?? "booking tidak ditemukan" };
  if (String(b.status ?? "") === "cancelled") return { status: "skipped", reason: "booking batal" };
  if (!b.room_id) return { status: "skipped", reason: "kamar belum ditetapkan" };

  const { data: room } = await db.from("rooms").select("number").eq("id", b.room_id).single();
  const lock = lockForRoomNumber(room?.number);
  if (!lock) return { status: "skipped", reason: "kamar tanpa smart lock" };

  const guest = b.guests as { full_name?: string; phone?: string } | null;
  const phone = toMetaRecipient(String(guest?.phone ?? ""));
  if (!/^\d{8,15}$/.test(phone)) return { status: "skipped", reason: "nomor tamu tidak valid" };

  const reference = String(b.reference_code ?? b.id.slice(0, 8));

  // Idempotency: skip if a code for this booking already exists on the lock.
  try {
    const existing = await listTempPasswords(lock.deviceId);
    if (existing.some((c) => String(c.name ?? "").includes(reference))) {
      return { status: "skipped", reason: "kode sudah pernah dibuat" };
    }
  } catch {
    // If the list check fails, fall through and attempt to create (create errors are caught below).
  }

  const start = epochAt(b.check_in, b.check_in_time, "14:00");
  const end = epochAt(b.check_out, b.check_out_time, "12:00");
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return { status: "skipped", reason: "tanggal check-in/out tidak valid" };
  }

  const pin = generatePin7();
  try {
    await createTempPassword({ deviceId: lock.deviceId, name: reference, pin, start, end });
  } catch (e) {
    return { status: "failed", reason: `buat kode gagal: ${(e as Error).message}` };
  }

  const body = buildLockCodeMessage({ guestName: guest?.full_name, deviceLabel: lock.label, pin, start, end });

  // Video tutorial cara memasukkan kode (GIF → MP4, di public/). Dikirim sebagai
  // media WhatsApp dengan kode sebagai caption. Bila domain tidak diketahui, kirim teks saja.
  const domain = String((b.properties as any)?.public_domain ?? "pomahguesthouse.com").trim();
  const base = (domain.startsWith("http") ? domain : `https://${domain}`).replace(/\/+$/, "");
  const media = base
    ? { fileUrl: `${base}/smartlock-tutorial.mp4`, filename: "cara-pakai-kode.mp4" }
    : undefined;

  let res = await send(phone, body, media);
  // Bila kirim dengan media gagal (mis. URL video tak terjangkau), ulang tanpa media agar kode tetap sampai.
  if (!res.ok && media) res = await send(phone, body);
  if (!res.ok) return { status: "failed", reason: res.error ?? "kirim WhatsApp gagal" };
  return { status: "sent", pin, deviceLabel: lock.label };
}
