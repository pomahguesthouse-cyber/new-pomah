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
 * Manager boleh mengubah tamu, tanggal, kamar, dan pembayaran melalui workflow.
 * Harga dari formulir tidak dipercaya; sumber dan transisi status tetap dibatasi.
 */
export function findManagerEditViolation(
  before: BookingEditSnapshot,
  after: BookingEditSnapshot,
): string | null {
  if (before.source !== after.source) {
    return "Manager tidak dapat mengubah sumber booking.";
  }
  if (before.status !== after.status && !(before.status === "pending" && after.status === "confirmed")) {
    return "Manager hanya dapat mengonfirmasi booking yang masih pending.";
  }
  return null;
}

/** Tarif lama dipertahankan, kamar baru memakai tarif katalog tanpa extra bed baru. */
export function resolveManagerEditRooms(
  requested: readonly BookingEditRoom[],
  stored: readonly BookingEditRoom[],
  catalog: readonly BookingEditRoom[],
): BookingEditRoom[] {
  if (requested.length === 0 || new Set(requested.map((room) => room.room_id)).size !== requested.length) {
    throw new Error("Pilih kamar yang valid tanpa duplikasi.");
  }
  return requested.map((room) => {
    const trusted = stored.find((item) => item.room_id === room.room_id)
      ?? catalog.find((item) => item.room_id === room.room_id);
    if (!trusted) throw new Error("Kamar tidak ditemukan.");
    return { ...trusted };
  });
}
