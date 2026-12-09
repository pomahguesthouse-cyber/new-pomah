/**
 * Aturan hitung laporan keuangan yang murni (tanpa I/O) supaya bisa dites.
 */

/** Booking dengan status ini bukan pendapatan dan tidak memakai kamar. */
export const EXCLUDED_BOOKING_STATUSES = ["cancelled", "expired"] as const;
export const EXCLUDED_BOOKING_STATUS_FILTER = `(${EXCLUDED_BOOKING_STATUSES.join(",")})`;

const isExcluded = (status: unknown) =>
  typeof status === "string" && (EXCLUDED_BOOKING_STATUSES as readonly string[]).includes(status);

/**
 * Jumlah kamar yang benar-benar dipakai satu booking (dari booking_rooms).
 * Booking 3 kamar × 2 malam = 6 room-night, bukan 2. Tanpa baris kamar → 1.
 */
export function roomsInBooking(
  rooms: Array<{ booking_status?: string | null }> | null | undefined,
): number {
  const active = (rooms ?? []).filter((r) => !isExcluded(r?.booking_status));
  return Math.max(1, active.length);
}

/** Tanggal kalender WIB (YYYY-MM-DD) dari timestamp ISO. */
export function wibDate(iso: string | null | undefined): string {
  const t = Date.parse(String(iso ?? ""));
  if (!Number.isFinite(t)) return "";
  return new Date(t + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Batas query created_at untuk periode [from, to] dalam WIB. */
export function wibCreatedRange(from: string, to: string): { gte: string; lt: string } {
  const end = new Date(`${to}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { gte: `${from}T00:00:00+07:00`, lt: `${end.toISOString().slice(0, 10)}T00:00:00+07:00` };
}

/**
 * Kas: uang yang tercatat di booking, diakui pada tanggal booking dibuat (WIB),
 * TANPA syarat tanggal menginap jatuh di periode yang sama — DP September
 * untuk menginap Oktober masuk kas September.
 */
export function cashReceivedInPeriod(
  bookings: Array<{ created_at?: string | null; paid_amount?: number | string | null; status?: string | null }>,
  from: string,
  to: string,
): number {
  let total = 0;
  for (const b of bookings) {
    if (isExcluded(b.status)) continue;
    const d = wibDate(b.created_at);
    if (d && d >= from && d <= to) total += Number(b.paid_amount ?? 0);
  }
  return total;
}
