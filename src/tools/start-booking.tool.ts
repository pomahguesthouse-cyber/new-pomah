/**
 * Tool: start_booking_details
 *
 * Hand-off point from the LLM front-office agent to the deterministic booking
 * state machine. The agent calls this once the guest has chosen a room type and
 * dates and wants to proceed. From here on, the state machine (per-phone
 * temporary memory in `wa_booking_states`) drives the name/email/phone steps
 * deterministically — including the name and chat-number confirmations.
 */

import { isDateString, todayWIB } from "@/lib/date";
import { protectStatedGuestCount } from "@/lib/guest-count";
import {
  LARGE_GROUP_STAFF_HANDOFF_LINE,
  largeGroupBlocksAutoBooking,
} from "@/services/wa-autoreply/large-group-availability";
import { formatRoomQuantityLabel, formatStayConfirmQuestion } from "@/ai/state-machine/booking-stay-guard";
import {
  buildBookingSummaryAsync,
  getBookingState,
  updateBookingState,
  type BookingContext,
} from "@/ai/state-machine/booking-machine";
import type { RoomTypeRow } from "@/ai/context-builder";
import type { ToolContext, ToolHandler } from "./types";

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function cappedCount(value: unknown): number | undefined {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.min(8, Math.floor(n));
}

/**
 * Jumlah tamu yang sudah disebut (slot/context) tidak boleh tertimpa default
 * 1 dewasa / 0 anak dari tool. Argumen eksplisit selain default itu tetap menang.
 */
export function resolveStartBookingGuests(
  args: { adults?: unknown; children?: unknown },
  stored?: Record<string, unknown> | null,
  rooms?: Array<{ capacity?: number | null }>,
): { adults?: number; children: number } {
  const argAdults = cappedCount(args.adults);
  const argAdultsValid = argAdults !== undefined && argAdults >= 1 ? argAdults : undefined;
  const childrenGiven = args.children !== undefined && args.children !== null && args.children !== "";
  const argChildren = childrenGiven ? (cappedCount(args.children) ?? 0) : undefined;

  const storedAdultsRaw = cappedCount(stored?.partialAdults) ?? cappedCount(stored?.adults);
  const storedAdults = storedAdultsRaw !== undefined && storedAdultsRaw >= 1 ? storedAdultsRaw : undefined;
  const storedChildren = cappedCount(stored?.partialChildren) ?? cappedCount(stored?.children) ?? 0;

  const argsLookDefault =
    (argAdultsValid === undefined || argAdultsValid === 1) && (argChildren === undefined || argChildren === 0);
  const storedTotal = (storedAdults ?? 0) + storedChildren;
  const argTotal = (argAdultsValid ?? 0) + (argChildren ?? 0);
  const storedHasParty = storedAdults !== undefined || storedChildren >= 1;

  if (storedHasParty && argsLookDefault && storedTotal > argTotal) {
    return { adults: storedAdults, children: storedChildren };
  }
  if (argAdultsValid === undefined && storedHasParty) {
    return { adults: storedAdults, children: Math.max(storedChildren, argChildren ?? 0) };
  }
  const resolved = { adults: argAdultsValid, children: argChildren ?? 0 };
  if (!rooms?.length || resolved.adults === undefined) return resolved;
  const guarded = protectStatedGuestCount(
    resolved,
    { adults: storedAdults, children: storedChildren },
    rooms,
  );
  return {
    adults: guarded.adults,
    children: guarded.children ?? resolved.children,
  };
}

function resolveRoomType(input: string, rooms: RoomTypeRow[]): RoomTypeRow | undefined {
  if (!input) return undefined;
  const s = input.toLowerCase().trim().replace(/^(kamar|room|no\.?)\s+/i, "").replace(/\s+/g, " ");
  
  // 1. Strict exact/priority mapping
  if (s.includes("grand deluxe")) return rooms.find(r => r.name.toLowerCase() === "grand deluxe");
  if (s === "deluxe" || s.includes("kamar deluxe")) return rooms.find(r => r.name.toLowerCase() === "deluxe");
  if (s.includes("single")) return rooms.find(r => r.name.toLowerCase() === "single");
  if (s.includes("family suite") || s.includes("suite 100")) return rooms.find(r => r.name.toLowerCase() === "family suite 100");
  if (s.includes("family room") || s.includes("room 222")) return rooms.find(r => r.name.toLowerCase() === "family room 222");

  // 2. Fallback
  return rooms.find(r => r.name.toLowerCase() === s) ?? 
         rooms.find(r => {
           const n = r.name.toLowerCase();
           if (s === "deluxe" && n.includes("grand")) return false; // Prevent deluxe -> grand deluxe
           return n.includes(s) || s.includes(n);
         });
}

export const startBookingDetails: ToolHandler = async (
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<string> => {
  if (!ctx.phone) {
    return JSON.stringify({ ok: false, error: "Nomor kontak tamu tidak tersedia." });
  }

  const checkIn = isDateString(args.check_in) ? (args.check_in as string) : "";
  let checkOut = isDateString(args.check_out) ? (args.check_out as string) : "";
  // JANGAN default adults=1 saat agent tidak menyebutnya — jumlah tamu adalah
  // slot WAJIB yang harus ditanya ke tamu. Insiden 4 Jul 2026: tamu bilang
  // "untuk 4 orang", tool men-default 1 dewasa, slot dianggap terisi, dan
  // booking nyaris tercipta untuk 1 tamu. Insiden 3 Okt 2026: "4 (1 anak kecil)"
  // sudah tersimpan di slot, lalu tool menimpa jadi 1 dewasa.
  let storedGuests: Record<string, unknown> = {};
  try {
    const existing = await getBookingState(ctx.supabaseAdmin, ctx.phone);
    storedGuests = { ...(existing.context ?? {}), ...(existing.slots ?? {}) };
  } catch (e) {
    console.warn("[startBookingDetails] gagal membaca slot tamu (non-fatal):", e);
  }
  // Alur chat memotong jumlah tamu di 8. Rombongan yang lebih besar jangan
  // dicatat sebagai 8 orang — tawarkan sudah dikirim, staf yang membuat booking.
  if (largeGroupBlocksAutoBooking({ adults: args.adults, children: args.children }, storedGuests)) {
    return JSON.stringify({
      ok: false,
      booking_not_created: true,
      relay_verbatim: true,
      reply_to_guest:
        "Pemesanan untuk rombongan ini belum saya buat otomatis. " + LARGE_GROUP_STAFF_HANDOFF_LINE,
      instruction_to_agent:
        "JANGAN membuat booking dan JANGAN ulangi start_booking_details. Jumlah tamu melebihi batas alur chat.",
    });
  }
  const resolvedGuests = resolveStartBookingGuests(
    { adults: args.adults, children: args.children },
    storedGuests,
    ctx.rooms,
  );
  const adults = resolvedGuests.adults;
  const children = resolvedGuests.children;
  const guestName = str(args.guest_name);

  if (!checkIn) {
    return JSON.stringify({ ok: false, error: "Tanggal check-in belum ditentukan." });
  }
  // Tolak tanggal lampau — kemungkinan tamu salah ketik tahun (mis. "25 Juni 2025").
  const today = todayWIB();
  if (checkIn < today) {
    return JSON.stringify({
      ok: false,
      error: `Tanggal check-in (${checkIn}) sudah lewat. Mohon konfirmasi tanggal yang benar (hari ini ${today} WIB).`,
    });
  }
  // Default to a single night if only one date is provided.
  // Check-out yang kita buat sendiri belum disetujui tamu.
  let synthesizedOneNight = false;
  if (!checkOut) {
    // Tidak ada checkOut sama sekali → default 1 malam
    const d = new Date(checkIn);
    d.setUTCDate(d.getUTCDate() + 1);
    checkOut = d.toISOString().slice(0, 10);
    synthesizedOneNight = true;
  } else if (checkOut < checkIn) {
    // checkOut sebelum checkIn → tidak valid → default 1 malam
    const d = new Date(checkIn);
    d.setUTCDate(d.getUTCDate() + 1);
    checkOut = d.toISOString().slice(0, 10);
    synthesizedOneNight = true;
  } else if (checkOut === checkIn) {
    // Same-day (dayuse) → izinkan, jangan ubah diam-diam
    // State machine akan menampilkan "0 malam / dayuse" di ringkasan
  }

  const context: BookingContext = {
    checkIn,
    checkOut,
    adults,
    children,
    // Nomor WA tamu sudah diketahui dari sesi — isi otomatis agar state machine
    // tidak memintanya lagi. Tamu booking via WhatsApp, tidak masuk akal
    // meminta nomor HP yang sudah kita punya.
    guestPhone: ctx.phone,
  };

  // Dynamic nightly rate passed by the LLM from check_room_availability result.
  // When provided, ALWAYS prefer this over base_rate so the review summary and
  // the invoice show the same number (the pricing engine's authoritative value).
  const dynamicRate =
    typeof args.price_per_night === "number" && args.price_per_night > 0 ? args.price_per_night : null;

  // Compute nights count for totalPrice calculation.
  function calcNights(ci: string, co: string): number {
    const d1 = new Date(ci);
    const d2 = new Date(co);
    const diff = Math.round((d2.getTime() - d1.getTime()) / 86_400_000);
    // Dayuse (ci == co) → 0 malam; pricing dayuse butuh quote khusus.
    return diff > 0 ? diff : 0;
  }

  const roomsArg = args.rooms;
  let roomsDescription = "";

  if (Array.isArray(roomsArg) && roomsArg.length > 0) {
    const parsedRooms = [];
    for (const item of roomsArg) {
      const rName = str(item.room_type).toLowerCase();
      const qty = Math.max(1, Number(item.quantity) || 1);
      if (!rName) continue;

      const cleanName = rName.replace(/^(kamar|room|no\.?)\s+/i, "").trim();
      let rt = resolveRoomType(rName, ctx.rooms);

      if (!rt) {
        // Fallback: Check if cleanName is a physical room number in the DB
        try {
          const { data: physicalRoom } = await (ctx.supabaseAdmin as any)
            .from("rooms")
            .select("room_type_id")
            .eq("number", cleanName.toUpperCase())
            .maybeSingle();

          if (physicalRoom?.room_type_id) {
            rt = ctx.rooms.find((r) => r.id === physicalRoom.room_type_id);
          }
        } catch (dbErr) {
          console.error(`[startBookingDetails] Failed to resolve physical room "${cleanName}":`, dbErr);
        }
      }

      if (!rt) {
        return JSON.stringify({
          ok: false,
          error: `Tipe kamar "${item.room_type}" tidak ditemukan.`,
        });
      }

      parsedRooms.push({
        roomTypeId: rt.id,
        roomTypeName: rt.name,
        quantity: qty,
        // Per-room price_per_night (from rooms array item) takes priority;
        // then top-level dynamic rate; then base_rate fallback.
        pricePerNight:
          (typeof item.price_per_night === "number" && item.price_per_night > 0 ? item.price_per_night : null) ??
          dynamicRate ??
          Number(rt.base_rate ?? 0),
      });
    }

    if (parsedRooms.length === 0) {
      return JSON.stringify({ ok: false, error: "Tipe kamar belum dipilih." });
    }

    context.rooms = parsedRooms;
    // Set fallback scalar variables from first room.
    context.roomId = parsedRooms[0].roomTypeId;
    context.roomName = parsedRooms.map((r) => formatRoomQuantityLabel(r.quantity, r.roomTypeName)).join(", ");
    context.pricePerNight = parsedRooms[0].pricePerNight;
    roomsDescription = context.roomName;
    // Compute total: sum(rate × qty × nights) across all room items.
    const nights = calcNights(checkIn, checkOut);
    context.totalPrice = parsedRooms.reduce((sum, r) => sum + r.pricePerNight * r.quantity * nights, 0);
  } else {
    const roomTypeName = str(args.room_type).toLowerCase();
    if (!roomTypeName) {
      return JSON.stringify({ ok: false, error: "Tipe kamar belum dipilih." });
    }

    const cleanTypeName = roomTypeName.replace(/^(kamar|room|no\.?)\s+/i, "").trim();
    let rt = resolveRoomType(roomTypeName, ctx.rooms);

    if (!rt) {
      // Fallback: Check if cleanTypeName is a physical room number in the DB
      try {
        const { data: physicalRoom } = await (ctx.supabaseAdmin as any)
          .from("rooms")
          .select("room_type_id")
          .eq("number", cleanTypeName.toUpperCase())
          .maybeSingle();

        if (physicalRoom?.room_type_id) {
          rt = ctx.rooms.find((r) => r.id === physicalRoom.room_type_id);
        }
      } catch (dbErr) {
        console.error(`[startBookingDetails] Failed to resolve physical room "${cleanTypeName}":`, dbErr);
      }
    }

    if (!rt) {
      return JSON.stringify({
        ok: false,
        error: `Tipe kamar "${str(args.room_type)}" tidak ditemukan.`,
      });
    }

    context.roomId = rt.id;
    context.roomName = rt.name;
    // Use dynamic rate from availability result when provided; fall back to base_rate.
    context.pricePerNight = dynamicRate ?? Number(rt.base_rate ?? 0);
    context.rooms = [
      {
        roomTypeId: rt.id,
        roomTypeName: rt.name,
        quantity: 1,
        pricePerNight: context.pricePerNight,
      },
    ];
    // Persist total so summary and invoice are always consistent.
    const nights = calcNights(checkIn, checkOut);
    context.totalPrice = context.pricePerNight * nights;
    roomsDescription = rt.name;
  }

  ctx.lastDates = { checkIn, checkOut };

  const oneNight = (() => {
    const d = new Date(`${checkIn}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return checkOut === d.toISOString().slice(0, 10);
  })();
  const storedAssumption =
    storedGuests.checkoutAssumed === true || storedGuests.checkout_assumed === true;
  const datesAlreadyConfirmed = storedGuests.datesConfirmed === true;
  // Check-out yang baru kita susun sendiri selalu ditanyakan, meski state
  // lama sempat menandai tanggal lain sebagai sudah dikonfirmasi.
  if (oneNight && (synthesizedOneNight || (storedAssumption && !datesAlreadyConfirmed))) {
    context.checkoutAssumed = true;
    context.datesConfirmed = false;
  } else {
    context.checkoutAssumed = false;
    context.datesConfirmed = true;
  }

  // Masuk ke state machine. Jika slot wajib sudah lengkap, langsung tampilkan
  // ringkasan final dan simpan state CONFIRMING_BOOKING. Ini mencegah jawaban
  // "ya" berikutnya jatuh kembali ke agent/tool loop dan mengulang prompt.
  let message: string;
  const hasCompleteRequiredSlots =
    guestName.length >= 2 &&
    !!context.checkIn &&
    !!context.checkOut &&
    !!context.roomName &&
    (context.adults ?? 0) >= 1;

  if (hasCompleteRequiredSlots && context.checkoutAssumed && context.datesConfirmed !== true) {
    context.guestName = guestName;
    await updateBookingState(ctx.supabaseAdmin, ctx.phone, "CONFIRMING_BOOKING", context);
    return JSON.stringify({
      ok: true,
      relay_verbatim: true,
      message: formatStayConfirmQuestion(checkIn, checkOut),
    });
  }

  if (hasCompleteRequiredSlots) {
    context.guestName = guestName;
    await updateBookingState(ctx.supabaseAdmin, ctx.phone, "CONFIRMING_BOOKING", context);
    const summary = await buildBookingSummaryAsync(ctx, context);
    return JSON.stringify({
      ok: true,
      relay_verbatim: true,
      message:
        summary.reply ??
        `Baik, data booking ${roomsDescription} sudah saya catat atas nama "${guestName}". ` +
          `Balas "Ya" atau "Lanjut" untuk konfirmasi booking.`,
    });
  }

  if (guestName.length >= 2) {
    context.guestName = guestName;
    message =
      `Baik, data booking ${roomsDescription} sudah saya catat atas nama "${guestName}". ` +
      `Mohon lengkapi jumlah tamu untuk melanjutkan pemesanan.`;
  } else {
    message = `Baik Kak, kami proses pemesanan kamar ${roomsDescription} ya. Boleh dibantu nama lengkap Kakak? Bisa sekaligus dengan nomor HP, contoh: "atas nama: Budi, nomor: 08123456789".`;
  }

  await updateBookingState(ctx.supabaseAdmin, ctx.phone, "COLLECTING_DATA", context);

  // The orchestrator's state machine will own every subsequent message. Tell the
  // agent to relay `message` to the guest verbatim for this transition turn.
  return JSON.stringify({ ok: true, relay_verbatim: true, message });
};
