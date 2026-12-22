import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { shouldExpireUnpaidBooking } from "@/lib/booking-expiry";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Cron-driven payment deadline enforcer.
 *
 * Dijalankan setiap 1 menit oleh pg_cron job `expire-unpaid-bookings`.
 * Logika:
 *   1. Cari booking status='pending' AND payment_status='unpaid'
 *      AND expires_at sudah lewat. Bayar di tempat (expires_at null, atau
 *      payment_method onsite / "Bayar di tempat saat check-in") tidak ikut.
 *   2. Tahan booking yang sudah memiliki sinyal pembayaran (atau sinyalnya
 *      gagal diperiksa), lalu beri push staf. Booking lain yang lolos
 *      shouldExpireUnpaidBooking diubah menjadi status='expired'.
 *   3. Booking partial (sudah DP) atau paid tidak pernah tersentuh — filter
 *      payment_status='unpaid' adalah satu-satunya gerbang.
 *
 * Kamar otomatis bebas kembali tanpa perubahan kode lain: query availability
 * (pickAvailableRooms di booking.tool.ts/public.functions.ts, RPC
 * room_type_availability_detail) semuanya memfilter
 * status IN ('pending','confirmed','checked_in') — 'expired' tidak termasuk.
 *
 *   4. Kirim notifikasi manajemen untuk setiap booking yang baru saja expired
 *      (fire-and-forget, dedupe per booking id).
 *
 * Akses: tidak ada secret — sama dengan endpoint cron lain di project ini
 * yang hanya menjalankan pekerjaan internal berdasarkan data DB.
 */

async function handle(): Promise<Response> {
  const nowIso = new Date().toISOString();

  const nowMs = Date.parse(nowIso);
  const { data: candidates, error: findErr } = await (supabaseAdmin as any)
    .from("bookings")
    .select("id, reference_code, status, payment_status, payment_method, expires_at, guest_id, created_at, guests(full_name, phone)")
    .eq("status", "pending")
    .eq("payment_status", "unpaid")
    .not("expires_at", "is", null)
    .lt("expires_at", nowIso)
    // Saringan kasar. Kalimat "Bayar di tempat saat check-in" disaring lagi di JS.
    .or("payment_method.is.null,payment_method.not.in.(onsite,cash,pay_at_checkin,bayar_di_tempat)");

  if (findErr) {
    console.error("[expire-bookings] query failed:", findErr.message);
    return Response.json({ ok: false, error: findErr.message }, { status: 500 });
  }

  type ExpiryCandidate = {
    id: string;
    reference_code: string | null;
    status?: string | null;
    payment_status?: string | null;
    payment_method?: string | null;
    expires_at?: string | null;
    guest_id?: string | null;
    created_at?: string | null;
    guests?: { full_name?: string | null; phone?: string | null } | null;
  };
  const overdue = ((candidates ?? []) as ExpiryCandidate[]).filter((row) => shouldExpireUnpaidBooking(row, nowMs));

  if (overdue.length === 0) {
    return Response.json({ ok: true, checked: 0, expired: 0, held: 0 });
  }

  const { checkGuestPaymentSignalSince, notifyBookingExpired, notifyStaffAction } = await import(
    "@/services/manager-notifier.service"
  );
  const rows: ExpiryCandidate[] = [];
  const held: Array<{ row: ExpiryCandidate; signal: "signalled" | "unknown" }> = [];
  for (const row of overdue) {
    const signal = await checkGuestPaymentSignalSince(
      supabaseAdmin,
      row.guest_id ?? null,
      row.guests?.phone ?? null,
      row.created_at ?? null,
    );
    if (shouldExpireUnpaidBooking(row, nowMs, signal)) rows.push(row);
    else if (signal !== "none") held.push({ row, signal });
  }

  // Dedupe di notification_logs memastikan push ini hanya dibuat sekali per booking.
  await Promise.all(
    held.map(({ row, signal }) =>
      notifyStaffAction(supabaseAdmin, {
        dedupeKey: `payment-review-hold:${row.id}`,
        message:
          `🔎 BOOKING DITAHAN UNTUK CEK PEMBAYARAN\n\n` +
          `${row.guests?.full_name?.trim() || "Tamu"} — ${row.reference_code ?? row.id}\n` +
          (signal === "signalled"
            ? "Tamu sudah mengirim bukti / menyatakan sudah transfer, tetapi pembayaran belum dicatat."
            : "Bukti pembayaran belum dapat diperiksa karena kendala data.") +
          "\nKamar tetap ditahan sampai staf menandai lunas atau membatalkan booking.",
        url: "/admin/bookings",
        relatedId: row.id,
      }),
    ),
  );

  const ids = rows.map((r) => r.id);
  if (ids.length > 0) {
    const { error: updateErr } = await (supabaseAdmin as any)
      .from("bookings")
      .update({ status: "expired" })
      .in("id", ids);

    if (updateErr) {
      console.error("[expire-bookings] update failed:", updateErr.message);
      return Response.json({ ok: false, error: updateErr.message }, { status: 500 });
    }

    // Notifikasi manajemen — non-blocking, kegagalan tidak membatalkan expiry.
    try {
      await Promise.all(ids.map((id) => notifyBookingExpired(supabaseAdmin as any, id)));
    } catch (e) {
      console.warn("[expire-bookings] notifikasi manajemen gagal (non-fatal):", e);
    }

    console.info(
      `[expire-bookings] expired ${ids.length} unpaid booking(s): ${rows.map((r) => r.reference_code ?? r.id.slice(0, 8)).join(", ")}`,
    );
  }

  return Response.json({ ok: true, checked: overdue.length, expired: ids.length, held: held.length });
}

export const Route = createFileRoute("/api/cron/expire-bookings")({
  server: {
    handlers: {
      GET: async () => handle(),
      POST: async () => handle(),
    },
  },
});
