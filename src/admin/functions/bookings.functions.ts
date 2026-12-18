import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireFullStaff, requireStaff } from "@/admin/lib/role-guard";
import { findManagerEditViolation, resolveManagerEditRooms } from "@/admin/lib/staff-access";
import { readStaffPropertyProfile } from "@/admin/lib/staff-property";
import { generateAndSendInvoiceNotification } from "@/services/invoice-notification.service";
import { awaitInvoiceNotification } from "@/services/invoice-dispatch";
import { resolveOrCreateGuest } from "@/services/guest-resolver.service";
import { computeBookingExpiryIso } from "@/lib/booking-expiry";
import {
  isMissingRoomLayoutColumnError,
  omitRoomLayoutFields,
  queryWithOptionalRoomLayout,
  selectColumns,
} from "@/lib/room-layout";

/** Untyped client view — for columns absent from the generated types. */
function db(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

const listBookingsSchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
  status: z.enum(["pending", "confirmed", "checked_in", "checked_out", "cancelled", "expired"]).optional(),
  source: z.enum(["direct", "whatsapp", "walk_in", "website", "manager_chat"]).optional(),
  search: z.string().trim().max(120).optional(),
});

const exportBookingsSchema = z.object({
  status: z.enum(["pending", "confirmed", "checked_in", "checked_out", "cancelled", "expired"]).optional(),
  source: z.enum(["direct", "whatsapp", "walk_in", "website", "manager_chat"]).optional(),
  search: z.string().trim().max(120).optional(),
  // Optional date-range filter on check_in.
  from:   z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to:     z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const ZERO_UUID = "00000000-0000-0000-0000-000000000000";
/** Rooms of a booking, via the booking_rooms child table. */
const BOOKING_ROOMS_SELECT =
  "booking_rooms(id, room_id, nightly_rate, extra_bed_count, extra_bed_rate, room_types(id, name), rooms(id, number))";
const FULL_BOOKING_SELECT = `id, reference_code, check_in, check_out, created_at, status, source, total_amount, adults, children, payment_status, payment_method, paid_amount, internal_notes, special_requests, guests(id, full_name, email, phone, country), ${BOOKING_ROOMS_SELECT}`;
const BASE_BOOKING_SELECT = `id, check_in, check_out, created_at, status, source, total_amount, adults, children, special_requests, guests(id, full_name, email, phone), ${BOOKING_ROOMS_SELECT}`;

export const listBookings = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .inputValidator((d) => listBookingsSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    // Tries the full select (columns from the 20260515130000 payment
    // migration). If those columns aren't present yet (42703) it falls
    // back to the base shape so the page still renders.
    const from = (data.page - 1) * data.pageSize;
    const to = from + data.pageSize - 1;

    // For a text search, resolve matching guest ids first (works in any
    // migration state); reference_code is matched too when available.
    const search = data.search?.replace(/[,()*:%]/g, " ").trim() || "";
    let guestIds: string[] = [];
    if (search) {
      const { data: guests } = await context.supabase
        .from("guests")
        .select("id")
        .ilike("full_name", `%${search}%`)
        .limit(500);
      guestIds = (guests ?? []).map((g) => g.id);
    }

    /** PostgREST `or=` expression for the search term, or null. */
    const searchOr = (includeRef: boolean): string | null => {
      if (!search) return null;
      const ors: string[] = [];
      if (includeRef) ors.push(`reference_code.ilike.*${search}*`);
      if (guestIds.length) ors.push(`guest_id.in.(${guestIds.join(",")})`);
      return ors.length ? ors.join(",") : null;
    };

    // ---- attempt 1: full select ----
    {
      let q = context.supabase.from("bookings").select(FULL_BOOKING_SELECT, { count: "exact" });
      if (data.status) q = q.eq("status", data.status);
      if (data.source) q = q.eq("source", data.source as never);
      if (search) {
        const or = searchOr(true);
        q = or ? q.or(or) : q.eq("id", ZERO_UUID);
      }
      const res = await q.order("check_in", { ascending: false }).range(from, to);
      if (!res.error) {
        return {
          bookings: res.data ?? [],
          total: res.count ?? 0,
          page: data.page,
          pageSize: data.pageSize,
          degraded: false,
        };
      }
      if ((res.error as { code?: string }).code !== "42703") throw res.error;
    }

    // ---- attempt 2: base select (no payment / reference columns) ----
    {
      let q = context.supabase.from("bookings").select(BASE_BOOKING_SELECT, { count: "exact" });
      if (data.status) q = q.eq("status", data.status);
      if (data.source) q = q.eq("source", data.source as never);
      if (search) {
        const or = searchOr(false);
        q = or ? q.or(or) : q.eq("id", ZERO_UUID);
      }
      const res = await q.order("check_in", { ascending: false }).range(from, to);
      if (res.error) throw res.error;
      return {
        bookings: res.data ?? [],
        total: res.count ?? 0,
        page: data.page,
        pageSize: data.pageSize,
        degraded: true,
      };
    }
  });

/**
 * Export bookings matching the given filters, no pagination, capped at
 * 5000 rows. Returns flat rows suitable for CSV/PDF rendering on the
 * client. Same filter shape as listBookings + optional check_in range.
 */
export const exportBookings = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .inputValidator((d) => exportBookingsSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const MAX_ROWS = 5000;

    const search = data.search?.replace(/[,()*:%]/g, " ").trim() || "";
    let guestIds: string[] = [];
    if (search) {
      const { data: guests } = await context.supabase
        .from("guests")
        .select("id")
        .ilike("full_name", `%${search}%`)
        .limit(500);
      guestIds = (guests ?? []).map((g) => g.id);
    }
    const searchOr = (): string | null => {
      if (!search) return null;
      const ors: string[] = [`reference_code.ilike.*${search}*`];
      if (guestIds.length) ors.push(`guest_id.in.(${guestIds.join(",")})`);
      return ors.join(",");
    };

    let q = context.supabase.from("bookings").select(FULL_BOOKING_SELECT);
    if (data.status) q = q.eq("status", data.status);
    if (data.source) q = q.eq("source", data.source as never);
    if (data.from)   q = q.gte("check_in", data.from);
    if (data.to)     q = q.lte("check_in", data.to);
    if (search) {
      const or = searchOr();
      q = or ? q.or(or) : q.eq("id", ZERO_UUID);
    }
    const res = await q
      .order("check_in", { ascending: false })
      .limit(MAX_ROWS);
    if (res.error) throw res.error;

    // Flatten to a stable export shape — no nested objects, no nulls turning into "[object]".
    const rows = (res.data ?? []).map((b: any) => {
      const brs: any[] = Array.isArray(b.booking_rooms) ? b.booking_rooms : [];
      const roomLabels = brs.map((br) => {
        const name = br?.room_types?.name ?? "?";
        const num  = br?.rooms?.number;
        return num ? `${name} (${num})` : name;
      });
      const nightlyRates = brs.map((br) => Number(br?.nightly_rate ?? 0));
      const checkIn = b.check_in as string;
      const checkOut = b.check_out as string;
      const nights = checkIn && checkOut
        ? Math.max(0, Math.round((Date.parse(checkOut + "T00:00:00Z") - Date.parse(checkIn + "T00:00:00Z")) / 86_400_000))
        : 0;
      const total = Number(b.total_amount ?? 0);
      const paid  = Number(b.paid_amount  ?? 0);
      return {
        reference_code: b.reference_code ?? "",
        guest_name:     b.guests?.full_name ?? "",
        guest_email:    b.guests?.email ?? "",
        guest_phone:    b.guests?.phone ?? "",
        check_in:       checkIn ?? "",
        check_out:      checkOut ?? "",
        nights,
        rooms:          roomLabels.join("; "),
        room_count:     brs.length,
        adults:         Number(b.adults ?? 0),
        children:       Number(b.children ?? 0),
        status:         b.status,
        source:         b.source ?? "",
        payment_status: b.payment_status ?? "",
        total_amount:   total,
        paid_amount:    paid,
        outstanding:    Math.max(0, total - paid),
        nightly_rate_min: nightlyRates.length ? Math.min(...nightlyRates) : 0,
        nightly_rate_max: nightlyRates.length ? Math.max(...nightlyRates) : 0,
        created_at:     b.created_at ?? "",
      };
    });

    return {
      rows,
      count:    rows.length,
      capped:   rows.length >= MAX_ROWS,
      filters:  { status: data.status, source: data.source, search: search || null, from: data.from ?? null, to: data.to ?? null },
    };
  });

export const updateBookingStatus = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/),
        status: z.enum(["pending", "confirmed", "checked_in", "checked_out", "cancelled", "expired"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("bookings")
      .update({ status: data.status })
      .eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

export const deleteBooking = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("bookings").delete().eq("id", data.id);
    if (error) {
      if ((error as { code?: string }).code === "23503") {
        throw new Error("Tidak bisa hapus: booking masih direferensikan data lain.");
      }
      throw error;
    }
    return { ok: true };
  });

export const listRooms = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("rooms")
      .select("id, number, status, notes, room_types(id, name, base_rate, capacity, extrabed_capacity, extrabed_rate)")
      .order("number");
    if (error) throw error;
    return { rooms: data ?? [] };
  });

export const updateRoomStatus = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/),
        status: z.enum(["clean", "dirty", "maintenance", "out_of_order"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("rooms")
      .update({ status: data.status })
      .eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

const BOOKING_STATUS = z.enum(["pending", "confirmed", "checked_in", "checked_out", "cancelled", "expired"]);
const BOOKING_SOURCE = z.enum(["direct", "whatsapp", "walk_in", "website", "manager_chat"]);
const PAYMENT_STATUS = z.enum(["unpaid", "partial", "paid"]);
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

const bookingRoomInputSchema = z.object({
  room_id: z.string().trim().min(1, "Pilih kamar fisik yang valid, bukan tipe kamar."),
  nightly_rate: z.number().min(0).max(100_000_000),
  extra_bed_count: z.number().int().min(0).max(10).default(0),
  extra_bed_rate: z.number().min(0).max(100_000_000).default(0),
});

type BookingRoomInput = z.infer<typeof bookingRoomInputSchema>;

/**
 * Resolve payload room_id into a real physical rooms.id.
 * The UI should send UUIDs, but older/buggy builds may send room numbers or
 * placeholders. We accept room numbers as a safe fallback, and reject anything
 * else with a clear admin-facing error instead of raw Zod UUID noise.
 */
async function resolveSelectedRooms(
  supabase: SupabaseClient,
  inputRooms: BookingRoomInput[],
): Promise<{
  rooms: BookingRoomInput[];
  roomTypeById: Map<string, string>;
  typeMetaById: Map<string, RoomCapMeta>;
}> {
  const rawValues = inputRooms.map((r) => String(r.room_id ?? "").trim()).filter(Boolean);
  const uuidValues = [...new Set(rawValues.filter((v) => UUID_RE.test(v)))];
  const numberValues = [...new Set(rawValues.filter((v) => !UUID_RE.test(v) && !v.startsWith("_")))];

  const queries: Promise<{ data: unknown; error: unknown }>[] = [];
  if (uuidValues.length) {
    queries.push(
      supabase
        .from("rooms")
        .select("id, number, room_type_id, room_types(capacity, extrabed_capacity, name)")
        .in("id", uuidValues) as unknown as Promise<{ data: unknown; error: unknown }>,
    );
  }
  if (numberValues.length) {
    queries.push(
      supabase
        .from("rooms")
        .select("id, number, room_type_id, room_types(capacity, extrabed_capacity, name)")
        .in("number", numberValues) as unknown as Promise<{ data: unknown; error: unknown }>,
    );
  }

  const results = queries.length ? await Promise.all(queries) : [];
  for (const res of results) {
    if (res.error) throw res.error as Error;
  }

  const rows = results.flatMap((res) => ((res.data ?? []) as any[]));
  const byId = new Map<string, any>();
  const byNumber = new Map<string, any>();
  const roomTypeById = new Map<string, string>();
  const typeMetaById = new Map<string, RoomCapMeta>();

  for (const row of rows) {
    byId.set(String(row.id), row);
    byNumber.set(String(row.number), row);
    roomTypeById.set(String(row.id), String(row.room_type_id));
    const rt = Array.isArray(row.room_types) ? row.room_types[0] : row.room_types;
    if (rt && row.room_type_id && !typeMetaById.has(row.room_type_id)) {
      typeMetaById.set(row.room_type_id, {
        capacity: Number(rt.capacity ?? 0),
        extrabedCap: Number(rt.extrabed_capacity ?? 0),
        name: String(rt.name ?? "Kamar"),
      });
    }
  }

  const normalized = inputRooms.map((room, index) => {
    const raw = String(room.room_id ?? "").trim();
    const resolved = byId.get(raw) ?? byNumber.get(raw);
    if (!resolved?.id || !roomTypeById.has(String(resolved.id))) {
      throw new Error(
        `Kamar pada baris ${index + 1} tidak valid. Pilih kamar fisik yang valid, bukan tipe kamar.`,
      );
    }
    return { ...room, room_id: String(resolved.id) };
  });

  return { rooms: normalized, roomTypeById, typeMetaById };
}

/**
 * Kebijakan usia tamu Pomah: anak SD/SMP/SMA/mahasiswa dihitung sebagai
 * dewasa untuk kapasitas & extra bed. Hanya anak di bawah 3 thn yang TIDAK
 * dihitung. Field `children_under_5` bersifat opsional & backward-compatible
 * (default 0), sehingga request lama tetap valid tetapi tidak bisa
 * memanipulasi kapasitas dengan mengaku semua "children" berumur di bawah 3 thn.
 */
type RoomCapMeta = { capacity: number; extrabedCap: number; name: string };

function assertGuestCapacity(
  adults: number,
  children: number,
  childrenUnder5: number,
  rooms: Array<{ room_id: string; extra_bed_count?: number | null }>,
  roomTypeById: Map<string, string>,
  typeMetaById: Map<string, RoomCapMeta>,
): void {
  const under5 = Math.min(Math.max(0, childrenUnder5), children);
  const countedGuests = adults + Math.max(0, children - under5);

  let baseCapacity = 0;
  let extraBedTotal = 0;
  for (const r of rooms) {
    const tid = roomTypeById.get(r.room_id);
    if (!tid) throw new Error(`Kamar ${r.room_id} tidak ditemukan`);
    const meta = typeMetaById.get(tid);
    if (!meta) throw new Error(`Metadata tipe kamar tidak ditemukan untuk ${r.room_id}`);
    baseCapacity += meta.capacity;
    extraBedTotal += Number(r.extra_bed_count ?? 0);
  }
  const totalCapacity = baseCapacity + extraBedTotal;
  if (countedGuests > totalCapacity) {
    throw new Error(
      `Jumlah tamu (${countedGuests} orang; anak di bawah 3 thn tidak dihitung) ` +
        `melebihi kapasitas kamar (${totalCapacity} = ${baseCapacity} dasar + ${extraBedTotal} extra bed). ` +
        `Tambah kamar/extra bed atau kurangi jumlah tamu.`,
    );
  }
}

const createMultiRoomBookingSchema = z.object({
  guest: z.object({
    id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/).optional().nullable(),
    full_name: z.string().trim().min(1).max(120),
    email: z.string().trim().max(200).optional().nullable(),
    phone: z.string().trim().max(40).optional().nullable(),
    country: z.string().trim().max(60).optional().nullable(),
  }),
  check_in: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  check_out: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  children_under_5: z.number().int().min(0).max(20).optional().default(0),
  status: BOOKING_STATUS,
  source: BOOKING_SOURCE,
  payment_status: PAYMENT_STATUS,
  paid_amount: z.number().min(0),
  special_requests: z.string().max(2000).optional().nullable(),
  internal_notes: z.string().max(2000).optional().nullable(),
  rooms: z.array(bookingRoomInputSchema).min(1, "Pilih minimal 1 kamar").max(20),
});


export const createMultiRoomBooking = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) => createMultiRoomBookingSchema.parse(d))
  .handler(async ({ data, context }) => {
    // Manager membuat booking hanya lewat workflow tervalidasi ini; insert
    // room lines langsung diblokir RLS agar booking lama tidak bisa diubah.
    if (context.staffAccess === "manager") {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      context = { ...context, supabase: supabaseAdmin };
    }
    const nights =
      (Date.parse(`${data.check_out}T00:00:00Z`) - Date.parse(`${data.check_in}T00:00:00Z`)) /
      86_400_000;
    if (!Number.isFinite(nights) || nights < 1) {
      throw new Error("Tanggal check-out harus setelah check-in");
    }

    // Resolve property (single-property assumption used elsewhere)
    // Tabel properties hanya terbaca admin; manager memakai profil aman lewat RPC.
    const { data: propertyRow } = await context.supabase
      .from("properties")
      .select("id")
      .limit(1)
      .maybeSingle();
    const fallbackProfile = propertyRow ? null : await readStaffPropertyProfile(context.supabase);
    const fallbackId = typeof fallbackProfile?.id === "string" ? fallbackProfile.id : null;
    const property = propertyRow ?? (fallbackId ? { id: fallbackId } : null);
    if (!property) throw new Error("Property belum dikonfigurasi");

    // Resolve one canonical guest per normalized phone. The booking dialog
    // may omit guest.id even when this phone already exists in Contacts.
    const resolvedGuest = await resolveOrCreateGuest(context.supabase, {
      preferredGuestId: data.guest.id,
      fullName: data.guest.full_name,
      email: data.guest.email,
      phone: data.guest.phone,
      country: data.guest.country,
      source: "booking",
    });
    const guestId = resolvedGuest.id;

    const { rooms: selectedRooms, roomTypeById, typeMetaById } = await resolveSelectedRooms(
      context.supabase,
      data.rooms,
    );

    // ── Extra bed capacity guard (per tipe kamar) ────────────────────────
    const perTypeReq = new Map<string, { requested: number; rooms: number }>();
    for (const r of selectedRooms) {
      const tid = roomTypeById.get(r.room_id);
      if (!tid) throw new Error(`Kamar ${r.room_id} tidak ditemukan`);
      const cur = perTypeReq.get(tid) ?? { requested: 0, rooms: 0 };
      cur.requested += Number(r.extra_bed_count ?? 0);
      cur.rooms += 1;
      perTypeReq.set(tid, cur);
    }
    for (const [tid, agg] of perTypeReq) {
      const meta = typeMetaById.get(tid);
      if (!meta) continue;
      const maxAllowed = meta.extrabedCap * agg.rooms;
      if (agg.requested > 0 && meta.extrabedCap === 0) {
        throw new Error(`Tipe ${meta.name} tidak mendukung extra bed.`);
      }
      if (agg.requested > maxAllowed) {
        throw new Error(
          `Extra bed ${meta.name} melebihi kapasitas: diminta ${agg.requested}, ` +
            `maksimum ${maxAllowed} (${meta.extrabedCap}/kamar × ${agg.rooms} kamar).`,
        );
      }
    }

    // ── Guest capacity guard (usia policy: anak di bawah 3 thn tidak dihitung) ─
    assertGuestCapacity(
      data.adults,
      data.children,
      data.children_under_5 ?? 0,
      selectedRooms,
      roomTypeById,
      typeMetaById,
    );


    let grandTotal = selectedRooms.reduce(
      (sum, r) =>
        sum +
        Number(r.nightly_rate) * nights +
        Number(r.extra_bed_rate) * Number(r.extra_bed_count) * nights,
      0,
    );
    let finalPaidAmount = data.paid_amount;

    if (data.payment_status === "paid") {
      grandTotal = data.paid_amount;
      finalPaidAmount = data.paid_amount;
    } else if (data.payment_status === "unpaid") {
      finalPaidAmount = 0;
    }

    // Cegah bentrok kamar sebelum insert (pesan ramah, bukan error constraint DB).
    const { assertRoomsFree } = await import("@/admin/lib/room-conflict");
    await assertRoomsFree(context.supabase, {
      roomIds: selectedRooms.map((r) => r.room_id),
      checkIn: data.check_in,
      checkOut: data.check_out,
    });

    // 1 booking header covers every room in this reservation.
    const { data: booking, error: bookErr } = await context.supabase

      .from("bookings")
      .insert({
        property_id: property.id,
        guest_id: guestId,
        check_in: data.check_in,
        check_out: data.check_out,
        nights: Math.round(nights),
        adults: data.adults,
        children: data.children,
        total_amount: grandTotal,
        status: data.status,
        source: data.source,
        payment_status: data.payment_status,
        paid_amount: finalPaidAmount,
        special_requests: data.special_requests || null,
        internal_notes: data.internal_notes || null,
        expires_at: computeBookingExpiryIso(),
      })
      .select("id, reference_code")
      .single();
    if (bookErr || !booking) throw bookErr ?? new Error("Gagal membuat booking");

    // One booking_rooms row per room.
    const roomInserts = selectedRooms.map((r) => {
      const room_type_id = roomTypeById.get(r.room_id);
      if (!room_type_id) throw new Error(`Kamar ${r.room_id} tidak ditemukan`);
      return {
        booking_id: booking.id,
        room_id: r.room_id,
        room_type_id,
        nightly_rate: r.nightly_rate,
        extra_bed_count: r.extra_bed_count ?? 0,
        extra_bed_rate: r.extra_bed_rate ?? 0,
      };
    });
    const { error: brErr } = await context.supabase.from("booking_rooms").insert(roomInserts);
    if (brErr) throw brErr;

    // Tunggu kirim invoice di request ini. `void` terputus di Workers setelah
    // response, sehingga baris invoices tidak pernah tertulis. Timeout ~9s;
    // kegagalan invoice tidak membatalkan booking.
    const invoice = await awaitInvoiceNotification({
      supabase: context.supabase,
      bookingId: booking.id,
      skipWhatsApp: false,
    });

    // Alert staf di request ini. runDeferred/waitUntil terputus di Workers
    // sehingga tidak ada baris log. Timeout tidak membatalkan booking.
    const { awaitNotifyNewBooking } = await import("@/services/manager-notifier.service");
    await awaitNotifyNewBooking(context.supabase, booking.id);

    return { guest_id: guestId, booking, nights, grand_total: grandTotal, invoice };
  });

const updateBookingFullSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/),
  guest: z.object({
    id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/),
    full_name: z.string().trim().min(1).max(120),
    email: z.string().trim().max(200).optional().nullable(),
    phone: z.string().trim().max(40).optional().nullable(),
    country: z.string().trim().max(60).optional().nullable(),
  }),
  check_in: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  check_out: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  children_under_5: z.number().int().min(0).max(20).optional().default(0),
  status: BOOKING_STATUS,
  source: BOOKING_SOURCE,
  payment_status: PAYMENT_STATUS,
  paid_amount: z.number().min(0),
  special_requests: z.string().max(2000).optional().nullable(),
  internal_notes: z.string().max(2000).optional().nullable(),
  rooms: z.array(bookingRoomInputSchema).min(1, "Pilih minimal 1 kamar").max(20),
});

export const updateBookingFull = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) => updateBookingFullSchema.parse(d))
  .handler(async ({ data, context }) => {
    // Snapshot sebelum mutasi untuk diff alert booking_updated.
    const { snapshotBookingForDiff, notifyBookingUpdated } = await import(
      "@/services/manager-notifier.service"
    );
    const beforeSnap = await snapshotBookingForDiff(context.supabase, data.id);
    // Status pembayaran sebelum disimpan — untuk pemberitahuan transisi ke tamu.
    const { data: beforePay } = await (context.supabase as any)
      .from("bookings")
      .select("payment_status, paid_amount")
      .eq("id", data.id)
      .maybeSingle();

    // Manager mengedit data operasional; tarif tetap berasal dari data tepercaya.
    const managerOnly = context.staffAccess === "manager";
    let managerStoredTotal: number | null = null;
    if (managerOnly) {
      const { data: current } = await db(context.supabase)
        .from("bookings")
        .select(
          "check_in, check_out, adults, children, status, source, total_amount, booking_rooms(room_id, nightly_rate, extra_bed_count, extra_bed_rate)",
        )
        .eq("id", data.id)
        .maybeSingle();
      if (!current) throw new Error("Booking tidak ditemukan");
      const row = current as Record<string, unknown>;
      const currentRooms = (Array.isArray(row.booking_rooms) ? row.booking_rooms : []) as Record<string, unknown>[];
      const violation = findManagerEditViolation(
        {
          check_in: String(row.check_in),
          check_out: String(row.check_out),
          adults: Number(row.adults ?? 0),
          children: Number(row.children ?? 0),
          status: String(row.status),
          source: String(row.source),
          rooms: currentRooms.map((r) => ({
            room_id: String(r.room_id),
            nightly_rate: Number(r.nightly_rate ?? 0),
            extra_bed_count: Number(r.extra_bed_count ?? 0),
            extra_bed_rate: Number(r.extra_bed_rate ?? 0),
          })),
        },
        {
          check_in: data.check_in,
          check_out: data.check_out,
          adults: data.adults,
          children: data.children,
          status: data.status,
          source: data.source,
          rooms: data.rooms.map((r) => ({
            room_id: r.room_id,
            nightly_rate: Number(r.nightly_rate ?? 0),
            extra_bed_count: Number(r.extra_bed_count ?? 0),
            extra_bed_rate: Number(r.extra_bed_rate ?? 0),
          })),
        },
      );
      if (violation) throw new Error(violation);
      const { data: catalogRows, error: catalogError } = await context.supabase
        .from("rooms").select("id, room_types(base_rate, extrabed_rate)");
      if (catalogError) throw catalogError;
      const storedRooms = currentRooms.map((r) => ({
        room_id: String(r.room_id), nightly_rate: Number(r.nightly_rate ?? 0),
        extra_bed_count: Number(r.extra_bed_count ?? 0), extra_bed_rate: Number(r.extra_bed_rate ?? 0),
      }));
      const catalog = (catalogRows ?? []).map((r) => {
        const rt = Array.isArray(r.room_types) ? r.room_types[0] : r.room_types;
        return { room_id: r.id, nightly_rate: Number(rt?.base_rate ?? 0),
          extra_bed_count: 0, extra_bed_rate: Number(rt?.extrabed_rate ?? 0) };
      });
      data = { ...data, rooms: resolveManagerEditRooms(data.rooms, storedRooms, catalog) };
      const sameRooms = data.rooms.length === storedRooms.length
        && data.rooms.every((r) => storedRooms.some((stored) => stored.room_id === r.room_id));
      const storedTotal = Number(row.total_amount);
      if (sameRooms && data.check_in === row.check_in && data.check_out === row.check_out && Number.isFinite(storedTotal)) {
        managerStoredTotal = storedTotal;
      }
    }

    const nights =
      (Date.parse(`${data.check_out}T00:00:00Z`) - Date.parse(`${data.check_in}T00:00:00Z`)) /
      86_400_000;
    if (!Number.isFinite(nights) || nights < 1) {
      throw new Error("Tanggal check-out harus setelah check-in");
    }

    const { rooms: selectedRooms, roomTypeById, typeMetaById } = await resolveSelectedRooms(
      context.supabase,
      data.rooms,
    );

    let total_amount = selectedRooms.reduce(
      (s, r) =>
        s +
        Number(r.nightly_rate) * nights +
        Number(r.extra_bed_rate ?? 0) * Number(r.extra_bed_count ?? 0) * nights,
      0,
    );
    // Total TIDAK lagi ditimpa paid_amount (dulu status "paid" → total=paid).
    // Total hanya berubah bila harga kamar diedit; status mengikuti kumulatif.
    const { resolveEditedPaymentTotals } = await import("@/services/payment-totals");
    const totals = resolveEditedPaymentTotals({
      computedTotal: managerStoredTotal ?? total_amount,
      status: data.payment_status,
      paidAmount: data.paid_amount,
    });
    total_amount = totals.total;
    const final_paid_amount = totals.paid;
    data = { ...data, payment_status: totals.status as typeof data.payment_status };

    // Gunakan kontak kanonis bila nomor telepon sudah terdaftar pada tamu lain.
    // Ini mencegah pelanggaran indeks unik phone_normalized saat booking diedit.
    const resolvedGuest = await resolveOrCreateGuest(context.supabase, {
      preferredGuestId: data.guest.id,
      fullName: data.guest.full_name,
      email: data.guest.email,
      phone: data.guest.phone,
      country: data.guest.country,
      source: "booking",
    });

    // ── Extra bed capacity guard ─────────────────────────────────────────
    const perTypeReq = new Map<string, { requested: number; rooms: number }>();
    for (const r of selectedRooms) {
      const tid = roomTypeById.get(r.room_id);
      if (!tid) throw new Error(`Kamar ${r.room_id} tidak ditemukan`);
      const cur = perTypeReq.get(tid) ?? { requested: 0, rooms: 0 };
      cur.requested += Number(r.extra_bed_count ?? 0);
      cur.rooms += 1;
      perTypeReq.set(tid, cur);
    }
    for (const [tid, agg] of perTypeReq) {
      const meta = typeMetaById.get(tid);
      if (!meta) continue;
      const maxAllowed = meta.extrabedCap * agg.rooms;
      if (agg.requested > 0 && meta.extrabedCap === 0) {
        throw new Error(`Tipe ${meta.name} tidak mendukung extra bed.`);
      }
      if (agg.requested > maxAllowed) {
        throw new Error(
          `Extra bed ${meta.name} melebihi kapasitas: diminta ${agg.requested}, ` +
            `maksimum ${maxAllowed} (${meta.extrabedCap}/kamar × ${agg.rooms} kamar).`,
        );
      }
    }

    // ── Guest capacity guard (usia policy: anak di bawah 3 thn tidak dihitung) ─
    assertGuestCapacity(
      data.adults,
      data.children,
      data.children_under_5 ?? 0,
      selectedRooms,
      roomTypeById,
      typeMetaById,
    );


    // Snapshot extra bed totals BEFORE mutation to detect changes for WA notify.
    const { data: beforeBrs } = await context.supabase
      .from("booking_rooms")
      .select("extra_bed_count")
      .eq("booking_id", data.id);
    const beforeExtraBedTotal = ((beforeBrs as any[]) ?? []).reduce(
      (s: number, r: any) => s + Number(r?.extra_bed_count ?? 0),
      0,
    );
    const afterExtraBedTotal = selectedRooms.reduce(
      (s, r) => s + Number(r.extra_bed_count ?? 0),
      0,
    );

    // Cegah bentrok kamar (kecuali dengan booking ini sendiri).
    const { assertRoomsFree } = await import("@/admin/lib/room-conflict");
    await assertRoomsFree(context.supabase, {
      roomIds: selectedRooms.map((r) => r.room_id),
      checkIn: data.check_in,
      checkOut: data.check_out,
      excludeBookingId: data.id,
    });

    if (managerOnly) {
      // RPC menyimpan atomik dan memeriksa ulang role, tarif, kapasitas, dan bentrok.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: saved, error: saveError } = await supabaseAdmin.rpc("manager_edit_booking", {
        p_actor: context.userId,
        p_edit: { ...data, guest_id: resolvedGuest.id },
      });
      if (saveError) throw saveError;
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("Gagal menyimpan booking.");
      total_amount = Number(saved["total"]);
      data = { ...data, payment_status: String(saved["status"]) as typeof data.payment_status };
    } else {
    const patch = {
      guest_id: resolvedGuest.id,
      check_in: data.check_in,
      check_out: data.check_out,
      adults: data.adults,
      children: data.children,
      status: data.status,
      source: data.source,
      payment_status: data.payment_status,
      paid_amount: final_paid_amount,
      special_requests: data.special_requests ?? null,
      internal_notes: data.internal_notes ?? null,
      total_amount,
      nights,
    };
    const { error: bErr } = await context.supabase
      .from("bookings")
      .update(patch as never)
      .eq("id", data.id);
    if (bErr) throw bErr;

    // Admin/staff mempertahankan alur penggantian kamar yang ada.
    const { error: delErr } = await context.supabase
      .from("booking_rooms")
      .delete()
      .eq("booking_id", data.id);
    if (delErr) throw delErr;

    const roomInserts = selectedRooms.map((r) => {
      const room_type_id = roomTypeById.get(r.room_id);
      if (!room_type_id) throw new Error(`Kamar ${r.room_id} tidak ditemukan`);
      return {
        booking_id: data.id,
        room_id: r.room_id,
        room_type_id,
        nightly_rate: r.nightly_rate,
        extra_bed_count: r.extra_bed_count ?? 0,
        extra_bed_rate: r.extra_bed_rate ?? 0,
      };
    });
    const { error: insErr } = await context.supabase.from("booking_rooms").insert(roomInserts);
    if (insErr) throw insErr;
    }

    // Sinkronkan snapshot invoice dengan status pembayaran terbaru. DITUNGGU
    // (dengan batas waktu): `void ...` terputus di Cloudflare Workers sehingga
    // snapshot tetap "unpaid" (PG-EC83T, 8 Nov 2026 19.11 WIB).
    const { awaitInvoiceNotification } = await import("@/services/invoice-dispatch");
    const snapshotSync = await awaitInvoiceNotification({
      supabase: context.supabase,
      bookingId: data.id,
      skipWhatsApp: true,
    });
    if (snapshotSync.status === "failed") {
      console.warn("[bookings] invoice snapshot sync failed (non-fatal):", snapshotSync.reason);
    }

    // Kabari tamu bila staf baru saja memverifikasi pembayaran (unpaid→DP/lunas,
    // atau nominal bertambah). Dikirim SETELAH data tersimpan; sekali per
    // (booking, status, nominal). Tidak pernah membatalkan simpan.
    let paymentNotice: { status: string; reason?: string } = { status: "skipped", reason: "tidak ada perubahan" };
    if (beforePay && (beforePay.payment_status !== data.payment_status || Number(beforePay.paid_amount ?? 0) !== Number(final_paid_amount ?? 0))) {
      const { notifyPaymentStatusChange } = await import("@/services/payment-status-notice");
      paymentNotice = await notifyPaymentStatusChange({
        supabase: context.supabase,
        bookingId: data.id,
        before: { payment_status: beforePay.payment_status, paid_amount: beforePay.paid_amount },
      });
      if (paymentNotice.status === "failed") {
        console.warn("[bookings] payment status notice failed:", paymentNotice.reason);
      }
    }

    // Alert ke manager bila tanggal / jumlah tamu / kamar berubah.
    const { runDeferred } = await import("@/lib/cf-context");
    runDeferred("updateBookingFull.notifyBookingUpdated", async () => {
      const afterSnap = await snapshotBookingForDiff(context.supabase, data.id);
      await notifyBookingUpdated(context.supabase, data.id, beforeSnap, afterSnap, "Admin");
    });

    // Kirim ringkasan WhatsApp ke tamu bila konfigurasi extra bed berubah.
    if (beforeExtraBedTotal !== afterExtraBedTotal) {
      runDeferred("updateBookingFull.extraBedSummary", async () => {
        const { sendExtraBedUpdateSummary } = await import(
          "@/services/invoice-notification.service"
        );
        await sendExtraBedUpdateSummary({
          supabase: context.supabase,
          bookingId: data.id,
          changedBy: "Admin",
        });
      });
    }

    return { ok: true, total_amount, nights, invoice_snapshot: snapshotSync.status, payment_notice: paymentNotice };
  });

/**
 * Regenerate the invoice PDF and send it via WhatsApp.
 * Called explicitly by admin (e.g. "Kirim Ulang Invoice" button).
 */
export const resendInvoice = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) => z.object({ bookingId: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const result = await generateAndSendInvoiceNotification({
      supabase: context.supabase,
      bookingId: data.bookingId,
      skipWhatsApp: false,
      force: true,
    });

    if (!result.ok && !result.pdf_url) {
      throw new Error(result.error ?? "Gagal generate invoice");
    }
    return {
      ok: result.ok,
      pdf_url: result.pdf_url,
      wa_sent: result.wa_sent,
      error: result.wa_sent ? null : result.error,
    };
  });

export const listRoomTypes = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .handler(async ({ context }) => {
    const columns =
      "id, name, slug, description, bed_type, bed_size, floor_info, size_sqm, capacity, bedrooms, bathrooms, extrabed_capacity, extrabed_rate, base_rate, amenities, hero_image_url, images, seo_h1, seo_title, meta_description";
    const { data, error } = await queryWithOptionalRoomLayout(columns, (cols) =>
      selectColumns(db(context.supabase).from("room_types"), cols).order("name"),
    );
    if (error) throw error;
    return { roomTypes: (data ?? []) as ListedRoomType[] };
  });

type ListedRoomType = {
  id: string;
  name: string;
  slug?: string | null;
  description?: string | null;
  bed_type?: string | null;
  bed_size?: string | null;
  floor_info?: string | null;
  size_sqm?: number | null;
  capacity?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  extrabed_capacity?: number | null;
  extrabed_rate?: number | null;
  base_rate?: number | null;
  amenities?: string[] | null;
  hero_image_url?: string | null;
  images?: string[] | null;
  seo_h1?: string | null;
  seo_title?: string | null;
  meta_description?: string | null;
};

const ROOM_STATUS = z.enum(["clean", "dirty", "maintenance", "out_of_order"]);

const roomInputSchema = z.object({
  room_type_id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/),
  number: z.string().trim().min(1, "Nomor kamar wajib diisi").max(20),
  status: ROOM_STATUS,
  notes: z.string().max(500).optional().nullable(),
});

export const createRoom = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => roomInputSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("rooms")
      .insert({
        room_type_id: data.room_type_id,
        number: data.number,
        status: data.status,
        notes: data.notes ?? null,
      })
      .select("id")
      .single();
    if (error) {
      // 23505 = unique_violation (room_type_id, number) UNIQUE constraint
      if ((error as { code?: string }).code === "23505") {
        throw new Error(`Nomor kamar "${data.number}" sudah ada untuk tipe ini.`);
      }
      throw error;
    }
    return { id: row?.id };
  });

export const updateRoom = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => roomInputSchema.extend({ id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("rooms")
      .update({
        room_type_id: data.room_type_id,
        number: data.number,
        status: data.status,
        notes: data.notes ?? null,
      })
      .eq("id", data.id);
    if (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new Error(`Nomor kamar "${data.number}" sudah ada untuk tipe ini.`);
      }
      throw error;
    }
    return { ok: true };
  });

/** Shared editable fields of a room type (used by create + update). */
const roomTypeFieldsSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(140)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug hanya boleh huruf kecil, angka, dan tanda hubung"),
  description: z.string().max(2000).nullable().optional(),
  bed_type: z.string().max(60).nullable().optional(),
  bed_size: z.string().max(60).nullable().optional(),
  floor_info: z.string().max(120).nullable().optional(),
  size_sqm: z.number().int().min(0).max(10000).nullable().optional(),
  bedrooms: z.number().int().min(1).max(20).default(1),
  bathrooms: z.number().int().min(1).max(20).default(1),
  capacity: z.number().int().min(1).max(20),
  extrabed_capacity: z.number().int().min(0).max(10).default(0),
  extrabed_rate: z.number().min(0).max(100_000_000).default(0),
  base_rate: z.number().min(0).max(100_000_000),
  amenities: z.array(z.string().min(1).max(60)).max(40).nullable().optional(),
  hero_image_url: z.string().url().max(500).nullable().optional().or(z.literal("")),
  images: z.array(z.string().url().max(500)).max(30).nullable().optional(),
  seo_h1: z.string().max(160).nullable().optional(),
  seo_title: z.string().max(120).nullable().optional(),
  meta_description: z.string().max(220).nullable().optional(),
});

type RoomTypeWriteRow = ReturnType<typeof roomTypeRow>;

/**
 * Tulis tipe kamar. Bila kolom bedrooms/bathrooms belum ada, ulangi
 * tanpa kedua field itu supaya edit lain tetap tersimpan.
 */
async function writeRoomType(
  run: (row: RoomTypeWriteRow | Omit<RoomTypeWriteRow, "bedrooms" | "bathrooms">) => PromiseLike<{
    data: { id?: string } | null;
    error: { message?: string; code?: string; details?: string; hint?: string } | null;
  }>,
  row: RoomTypeWriteRow,
): Promise<{ id?: string; layoutSaved: boolean }> {
  const first = await run(row);
  if (!first.error) return { id: first.data?.id, layoutSaved: true };
  if (!isMissingRoomLayoutColumnError(first.error)) throw first.error;
  const second = await run(omitRoomLayoutFields(row));
  if (second.error) throw second.error;
  return { id: second.data?.id, layoutSaved: false };
}

/** Map a validated room-type payload to a DB row patch. */
function roomTypeRow(d: z.infer<typeof roomTypeFieldsSchema>) {
  return {
    name: d.name,
    slug: d.slug,
    description: d.description ?? null,
    bed_type: d.bed_type ?? null,
    bed_size: d.bed_size ?? null,
    floor_info: d.floor_info ?? null,
    size_sqm: d.size_sqm ?? null,
    bedrooms: d.bedrooms,
    bathrooms: d.bathrooms,
    capacity: d.capacity,
    extrabed_capacity: d.extrabed_capacity,
    extrabed_rate: d.extrabed_rate,
    base_rate: d.base_rate,
    amenities: d.amenities ?? [],
    images: d.images ?? [],
    // The first gallery image is the cover; keep hero_image_url synced.
    hero_image_url: d.images?.[0] ?? (d.hero_image_url || null),
    seo_h1: d.seo_h1?.trim() || null,
    seo_title: d.seo_title?.trim() || null,
    meta_description: d.meta_description?.trim() || null,
  };
}

export const createRoomType = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => roomTypeFieldsSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { data: property, error: propErr } = await context.supabase
      .from("properties")
      .select("id")
      .limit(1)
      .single();
    if (propErr || !property) throw new Error("Property belum dikonfigurasi");

    try {
      return await writeRoomType(
        (row) =>
          db(context.supabase)
            .from("room_types")
            .insert({ property_id: property.id, ...row })
            .select("id")
            .single(),
        roomTypeRow(data),
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new Error(`Slug "${data.slug}" sudah dipakai tipe kamar lain.`);
      }
      throw error;
    }
  });

export const updateRoomType = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => roomTypeFieldsSchema.extend({ id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const { id, ...fields } = data;
    try {
      const saved = await writeRoomType(
        (row) => db(context.supabase).from("room_types").update(row).eq("id", id),
        roomTypeRow(fields),
      );
      return { ok: true, layoutSaved: saved.layoutSaved };
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new Error(`Slug "${data.slug}" sudah dipakai tipe kamar lain.`);
      }
      throw error;
    }
  });

/** List the room numbers belonging to a room type. */
export const listRoomNumbers = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .inputValidator((d) => z.object({ room_type_id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("rooms")
      .select("number")
      .eq("room_type_id", data.room_type_id)
      .order("number");
    if (error) throw error;
    return { numbers: (rows ?? []).map((r) => r.number as string) };
  });

/**
 * Sync the room numbers of a room type: create the new ones, delete the
 * removed ones. Rooms still referenced by bookings cannot be deleted.
 */
export const setRoomNumbers = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) =>
    z
      .object({
        room_type_id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/),
        numbers: z.array(z.string().trim().min(1).max(20)).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const wanted = [...new Set(data.numbers.map((n) => n.trim()).filter(Boolean))];
    const { data: existing, error: e1 } = await context.supabase
      .from("rooms")
      .select("id, number")
      .eq("room_type_id", data.room_type_id);
    if (e1) throw e1;

    const rows = existing ?? [];
    const have = new Set(rows.map((r) => r.number as string));
    const toAdd = wanted.filter((n) => !have.has(n));
    const toDelete = rows.filter((r) => !wanted.includes(r.number as string));

    if (toAdd.length) {
      const { error } = await context.supabase.from("rooms").insert(
        toAdd.map((number) => ({
          room_type_id: data.room_type_id,
          number,
          status: "clean" as const,
        })),
      );
      if (error) {
        if ((error as { code?: string }).code === "23505") {
          throw new Error("Ada nomor kamar yang sudah dipakai tipe lain.");
        }
        throw error;
      }
    }
    if (toDelete.length) {
      const { error } = await context.supabase
        .from("rooms")
        .delete()
        .in(
          "id",
          toDelete.map((r) => r.id),
        );
      if (error) {
        if ((error as { code?: string }).code === "23503") {
          throw new Error("Sebagian nomor kamar masih dipakai booking dan tidak bisa dihapus.");
        }
        throw error;
      }
    }
    return { ok: true, added: toAdd.length, removed: toDelete.length };
  });

export const deleteRoomType = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    // Refuse if any room still uses this type (the FK cascades, so a
    // silent delete would wipe those rooms — guard explicitly instead).
    const { count: roomCount, error: rErr } = await context.supabase
      .from("rooms")
      .select("id", { count: "exact", head: true })
      .eq("room_type_id", data.id);
    if (rErr) throw rErr;
    if ((roomCount ?? 0) > 0) {
      throw new Error(
        `Tidak bisa hapus: masih ada ${roomCount} kamar bertipe ini. Hapus kamarnya dulu.`,
      );
    }

    // Refuse if any booking references this type.
    const { count: bookingCount, error: bErr } = await context.supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("room_type_id", data.id);
    if (bErr) throw bErr;
    if ((bookingCount ?? 0) > 0) {
      throw new Error(`Tidak bisa hapus: masih ada ${bookingCount} booking bertipe ini.`);
    }

    const { error } = await context.supabase.from("room_types").delete().eq("id", data.id);
    if (error) {
      if ((error as { code?: string }).code === "23503") {
        throw new Error("Tidak bisa hapus: tipe kamar masih direferensikan data lain.");
      }
      throw error;
    }
    return { ok: true };
  });

export const deleteRoom = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ id: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    // Cek apakah masih ada booking (non-cancelled) di kamar ini
    const { count, error: countErr } = await context.supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("room_id", data.id)
      .neq("status", "cancelled");
    if (countErr) throw countErr;
    if ((count ?? 0) > 0) {
      throw new Error(
        `Tidak bisa hapus: kamar masih punya ${count} booking aktif. Batalkan atau pindahkan dulu.`,
      );
    }

    const { error } = await context.supabase.from("rooms").delete().eq("id", data.id);
    if (error) {
      if ((error as { code?: string }).code === "23503") {
        throw new Error("Tidak bisa hapus: kamar masih direferensikan oleh data lain.");
      }
      throw error;
    }
    return { ok: true };
  });