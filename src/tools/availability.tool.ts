/**
 * Tool: check_room_availability
 *
 * Queries real-time room availability from the database AND resolves
 * the dynamic nightly rate via `daily-rate.service`. Returns a structured
 * JSON payload the LLM formats into a human-readable reply.
 *
 * Rate semantics (per night):
 *   • If `room_daily_rates` has a row for (room_type_id, date) → pakai.
 *   • Else → fallback ke `room_types.base_rate`.
 *
 * Stop-sell semantics:
 *   • Any night with `stop_sell=true` di rentang menginap → tipe kamar itu
 *     ditandai `tidak_tersedia: true` + alasan netral untuk tamu. Output
 *     juga menyertakan `stop_sell_dates` (machine-readable) agar Front
 *     Office Agent / state machine bisa menolak lanjut.
 *
 * Output JSON tetap **additive** — field lama (harga_per_malam, kamar_tersedia,
 * dst.) dipertahankan agar prompt agen yang sudah ada tetap bekerja.
 */

import { isDateString, nextDay, fmtDateID, todayWIB } from "@/lib/date";
import { soldOutReplyWithWaitlist } from "@/services/guest-retention.service";
// Parser tanggal Indonesia dipakai bersama dengan jalur WhatsApp & state
// machine (audit 7 Agu 2026 — B6). Sebelumnya file ini punya ID_MONTHS +
// coerceDate sendiri yang TIDAK menaikkan tahun untuk bulan yang sudah lewat
// ("3 Januari" → 3 Jan tahun ini = tanggal lampau, B2) dan tidak memvalidasi
// tanggal nyata ("31 Februari" diteruskan mentah ke Postgres).
import { formatStayEcho, makeIsoDate, nowForStayParsing, resolveIdDate, resolveRelativeDayRange } from "@/lib/id-date";
import {
  getDailyRatesForRange,
  resolveRoomNightlyRates,
} from "@/services/pricing/daily-rate.service";
import type { ToolContext, ToolHandler } from "./types";
import { formatOptionalExtraBedOffer } from "@/ai/state-machine/extra-bed-parser";
import { MAX_STATED_PARTY } from "@/lib/guest-party";
import { formatAvailabilityForGuestCount } from "@/services/wa-autoreply/availability-formatters";
import {
  partyExceedsBookingFlow,
  partyExceedsLargestRoom,
  withLargeGroupHandoff,
} from "@/services/wa-autoreply/large-group-availability";

interface AvailabilityRow {
  room_type_id: string;
  total:        number;
  taken:        number;
  available:    number;
}

type CombinationRoomOption = {
  room_type_id: string;
  nama: string;
  jumlah_kamar_tersedia: number;
  kapasitas_tamu: number;
  kapasitas_extra_bed: number;
  tarif_extra_bed_per_malam: number;
  harga_per_malam: number;
};

type CombinationRoomPick = {
  room_type_id: string;
  nama: string;
  jumlah_kamar: number;
  kapasitas_standar: number;
  kapasitas_maksimal: number;
  // Kapasitas yang benar-benar ditawarkan: standar + extra bed yang dialokasikan & dihargai.
  kapasitas_ditawarkan: number;
  harga_kamar_per_malam: number;
  extra_bed: number;
  tarif_extra_bed_per_malam: number;
  subtotal_per_malam: number;
};

type RoomCombinationRecommendation = {
  label: string;
  alasan: string;
  total_kamar: number;
  total_kapasitas_standar: number;
  // Info internal: kapasitas bila SEMUA slot extra bed dipakai. Jangan dikutip ke tamu.
  total_kapasitas_maksimal: number;
  // Kapasitas sesuai penawaran (standar + extra bed teralokasi).
  total_kapasitas_ditawarkan: number;
  total_extra_bed: number;
  total_per_malam: number;
  kamar: CombinationRoomPick[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRpc = (
  name: string,
  params: Record<string, unknown>,
) => Promise<{ data: unknown; error?: { message?: string } | null }>;

/**
 * Best-effort coerce a date input from the LLM into YYYY-MM-DD.
 * Handles:
 *  - already-correct "YYYY-MM-DD"
 *  - "8 juni 2026", "08 Jun 2026", "8/6/2026", "8-6-2026", "2026/06/08"
 * Returns null if it can't make sense of the value.
 */
function coerceDate(v: unknown, today: string): string | null {
  if (typeof v !== "string") return null;
  const s: string = v.trim().toLowerCase();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // YYYY/MM/DD
  let m = s.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/);
  if (m) {
    const [, y, mo, d] = m;
    return makeIsoDate(Number(d), Number(mo), Number(y));
  }

  // DD/MM/YYYY or DD-MM-YYYY
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const [, d, mo, yRaw] = m;
    const year = yRaw.length === 2 ? Number(`20${yRaw}`) : Number(yRaw);
    return makeIsoDate(Number(d), Number(mo), year);
  }

  const resolved = resolveRelativeDayRange(s, nowForStayParsing(today));
  if (resolved) {
    if (resolved.needsConfirm) return null;
    return resolved.checkIn;
  }

  // "8 juni 2026" / "8 jun" / "8 sepember" (typo ditoleransi resolveIdDate)
  m = s.match(/^(\d{1,2})\s+([a-z]+)\.?\s*(\d{2,4})?$/);
  if (m) {
    const [, d, monthName, yRaw] = m;
    return resolveIdDate(Number(d), monthName, yRaw, today);
  }

  return null;
}

function allocateExtraBeds(
  picks: Array<{ option: CombinationRoomOption; quantity: number }>,
  needed: number,
): { extraBedsById: Map<string, number>; extraBedTotal: number; ok: boolean } {
  const extraBedsById = new Map<string, number>();
  let remaining = needed;
  let extraBedTotal = 0;
  const candidates = picks
    .filter((pick) => pick.quantity > 0 && pick.option.kapasitas_extra_bed > 0)
    .sort((a, b) => a.option.tarif_extra_bed_per_malam - b.option.tarif_extra_bed_per_malam);

  for (const pick of candidates) {
    if (remaining <= 0) break;
    const maxForType = pick.quantity * pick.option.kapasitas_extra_bed;
    const count = Math.min(remaining, maxForType);
    if (count <= 0) continue;
    extraBedsById.set(pick.option.room_type_id, count);
    extraBedTotal += count * pick.option.tarif_extra_bed_per_malam;
    remaining -= count;
  }

  return { extraBedsById, extraBedTotal, ok: remaining <= 0 };
}

export function buildRoomCombinationRecommendations(
  options: CombinationRoomOption[],
  guestCount: number,
): RoomCombinationRecommendation[] {
  if (guestCount <= 0 || options.length === 0) return [];

  const counts = new Array(options.length).fill(0);
  const candidates: RoomCombinationRecommendation[] = [];

  const visit = (index: number) => {
    if (index === options.length) {
      const selected = options
        .map((option, i) => ({ option, quantity: counts[i] }))
        .filter((pick) => pick.quantity > 0);
      if (selected.length === 0) return;

      const totalKamar = selected.reduce((sum, pick) => sum + pick.quantity, 0);
      const totalKapasitasStandar = selected.reduce(
        (sum, pick) => sum + pick.quantity * pick.option.kapasitas_tamu,
        0,
      );
      const totalKapasitasMaksimal = selected.reduce(
        (sum, pick) =>
          sum + pick.quantity * (pick.option.kapasitas_tamu + pick.option.kapasitas_extra_bed),
        0,
      );
      if (totalKapasitasMaksimal < guestCount) return;

      const extraBedNeeded = Math.max(0, guestCount - totalKapasitasStandar);
      const allocation = allocateExtraBeds(selected, extraBedNeeded);
      if (!allocation.ok) return;

      const kamar = selected.map((pick) => {
        const extraBed = allocation.extraBedsById.get(pick.option.room_type_id) ?? 0;
        const hargaKamar = pick.quantity * pick.option.harga_per_malam;
        const hargaExtraBed = extraBed * pick.option.tarif_extra_bed_per_malam;
        return {
          room_type_id: pick.option.room_type_id,
          nama: pick.option.nama,
          jumlah_kamar: pick.quantity,
          kapasitas_standar: pick.quantity * pick.option.kapasitas_tamu,
          kapasitas_maksimal:
            pick.quantity * (pick.option.kapasitas_tamu + pick.option.kapasitas_extra_bed),
          kapasitas_ditawarkan: pick.quantity * pick.option.kapasitas_tamu + extraBed,
          harga_kamar_per_malam: hargaKamar,
          extra_bed: extraBed,
          tarif_extra_bed_per_malam: pick.option.tarif_extra_bed_per_malam,
          subtotal_per_malam: hargaKamar + hargaExtraBed,
        };
      });
      const roomTotal = kamar.reduce((sum, pick) => sum + pick.harga_kamar_per_malam, 0);
      const totalPerMalam = roomTotal + allocation.extraBedTotal;

      candidates.push({
        label: "",
        alasan: "",
        total_kamar: totalKamar,
        total_kapasitas_standar: totalKapasitasStandar,
        total_kapasitas_maksimal: totalKapasitasMaksimal,
        total_kapasitas_ditawarkan: totalKapasitasStandar + extraBedNeeded,
        total_extra_bed: extraBedNeeded,
        total_per_malam: totalPerMalam,
        kamar,
      });
      return;
    }

    const option = options[index];
    for (let quantity = 0; quantity <= option.jumlah_kamar_tersedia; quantity += 1) {
      counts[index] = quantity;
      visit(index + 1);
    }
    counts[index] = 0;
  };

  visit(0);

  const sorted = candidates.sort((a, b) => {
    if (a.total_per_malam !== b.total_per_malam) return a.total_per_malam - b.total_per_malam;
    if (a.total_kamar !== b.total_kamar) return a.total_kamar - b.total_kamar;
    if (a.total_extra_bed !== b.total_extra_bed) return a.total_extra_bed - b.total_extra_bed;
    return a.total_kapasitas_maksimal - b.total_kapasitas_maksimal;
  });

  const unique: RoomCombinationRecommendation[] = [];
  const seen = new Set<string>();
  for (const item of sorted) {
    const key = item.kamar
      .map((room) => `${room.room_type_id}:${room.jumlah_kamar}:${room.extra_bed}`)
      .sort()
      .join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({
      ...item,
      label: unique.length === 0 ? "Rekomendasi hemat" : "Alternatif",
      alasan:
        unique.length === 0
          ? "Total harga per malam paling hemat dari stok yang tersedia."
          : "Alternatif bila Kakak ingin mengurangi penggunaan extra bed atau memilih susunan kamar lain.",
    });
    if (unique.length >= 2) break;
  }

  return unique;
}

export const checkRoomAvailability: ToolHandler = async (
  args: Record<string, unknown>,
  ctx:  ToolContext,
): Promise<string> => {
  // Fallback ke tanggal WIB (bukan UTC) supaya tool & prompt front-office
  // selalu sepakat soal "hari ini" — mencegah selisih 1 hari di sekitar tengah malam.
  const today = (ctx as { today?: string }).today ?? todayWIB();
  const coercedIn  = coerceDate(args.check_in, today);
  const coercedOut = coerceDate(args.check_out, today);

  if (!coercedIn) {
    // Tamu belum menyebut tanggal — jangan tandai sebagai error (LLM bisa
    // salah tafsir jadi "sistem gangguan"). Beri pesan siap-kirim ke tamu.
    return JSON.stringify({
      ok: true,
      need_dates: true,
      // Teks ini final untuk tamu — orkestrator meneruskannya langsung tanpa
      // panggilan LLM kedua (lihat resolveVerbatimRelay).
      relay_verbatim: true,
      reply_to_guest:
        "Boleh tahu untuk tanggal berapa Kakak rencana menginap, dan sampai tanggal berapa ya? 📅",
      instruction_to_agent:
        "Tanggal belum diketahui. Kirim `reply_to_guest` VERBATIM ke tamu. " +
        "JANGAN bilang sistem error/gangguan. Setelah tamu menjawab tanggal, panggil ulang tool ini.",
    });
  }

  const checkIn  = coercedIn;
  let   checkOut = coercedOut ?? nextDay(checkIn);
  if (checkOut <= checkIn) checkOut = nextDay(checkIn);


  // Catat tanggal yang dipakai supaya orchestrator bisa menyimpannya ke slots
  // — turn berikutnya tidak akan kehilangan konteks tanggal.
  ctx.lastDates = { checkIn, checkOut };

  // RPC return shape pre-dates strict types; cast once at the boundary.
  // IMPORTANT: do NOT destructure `.rpc` from the supabase client — the method
  // relies on `this` (it reaches into `this.rest`). Calling it unbound throws
  // "Cannot read properties of undefined (reading 'rest')", which the LLM
  // then surfaces to guests as a "kendala teknis" apology.
  const client = ctx.supabasePublic as unknown as { rpc: AnyRpc };
  const { data: rows, error: availErr } = await client.rpc("room_type_availability_detail", {
    p_check_in:  checkIn,
    p_check_out: checkOut,
  });

  // JANGAN pernah melanjutkan dengan data ketersediaan yang gagal diambil.
  // Audit 7 Agu 2026 (B1): `error` dulu diabaikan, sehingga saat RPC gagal
  // semua tipe kamar kehilangan angka ketersediaan dan formatter menyimpulkan
  // "kamar kami sudah penuh" — tamu ditolak untuk tanggal yang sebenarnya
  // kosong, tanpa log dan tanpa alert.
  if (availErr) {
    console.error(
      `[availability.tool] room_type_availability_detail gagal (${checkIn}..${checkOut}):`,
      availErr,
    );
    return JSON.stringify({
      ok: false,
      availability_unknown: true,
      error: `Gagal mengecek ketersediaan kamar: ${(availErr as { message?: string })?.message ?? availErr}`,
      // Status kamar TIDAK diketahui — justru di sinilah LLM paling berbahaya
      // (cenderung menyimpulkan "penuh"). Teruskan teks ini apa adanya.
      relay_verbatim: true,
      reply_to_guest:
        "Mohon maaf, sistem cek kamar kami sedang lambat 🙏 " +
        "Kami cek terlebih dahulu ya, Kak, lalu segera kami kabari.",
      instruction_to_agent:
        "Pengecekan ketersediaan GAGAL secara teknis — status kamar TIDAK diketahui. " +
        "JANGAN menyimpulkan kamar penuh atau tersedia. Kirim `reply_to_guest` apa adanya.",
    });
  }

  const byId = new Map<string, AvailabilityRow>(
    ((rows ?? []) as AvailabilityRow[]).map((r) => [r.room_type_id, r]),
  );

  // Resolve dynamic nightly rates for ALL room types in one round-trip.
  const roomTypeIds = ctx.rooms.map((r) => r.id);
  const overridesByRoom = await getDailyRatesForRange(
    ctx.supabasePublic,
    roomTypeIds,
    checkIn,
    checkOut,
  );

  const nights = (() => {
    // Cheap nights count without a second pass through listNights.
    let n = 0;
    let cur = checkIn;
    while (cur < checkOut) { n++; cur = nextDay(cur); }
    return n;
  })();

  const adults = Math.max(0, Math.min(MAX_STATED_PARTY, Math.floor(Number(args.adults) || 0)));
  const children = Math.max(0, Math.min(MAX_STATED_PARTY, Math.floor(Number(args.children) || 0)));
  const guestCount = adults + children;

  const kamarBase = ctx.rooms.map((r) => {
    const d       = byId.get(r.id);
    const resolved = resolveRoomNightlyRates(
      r,
      checkIn,
      checkOut,
      overridesByRoom.get(r.id),
    );

    const blockedByStopSell = resolved.has_stop_sell;
    const baseAvailable     = d ? d.available : null;
    const availableEffective = blockedByStopSell ? 0 : baseAvailable;
    const kapasitasDefault = Math.max(1, Number(r.capacity ?? 1) || 1);
    const kapasitasExtraBed = Math.max(0, Number(r.extrabed_capacity ?? 0) || 0);
    const kapasitasMaksimal = kapasitasDefault + kapasitasExtraBed;
    const kebutuhanExtraBed = guestCount > kapasitasDefault
      ? Math.max(0, guestCount - kapasitasDefault)
      : 0;
    const melewatiKapasitas = guestCount > 0 && guestCount > kapasitasMaksimal;
    const extraBedDibutuhkan = melewatiKapasitas
      ? kebutuhanExtraBed
      : Math.min(kebutuhanExtraBed, kapasitasExtraBed);
    // Tarif extra bed juga ikut kalender harga (extrabed_rate per tanggal),
    // fallback room_types.extrabed_rate. Pakai rata-rata per malam menginap.
    const extraBedRate = resolved.nightly.length > 0
      ? Math.round(resolved.nightly.reduce((sum, n) => sum + n.extrabed_rate, 0) / resolved.nightly.length)
      : Number(r.extrabed_rate ?? 0) || 0;
    const catatanExtraBed =
      guestCount > 0 && extraBedDibutuhkan > 0 && !melewatiKapasitas
        ? formatOptionalExtraBedOffer(extraBedDibutuhkan, extraBedRate)
        : undefined;
    const memenuhiKapasitasJumlahTamu = guestCount > 0
      ? !melewatiKapasitas && (availableEffective ?? 0) > 0
      : undefined;

    // Breakdown only when rates differ per night — keeps payloads compact
    // for the common "all base rate" case.
    const uniqueRates = new Set(resolved.nightly.map((n) => n.rate));
    const nightlyBreakdown = uniqueRates.size > 1
      ? resolved.nightly.map((n) => ({
          tanggal: n.date,
          harga:   n.rate,
          sumber:  n.source,
        }))
      : undefined;

    return {
      room_type_id:    r.id,
      nama:            r.name,
      // Per-malam harga: nightly_rate (rate untuk malam pertama). Field
      // lama `harga_per_malam` dipertahankan untuk backward compatibility
      // — sekarang merefleksikan rate aktual malam pertama, bukan base_rate
      // statis. Ini lebih tepat untuk kebutuhan tamu menanyakan harga.
      harga_per_malam: resolved.nightly[0]?.rate ?? Number(r.base_rate ?? 0),
      nightly_rate:    resolved.nightly[0]?.rate ?? Number(r.base_rate ?? 0),
      total_rate:      resolved.total,
      malam:           nights,
      nightly_breakdown: nightlyBreakdown,
      kamar_tersedia:  availableEffective,
      total_kamar:     d ? d.total : null,
      kapasitas_tamu:  kapasitasDefault,
      kapasitas_extra_bed: kapasitasExtraBed,
      tarif_extra_bed_per_malam: extraBedRate,
      catatan_extra_bed: catatanExtraBed,
      kapasitas_maksimal_dengan_extra_bed: kapasitasMaksimal,
      memenuhi_kapasitas_jumlah_tamu: memenuhiKapasitasJumlahTamu,
      // Field lama tetap dipakai oleh formatter/agent. Setelah ada jumlah tamu,
      // nilainya akan dioverride menjadi tipe yang paling pas, bukan semua tipe
      // yang sekadar muat. Ini membuat bot menyarankan Single untuk 1 tamu,
      // Deluxe/Grand Deluxe untuk 2–3 tamu, dan Family untuk rombongan.
      cocok_untuk_jumlah_tamu: memenuhiKapasitasJumlahTamu,
      extra_bed_dibutuhkan: guestCount > 0 ? extraBedDibutuhkan : undefined,
      melewati_kapasitas: guestCount > 0 ? melewatiKapasitas : undefined,
      // Tipe kamar tanpa baris inventaris (tidak ada kamar fisik terdaftar)
      // TIDAK bisa dijual — perlakukan sebagai tidak tersedia, bukan sebagai
      // "belum diatur" yang lalu dikutip mentah ke tamu. Insiden 7 Agu 2026:
      // tamu menerima "kamar yang tersedia belum ada di sistem, saya bantu
      // teruskan ke admin" padahal jawaban yang benar adalah "penuh".
      tidak_tersedia:  blockedByStopSell || baseAvailable === null || baseAvailable <= 0,
      stop_sell_dates: blockedByStopSell ? resolved.stop_sell_dates : undefined,
      alasan: blockedByStopSell
        ? `Kamar ini tidak dijual untuk tanggal ${resolved.stop_sell_dates.map(fmtDateID).join(", ")}.`
        : undefined,
      // Catatan operasional untuk admin — BUKAN untuk dikutip ke tamu.
      catatan_internal: d ? undefined : "inventaris kamar fisik belum diatur di sistem",
    };
  });

  // Tipe kamar tanpa baris inventaris adalah masalah KONFIGURASI, bukan
  // "penuh" biasa — dan sebelumnya senyap. Bunyikan di log supaya admin tahu
  // sebelum tamu yang memberi tahu (insiden 7 Agu 2026).
  const withoutInventory = kamarBase.filter((r) => r.catatan_internal);
  if (withoutInventory.length > 0) {
    console.warn(
      `[availability.tool] ${withoutInventory.length} tipe kamar tanpa kamar fisik terdaftar ` +
        `(${withoutInventory.map((r) => r.nama).join(", ")}) — periksa tabel rooms. ` +
        `Tipe ini dilaporkan tidak tersedia untuk ${checkIn}..${checkOut}.`,
    );
  }

  const roomsThatFitGuestCount = guestCount > 0
    ? kamarBase.filter((r) => r.memenuhi_kapasitas_jumlah_tamu === true)
    : [];

  const bestCapacity = roomsThatFitGuestCount.length > 0
    ? Math.min(...roomsThatFitGuestCount.map((r) => Number(r.kapasitas_maksimal_dengan_extra_bed) || Number.MAX_SAFE_INTEGER))
    : null;

  const recommendedIds = new Set(
    bestCapacity === null
      ? []
      : roomsThatFitGuestCount
          .filter((r) => Number(r.kapasitas_maksimal_dengan_extra_bed) === bestCapacity)
          .map((r) => String(r.room_type_id)),
  );

  const kamar = kamarBase.map((r) => ({
    ...r,
    cocok_untuk_jumlah_tamu: guestCount > 0
      ? recommendedIds.has(String(r.room_type_id))
      : undefined,
    disarankan_untuk_jumlah_tamu: guestCount > 0
      ? recommendedIds.has(String(r.room_type_id))
      : undefined,
  }));

  const rekomendasiTipeKamar = guestCount > 0 && recommendedIds.size > 0
    ? kamar
        .filter((r) => recommendedIds.has(String(r.room_type_id)))
        .map((r) => ({
          room_type_id: r.room_type_id,
          nama: r.nama,
          alasan: `Kapasitas paling pas untuk ${guestCount} tamu dari kamar yang masih tersedia.`,
          kamar_tersedia: r.kamar_tersedia,
          harga_per_malam: r.harga_per_malam,
          kapasitas_maksimal_dengan_extra_bed: r.kapasitas_maksimal_dengan_extra_bed,
          extra_bed_dibutuhkan: r.extra_bed_dibutuhkan,
          catatan_extra_bed: r.catatan_extra_bed,
        }))
    : undefined;

  // Guard agregat: LLM tidak boleh menyimpulkan masih ada opsi lain jika
  // seluruh inventori sudah habis atau kapasitas gabungannya tetap tidak cukup.
  const inventoriTersedia = kamar
    .filter((r) => Number(r.kamar_tersedia ?? 0) > 0 && r.tidak_tersedia !== true)
    .map((r) => {
      const jumlahKamar = Math.max(0, Math.floor(Number(r.kamar_tersedia ?? 0)));
      const kapasitasPerKamar = Math.max(
        1,
        Math.floor(Number(r.kapasitas_maksimal_dengan_extra_bed ?? r.kapasitas_tamu ?? 1)),
      );
      const kapasitasStandarPerKamar = Math.max(
        1,
        Math.floor(Number(r.kapasitas_tamu ?? 1)),
      );
      const kapasitasExtraBedPerKamar = Math.max(
        0,
        Math.floor(Number(r.kapasitas_extra_bed ?? 0)),
      );
      return {
        room_type_id: r.room_type_id,
        nama: r.nama,
        jumlah_kamar: jumlahKamar,
        // Alias lama tetap merepresentasikan kapasitas maksimum agar guard
        // lintas-kamar tetap backward compatible.
        kapasitas_per_kamar: kapasitasPerKamar,
        kapasitas_standar_per_kamar: kapasitasStandarPerKamar,
        kapasitas_extra_bed_per_kamar: kapasitasExtraBedPerKamar,
        kapasitas_maksimal_per_kamar: kapasitasPerKamar,
        kapasitas_standar_total: jumlahKamar * kapasitasStandarPerKamar,
        kapasitas_total: jumlahKamar * kapasitasPerKamar,
        tarif_extra_bed_per_malam: Number(r.tarif_extra_bed_per_malam ?? 0),
        harga_per_malam: r.harga_per_malam,
      };
    });

  const kombinasiKamar = buildRoomCombinationRecommendations(
    kamar
      .filter((r) => Number(r.kamar_tersedia ?? 0) > 0 && r.tidak_tersedia !== true)
      .map((r) => ({
        room_type_id: String(r.room_type_id),
        nama: String(r.nama),
        jumlah_kamar_tersedia: Math.max(0, Math.floor(Number(r.kamar_tersedia ?? 0))),
        kapasitas_tamu: Math.max(1, Math.floor(Number(r.kapasitas_tamu ?? 1))),
        kapasitas_extra_bed: Math.max(0, Math.floor(Number(r.kapasitas_extra_bed ?? 0))),
        tarif_extra_bed_per_malam: Math.max(0, Number(r.tarif_extra_bed_per_malam ?? 0)),
        // Rata-rata per malam dari kalender harga (beda per malam → adil
        // dibandingkan antartipe); fallback ke harga malam pertama.
        harga_per_malam: Math.max(
          0,
          Number(r.malam ?? 0) > 0 && Number(r.total_rate ?? 0) > 0
            ? Math.round(Number(r.total_rate) / Number(r.malam))
            : Number(r.harga_per_malam ?? 0),
        ),
      })),
    guestCount,
  );

  const totalKamarTersedia = inventoriTersedia.reduce(
    (sum, r) => sum + r.jumlah_kamar,
    0,
  );
  const totalKapasitasTersedia = inventoriTersedia.reduce(
    (sum, r) => sum + r.kapasitas_total,
    0,
  );

  const availabilityStatus = totalKamarTersedia === 0
    ? "sold_out"
    : guestCount > 0 && totalKapasitasTersedia < guestCount
      ? "insufficient_capacity"
      : "available";

  const periode = formatStayEcho(checkIn, checkOut);
  const terminalAvailabilityResult = availabilityStatus !== "available";

  let replyToGuest: string | undefined;
  let instructionToAgent: string | undefined;

  if (availabilityStatus === "sold_out") {
    // Kalimat daftar tunggu juga penanda bagi autoreply untuk mencatat nomor
    // tamu (tag thread) — lihat guest-retention.service.ts.
    replyToGuest = soldOutReplyWithWaitlist(periode);
    instructionToAgent =
      "HASIL FINAL SOLD_OUT. Kirim `reply_to_guest` VERBATIM (termasuk kalimat daftar tunggu). " +
      "JANGAN menawarkan tipe kamar lain, opsi kamar lain, tanggal lain, atau pertanyaan lanjutan. " +
      "Tanggal alternatif hanya boleh dicek jika tamu memintanya secara eksplisit pada pesan berikutnya.";
  } else if (availabilityStatus === "insufficient_capacity") {
    const daftar = inventoriTersedia
      .map((r) => {
        const extraBedText = r.kapasitas_extra_bed_per_kamar > 0
          ? `, maksimal ${r.kapasitas_maksimal_per_kamar} tamu dengan ${r.kapasitas_extra_bed_per_kamar} extra bed/kamar`
          : `, maksimal ${r.kapasitas_maksimal_per_kamar} tamu/kamar`;
        return (
          `• ${r.nama}: ${r.jumlah_kamar} kamar — ` +
          `${r.kapasitas_standar_per_kamar} tamu standar/kamar${extraBedText}`
        );
      })
      .join("\n");
    const largeGroup = partyExceedsLargestRoom(guestCount, ctx.rooms);
    const capacityLine = largeGroup
      ? `Saat ini tersedia ${totalKamarTersedia} unit dengan kapasitas maksimal ${totalKapasitasTersedia} orang, termasuk extra bed.`
      : `Stok saat ini hanya dapat menampung maksimal ${totalKapasitasTersedia} orang, termasuk extra bed.`;
    replyToGuest =
      `Maaf Kak, untuk tanggal ${periode} kamar yang tersedia belum cukup untuk menampung ${guestCount} orang.\n` +
      `${capacityLine}\n\n` +
      `Rinciannya:\n${daftar}\n\n` +
      "Saran saya, cek tanggal alternatif agar tersedia kamar Family atau jumlah kamar yang lebih banyak. " +
      "Kalau tanggalnya fleksibel, kirim 1–2 pilihan tanggal dan saya cek langsung.";
    instructionToAgent =
      "HASIL FINAL INSUFFICIENT_CAPACITY UNTUK TANGGAL SAAT INI. Seluruh inventori dan kapasitas gabungan sudah dihitung. " +
      "Kirim `reply_to_guest` VERBATIM. Jangan menawarkan tipe, kombinasi, atau extra bed yang tidak ada di hasil tool. " +
      "Balasan ini boleh mengajak tamu mengirim tanggal alternatif, tetapi JANGAN mengarang tanggal yang tersedia. " +
      "Jika tamu mengirim tanggal baru pada turn berikutnya, panggil ulang check_room_availability.";
  } else if (
    availabilityStatus === "available" &&
    partyExceedsLargestRoom(guestCount, ctx.rooms) &&
    partyExceedsBookingFlow(guestCount) &&
    kombinasiKamar.length > 0
  ) {
    // Alur booking chat memotong jumlah tamu di 8. Jangan minta LLM menyusun
    // ulang (itu yang timeout 6 Des 2026) dan jangan mulai booking.
    const preview = formatAvailabilityForGuestCount(
      JSON.stringify({
        periode,
        availability_status: "available",
        rekomendasi_kombinasi_kamar: kombinasiKamar,
        kamar,
      }),
      { adults, children, total: guestCount },
    );
    if (preview?.reply) {
      replyToGuest = withLargeGroupHandoff(preview.reply, guestCount);
      instructionToAgent =
        "HASIL FINAL ROMBONGAN BESAR. Kirim `reply_to_guest` VERBATIM. " +
        "JANGAN panggil start_booking_details atau create_booking — pemesanan belum dibuat. " +
        "Kombinasi dan total sudah dihitung dari stok serta kalender harga. Staf yang mencatat.";
    }
  }

  const largeGroup = partyExceedsLargestRoom(guestCount, ctx.rooms);
  const handoffLargeGroup =
    availabilityStatus === "available" &&
    largeGroup &&
    partyExceedsBookingFlow(guestCount) &&
    !!replyToGuest;

  return JSON.stringify({
    check_in:  checkIn,
    check_out: checkOut,
    nights,
    jumlah_tamu: guestCount > 0 ? { dewasa: adults, anak: children, total: guestCount } : undefined,
    tanggal:   fmtDateID(checkIn),
    periode,
    availability_status: availabilityStatus,
    terminal_availability_result: terminalAvailabilityResult,
    dapat_menampung_jumlah_tamu: guestCount > 0
      ? availabilityStatus === "available"
      : undefined,
    total_kamar_tersedia: totalKamarTersedia,
    total_kapasitas_tersedia: totalKapasitasTersedia,
    inventori_tersedia: inventoriTersedia,
    should_offer_other_room_types: terminalAvailabilityResult ? false : undefined,
    should_offer_alternative_dates:
      availabilityStatus === "insufficient_capacity"
        ? true
        : terminalAvailabilityResult
          ? false
          : undefined,
    relay_verbatim: replyToGuest ? true : undefined,
    large_group_handoff: handoffLargeGroup ? true : undefined,
    booking_not_created: handoffLargeGroup ? true : undefined,
    rombongan_besar: largeGroup ? true : undefined,
    maks_unit: largeGroup ? totalKamarTersedia : undefined,
    maks_kapasitas: largeGroup ? totalKapasitasTersedia : undefined,
    reply_to_guest: replyToGuest,
    instruction_to_agent: instructionToAgent,
    rekomendasi_tipe_kamar: rekomendasiTipeKamar,
    rekomendasi_kombinasi_kamar: kombinasiKamar.length > 0 ? kombinasiKamar : undefined,
    aturan_rekomendasi_kombinasi_kamar:
      guestCount > 0 && kombinasiKamar.length > 0
        ? "Jika tidak ada satu tipe kamar yang cukup, gunakan rekomendasi_kombinasi_kamar ini. Jangan membuat kombinasi sendiri. Tampilkan maksimal 2 opsi, awali dari label Rekomendasi hemat, dan jangan pakai Markdown."
        : undefined,
    aturan_rekomendasi_tipe_kamar: guestCount > 0
      ? "cocok_untuk_jumlah_tamu=true berarti tipe kamar paling pas untuk jumlah tamu. Gunakan availability_status dan total_kapasitas_tersedia untuk keputusan final lintas beberapa kamar."
      : undefined,
    aturan_harga:
      "Harga di sini sudah mengikuti KALENDER HARGA per tanggal (fallback harga dasar bila tanggal tidak diatur). " +
      "Untuk total menginap pakai total_rate (jumlah harga tiap malam), bukan harga_per_malam × malam. " +
      "Bila nightly_breakdown ada (harga beda per malam), sebutkan rincian per malamnya. Jangan pakai angka harga lain.",
    kamar,
  });
};
