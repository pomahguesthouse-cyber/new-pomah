/**
 * Aturan akses tim (murni, tanpa I/O) — dipakai server guard, UI, dan tes.
 * "full"    = admin / staff: seluruh fitur admin.
 * "manager" = hanya role manager: reservasi, kalender, buat booking,
 *             tandai pembayaran, baca/balas WhatsApp tamu.
 * "none"    = akun tanpa role tim.
 */
export type StaffAccessLevel = "none" | "manager" | "full";

export function resolveStaffAccess(roles: readonly (string | null | undefined)[]): StaffAccessLevel {
  if (roles.includes("admin") || roles.includes("staff")) return "full";
  if (roles.includes("manager")) return "manager";
  return "none";
}

/** Halaman admin yang boleh dibuka manager. */
export const MANAGER_ALLOWED_PATHS = [
  "/admin",
  "/admin/calendar",
  "/admin/bookings",
  "/admin/whatsapp",
  "/admin/contacts",
] as const;

export function isManagerAllowedPath(path: string): boolean {
  const clean = path.replace(/\/+$/, "") || "/admin";
  if (clean === "/admin") return true;
  return MANAGER_ALLOWED_PATHS.some(
    (allowed) => allowed !== "/admin" && (clean === allowed || clean.startsWith(`${allowed}/`)),
  );
}

export function canOpenAdminPath(access: StaffAccessLevel, path: string): boolean {
  if (access === "full") return true;
  if (access === "manager") return isManagerAllowedPath(path);
  return false;
}

export const ACCESS_DENIED_MESSAGE =
  "Akses ditolak: akun Anda tidak memiliki izin untuk tindakan ini.";

export type BookingEditRoom = {
  room_id: string;
  nightly_rate: number;
  extra_bed_count: number;
  extra_bed_rate: number;
};

export type BookingEditSnapshot = {
  check_in: string;
  check_out: string;
  adults: number;
  children: number;
  status: string;
  source: string;
  rooms: BookingEditRoom[];
};

/**
 * Manager hanya boleh mengubah pembayaran (dan pending → confirmed saat
 * pembayaran dicatat). Mengembalikan alasan penolakan, atau null bila aman.
 *
 * Kamar dibandingkan per kamar fisik saja. Harga dan extra bed dari formulir
 * tidak dibandingkan: formulir mengisi ulang tarif tipe kamar saat ini, yang
 * sering berbeda dari yang tersimpan, dan server selalu memakai nilai
 * tersimpan untuk manager (lihat `updateBookingFull`).
 */
export function findManagerEditViolation(
  before: BookingEditSnapshot,
  after: BookingEditSnapshot,
): string | null {
  if (before.check_in !== after.check_in || before.check_out !== after.check_out) {
    return "Manager tidak dapat mengubah tanggal menginap.";
  }
  if (Number(before.adults) !== Number(after.adults) || Number(before.children) !== Number(after.children)) {
    return "Manager tidak dapat mengubah jumlah tamu.";
  }
  if (before.source !== after.source) {
    return "Manager tidak dapat mengubah sumber booking.";
  }
  if (before.status !== after.status && !(before.status === "pending" && after.status === "confirmed")) {
    return "Manager hanya dapat mengonfirmasi booking yang masih pending.";
  }
  const beforeRooms = before.rooms.map((room) => room.room_id).sort();
  const afterRooms = after.rooms.map((room) => room.room_id).sort();
  if (beforeRooms.length !== afterRooms.length || beforeRooms.some((key, i) => key !== afterRooms[i])) {
    return "Manager tidak dapat mengubah kamar booking.";
  }
  return null;
}
