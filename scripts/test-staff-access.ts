/**
 * Regresi aturan akses manager (13 Des 2026): manager hanya reservasi,
 * kalender, buat booking, tandai pembayaran, dan WhatsApp tamu.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canOpenAdminPath,
  findManagerEditViolation,
  isManagerAllowedPath,
  resolveStaffAccess,
  resolveManagerEditRooms,
  type BookingEditSnapshot,
} from "../src/admin/lib/staff-access";

// Role → tingkat akses
assert.equal(resolveStaffAccess([]), "none");
assert.equal(resolveStaffAccess(["manager"]), "manager");
assert.equal(resolveStaffAccess(["admin"]), "full");
assert.equal(resolveStaffAccess(["staff"]), "full");
assert.equal(resolveStaffAccess(["manager", "admin"]), "full");
assert.equal(resolveStaffAccess([null, undefined, "guest"]), "none");

// Halaman manager
for (const path of ["/admin", "/admin/", "/admin/calendar", "/admin/bookings", "/admin/whatsapp", "/admin/contacts"]) {
  assert.equal(isManagerAllowedPath(path), true, path);
}
for (const path of [
  "/admin/settings",
  "/admin/pricing-calendar",
  "/admin/finance",
  "/admin/rooms",
  "/admin/seo",
  "/admin/ai-lab",
  "/admin/calendar-pricing",
  "/admin/bookingsx",
]) {
  assert.equal(isManagerAllowedPath(path), false, path);
}
assert.equal(canOpenAdminPath("full", "/admin/settings"), true);
assert.equal(canOpenAdminPath("manager", "/admin/settings"), false);
assert.equal(canOpenAdminPath("none", "/admin"), false);

// Manager hanya boleh mencatat pembayaran
const base: BookingEditSnapshot = {
  check_in: "2026-12-20",
  check_out: "2026-12-22",
  adults: 2,
  children: 0,
  status: "pending",
  source: "direct",
  rooms: [{ room_id: "r1", nightly_rate: 350000, extra_bed_count: 0, extra_bed_rate: 0 }],
};
assert.equal(findManagerEditViolation(base, { ...base }), null);
assert.equal(findManagerEditViolation(base, { ...base, status: "confirmed" }), null);
assert.match(findManagerEditViolation(base, { ...base, status: "cancelled" }) ?? "", /pending/);
assert.match(
  findManagerEditViolation({ ...base, status: "confirmed" }, { ...base, status: "checked_out" }) ?? "",
  /pending/,
);
assert.equal(findManagerEditViolation(base, { ...base, check_out: "2026-12-23" }), null);
assert.equal(findManagerEditViolation(base, { ...base, adults: 3, children: 1 }), null);
assert.match(findManagerEditViolation(base, { ...base, source: "walk_in" }) ?? "", /sumber/);
// Formulir mengisi ulang tarif tipe kamar saat ini; server memakai nilai tersimpan,
// jadi selisih harga/extra bed di payload tidak boleh menggagalkan catat pembayaran.
assert.equal(
  findManagerEditViolation(base, { ...base, rooms: [{ ...base.rooms[0]!, extra_bed_rate: 75000 }] }),
  null,
);
assert.equal(
  findManagerEditViolation(base, { ...base, rooms: [{ ...base.rooms[0]!, nightly_rate: 100000 }] }),
  null,
);
const bookingsSource = readFileSync(new URL("../src/admin/functions/bookings.functions.ts", import.meta.url), "utf8");
assert.match(bookingsSource, /resolveManagerEditRooms\(data.rooms, storedRooms, catalog\)/);
assert.match(bookingsSource, /supabaseAdmin.rpc\("manager_edit_booking"/);
assert.equal(findManagerEditViolation(base, { ...base, rooms: [{ ...base.rooms[0]!, room_id: "r2" }] }), null);
const catalog = [{ room_id: "r2", nightly_rate: 450000, extra_bed_count: 0, extra_bed_rate: 75000 }];
assert.deepEqual(resolveManagerEditRooms([{ ...base.rooms[0]!, nightly_rate: 1, extra_bed_count: 10 }], base.rooms, catalog), base.rooms);
assert.deepEqual(resolveManagerEditRooms([{ ...catalog[0]!, nightly_rate: 1, extra_bed_count: 10 }], base.rooms, catalog), catalog);
assert.deepEqual(resolveManagerEditRooms([...base.rooms, ...catalog], base.rooms, catalog), [...base.rooms, ...catalog]);
assert.throws(() => resolveManagerEditRooms([], base.rooms, catalog), /valid/);
assert.throws(() => resolveManagerEditRooms([...base.rooms, ...base.rooms], base.rooms, catalog), /duplikasi/);
assert.throws(() => resolveManagerEditRooms([{ ...base.rooms[0]!, room_id: "missing" }], base.rooms, catalog), /tidak ditemukan/);
const migration = readFileSync(new URL("../drizzle/migrations/0013_manager_edit_booking_operational_fields.sql", import.meta.url), "utf8");
assert.match(migration, /REVOKE ALL ON FUNCTION public.manager_edit_booking\(uuid,jsonb\) FROM PUBLIC,anon,authenticated/);
assert.match(migration, /auth.role\(\).*service_role/);
assert.match(migration, /public.is_restricted_manager\(p_actor\)/);
assert.match(migration, /FOR UPDATE/);
assert.match(migration, /b.id<>v_id/);
assert.match(migration, /v_adults \+ v_children - v_under > v_capacity/);
assert.match(migration, /v_room.property_id IS DISTINCT FROM v_booking.property_id/);
assert.match(migration, /v_rate := v_old.nightly_rate/);
assert.match(migration, /v_rate := v_room.base_rate; v_eb := 0/);

// Server guard: setiap server function admin memakai guard role, dan tindakan
// terlarang untuk manager tidak boleh memakai guard yang mengizinkan manager.
function guardOf(file: string, name: string): string {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const start = source.indexOf(`export const ${name} = createServerFn`);
  assert.ok(start >= 0, `${name} tidak ditemukan di ${file}`);
  const match = /\.middleware\(\[(\w+)\]\)/.exec(source.slice(start, start + 400));
  assert.ok(match, `${name} tanpa middleware`);
  return match[1];
}
const forbidden: Array<[string, string]> = [
  ["src/admin/functions/bookings.functions.ts", "deleteBooking"],
  ["src/admin/functions/bookings.functions.ts", "updateBookingStatus"],
  ["src/admin/functions/bookings.functions.ts", "updateRoomType"],
  ["src/admin/functions/bookings.functions.ts", "createRoomType"],
  ["src/admin/functions/bookings.functions.ts", "deleteRoomType"],
  ["src/admin/functions/bookings.functions.ts", "deleteRoom"],
  ["src/admin/functions/calendar.functions.ts", "updateBookingFromAdmin"],
  ["src/admin/functions/calendar.functions.ts", "cancelBookingFromAdmin"],
  ["src/admin/functions/whatsapp.functions.ts", "deleteThread"],
  ["src/admin/functions/contacts.functions.ts", "mergeContacts"],
  ["src/admin/modules/settings/settings.functions.ts", "updateBrandingSettings"],
  ["src/admin/modules/ai-lab/ai-lab.functions.ts", "setGlobalAutoReply"],
];
for (const [file, name] of forbidden) assert.equal(guardOf(file, name), "requireFullStaff", name);
const allowed: Array<[string, string]> = [
  ["src/admin/functions/bookings.functions.ts", "listBookings"],
  ["src/admin/functions/bookings.functions.ts", "createMultiRoomBooking"],
  ["src/admin/functions/bookings.functions.ts", "updateBookingFull"],
  ["src/admin/functions/calendar.functions.ts", "getCalendarData"],
  ["src/admin/functions/calendar.functions.ts", "createBookingFromAdmin"],
  ["src/admin/functions/whatsapp.functions.ts", "listThreads"],
  ["src/admin/functions/whatsapp.functions.ts", "sendMessage"],
];
for (const [file, name] of allowed) assert.equal(guardOf(file, name), "requireStaff", name);

// Modul harga dan keuangan: tidak ada satu pun fungsi yang terbuka untuk manager.
for (const file of [
  "src/admin/modules/pricing-calendar/pricing-calendar.functions.ts",
  "src/admin/modules/finance/finance.functions.ts",
  "src/admin/functions/competitor.functions.ts",
]) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  assert.ok(!/\.middleware\(\[requireStaff\]\)/.test(source), file);
  assert.ok(!/\.middleware\(\[requireSupabaseAuth\]\)/.test(source), file);
}

console.log("✓ akses manager: role, halaman, edit operasional dan harga terkunci, dan guard server lulus");
