import { formatRoomQuoteText } from "@/services/pricing/price-quote";
import {
  messageOpensWithGreeting,
  type ParsedGuestCount,
} from "@/services/wa-autoreply/message-parsers";
import { formatOptionalExtraBedOffer } from "@/ai/state-machine/extra-bed-parser";
import { withLargeGroupHandoff } from "@/services/wa-autoreply/large-group-availability";

type FastFaqResult = {
  reply: string;
  intent: string;
  dates?: { checkIn: string; checkOut: string; checkoutAssumed?: boolean };
  guests?: ParsedGuestCount;
};

type RoomCombinationOption = {
  name: string;
  available: number;
  capacity: number;
  price: number;
};

type RoomCombinationPick = RoomCombinationOption & {
  quantity: number;
};

type ToolCombinationRoom = {
  nama?: unknown;
  jumlah_kamar?: unknown;
  kapasitas_maksimal?: unknown;
  kapasitas_ditawarkan?: unknown;
  extra_bed?: unknown;
  tarif_extra_bed_per_malam?: unknown;
  subtotal_per_malam?: unknown;
};

type ToolCombination = {
  label?: unknown;
  total_kamar?: unknown;
  total_kapasitas_maksimal?: unknown;
  total_kapasitas_ditawarkan?: unknown;
  total_extra_bed?: unknown;
  total_per_malam?: unknown;
  kamar?: unknown;
};

function formatRp(value: number): string {
  return `Rp${value.toLocaleString("id-ID")}`;
}

function topLevelReply(data: Record<string, unknown>, fallbackIntent: string): FastFaqResult | null {
  const reply = typeof data.reply_to_guest === "string" ? data.reply_to_guest.trim() : "";
  if (!reply) return null;
  if (data.relay_verbatim === true) {
    const intent =
      data.availability_status === "sold_out"
        ? "deterministic_availability_full"
        : data.large_group_handoff === true
          ? "deterministic_large_group_availability"
          : fallbackIntent;
    return { intent, reply };
  }
  return null;
}

function buildCombinationOptions(
  data: Record<string, unknown>,
  availableRooms: Array<Record<string, unknown>>,
): RoomCombinationOption[] {
  const inventory = Array.isArray(data.inventori_tersedia)
    ? (data.inventori_tersedia as Array<Record<string, unknown>>)
    : [];
  const source = inventory.length > 0 ? inventory : availableRooms;

  return source
    .map((room) => {
      const name = String(room.nama ?? "Kamar");
      const available = Math.max(
        0,
        Math.floor(Number(room.jumlah_kamar ?? room.kamar_tersedia ?? 0)),
      );
      const capacity = Math.max(
        0,
        Math.floor(
          // Jalur fallback tidak mengalokasikan/menagih extra bed → hanya
          // kapasitas standar yang boleh diklaim cukup.
          Number(room.kapasitas_standar_per_kamar ?? room.kapasitas_tamu ?? 0),
        ),
      );
      // Kalender harga bisa beda per malam → bandingkan rata-rata menginap.
      const nights = Number(room.malam ?? 0);
      const total = Number(room.total_rate ?? 0);
      const price = Math.max(
        0,
        nights > 0 && total > 0 ? total / nights : Number(room.harga_per_malam ?? room.nightly_rate ?? 0),
      );
      return { name, available, capacity, price };
    })
    .filter((room) => room.available > 0 && room.capacity > 0);
}

function findBestCombination(
  options: RoomCombinationOption[],
  guestCount: number,
): { picks: RoomCombinationPick[]; capacity: number; rooms: number; price: number } | null {
  let best: { picks: RoomCombinationPick[]; capacity: number; rooms: number; price: number } | null = null;
  const counts = new Array(options.length).fill(0);

  const visit = (index: number, capacity: number, rooms: number, price: number) => {
    if (index === options.length) {
      if (capacity < guestCount || rooms <= 0) return;
      const picks = options
        .map((option, i) => ({ ...option, quantity: counts[i] }))
        .filter((pick) => pick.quantity > 0);
      const candidate = { picks, capacity, rooms, price };
      if (
        !best ||
        candidate.rooms < best.rooms ||
        (candidate.rooms === best.rooms && candidate.price < best.price) ||
        (candidate.rooms === best.rooms && candidate.price === best.price && candidate.capacity < best.capacity)
      ) {
        best = candidate;
      }
      return;
    }

    const option = options[index];
    const maxNeeded = Math.min(option.available, Math.ceil(guestCount / option.capacity));
    for (let quantity = 0; quantity <= maxNeeded; quantity += 1) {
      counts[index] = quantity;
      visit(
        index + 1,
        capacity + quantity * option.capacity,
        rooms + quantity,
        price + quantity * option.price,
      );
    }
    counts[index] = 0;
  };

  visit(0, 0, 0, 0);
  return best;
}

function formatToolCombinationRecommendations(
  data: Record<string, unknown>,
): string | null {
  const raw = Array.isArray(data.rekomendasi_kombinasi_kamar)
    ? (data.rekomendasi_kombinasi_kamar as ToolCombination[])
    : [];
  if (raw.length === 0) return null;

  const blocks = raw.slice(0, 2).map((combo, index) => {
    const label = String(combo.label ?? (index === 0 ? "Saran saya" : "Alternatif"));
    const rooms = Array.isArray(combo.kamar) ? (combo.kamar as ToolCombinationRoom[]) : [];
    const roomLines = rooms.map((room) => {
      const quantity = Math.max(0, Math.floor(Number(room.jumlah_kamar ?? 0)));
      const name = String(room.nama ?? "Kamar");
      // Kutip kapasitas yang ditawarkan (standar + extra bed teralokasi), bukan kapasitas maksimal teoretis.
      const capacity = Math.max(
        0,
        Math.floor(Number(room.kapasitas_ditawarkan ?? room.kapasitas_maksimal ?? 0)),
      );
      const extraBeds = Math.max(0, Math.floor(Number(room.extra_bed ?? 0)));
      const extraRate = Math.max(0, Number(room.tarif_extra_bed_per_malam ?? 0));
      const subtotal = Math.max(0, Number(room.subtotal_per_malam ?? 0));
      const extraText =
        extraBeds > 0
          ? extraRate > 0
            ? ` + ${extraBeds} extra bed @ ${formatRp(extraRate)}`
            : ` + ${extraBeds} extra bed`
          : "";
      const subtotalText = subtotal > 0 ? ` (${formatRp(subtotal)}/malam)` : "";
      return `- ${quantity} kamar ${name}${extraText}: kapasitas sampai ${capacity} tamu${subtotalText}`;
    });
    const total = Math.max(0, Number(combo.total_per_malam ?? 0));
    const totalText = total > 0 ? `Total ${formatRp(total)}/malam.` : "";
    const capacity = Math.max(
      0,
      Math.floor(Number(combo.total_kapasitas_ditawarkan ?? combo.total_kapasitas_maksimal ?? 0)),
    );
    const capacityText = capacity > 0 ? `Kapasitas sampai ${capacity} tamu.` : "";
    return [`${label}:`, ...roomLines, [totalText, capacityText].filter(Boolean).join(" ")].filter(Boolean).join("\n");
  });

  return blocks.join("\n\n");
}

/**
 * Tambahkan catatan asumsi checkout (1 malam) supaya tamu bisa mengoreksi
 * sebelum booking final. Tanggal ditulis DD/MM/YYYY.
 */
export function appendCheckoutAssumedNote(reply: string, checkOutIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(checkOutIso);
  if (!match) return reply;
  const display = `${match[3]}/${match[2]}/${match[1]}`;
  const note = `Catatan: saya hitung 1 malam dengan checkout ${display}. Kalau checkout-nya berbeda, kabari saya ya, Kak.`;
  return reply.includes(note) ? reply : `${reply}\n\n${note}`;
}

export function buildAvailabilityNeedDatesReply(
  askMessage: string,
  recentInboundMessages: string[] = [],
): FastFaqResult {
  const mentionsSource = [askMessage, ...recentInboundMessages].some((message) =>
    /\b(tiktok|tik tok|instagram|ig|facebook|fb|google|maps?)\b/i.test(message),
  );
  const prefix = messageOpensWithGreeting(askMessage)
    ? "Halo Kak, "
    : mentionsSource
      ? "Terima kasih infonya Kak. "
      : "";

  return {
    intent: "deterministic_availability_need_dates",
    reply:
      `${prefix}${prefix.endsWith(", ") ? "supaya" : "Supaya"} kami bisa cek kamar yang kosong, boleh tahu rencana check-in dan check-out tanggal berapa, Kak?`,
  };
}

/**
 * Balasan saat status ketersediaan TIDAK diketahui (RPC gagal, atau tidak ada
 * satu pun tipe kamar yang punya angka ketersediaan). Audit 7 Agu 2026 (B1):
 * dulu kondisi ini diperlakukan sama dengan "penuh", sehingga gangguan teknis
 * berubah jadi penolakan tamu untuk tanggal yang sebenarnya kosong.
 */
function unknownAvailabilityReply(data: any): FastFaqResult | null {
  const explicit = data?.availability_unknown === true;
  const rooms = Array.isArray(data?.kamar) ? (data.kamar as Array<Record<string, unknown>>) : [];
  const allUnknown =
    rooms.length > 0 &&
    rooms.every((room) => room.kamar_tersedia === null || room.kamar_tersedia === undefined);

  if (!explicit && !allUnknown) return null;

  const reply =
    typeof data?.reply_to_guest === "string" && data.reply_to_guest.trim()
      ? data.reply_to_guest.trim()
      : "Mohon maaf, sistem cek kamar kami sedang lambat 🙏 " +
        "Kami cek terlebih dahulu ya, Kak, lalu segera kami kabari.";

  console.warn("[availability-formatters] status ketersediaan tidak diketahui — tidak mengklaim penuh");
  return { intent: "deterministic_availability_unknown", reply };
}

/**
 * Deteksi tipe kamar yang disebut tamu di pesannya ("kalau yg family suites?").
 * Dipakai agar jawaban ketersediaan fokus ke tipe itu, bukan mengulang seluruh
 * daftar yang baru saja dikirim (insiden 26 Agu 2026).
 */
export function detectFocusRoomName(message: string, roomNames: string[]): string | null {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return null;
  const candidates = roomNames
    .map((n) => String(n ?? "").trim())
    .filter((n) => n.length >= 3)
    .sort((a, b) => b.length - a.length);
  for (const name of candidates) {
    const lower = name.toLowerCase();
    if (text.includes(lower)) return name;
    // Cocokkan tanpa nomor unit & bentuk plural: "family suites" → "Family Suite 100".
    const base = lower.replace(/\d+/g, "").replace(/\s+/g, " ").trim();
    if (base.length >= 5 && (text.includes(base) || text.includes(`${base}s`))) return name;
  }
  return null;
}

export function formatAvailabilityReply(
  raw: string,
  greet = false,
  focusRoomName?: string | null,
  knownGuests?: ParsedGuestCount | null,
): FastFaqResult | null {
  if (knownGuests && knownGuests.total >= 1) {
    return formatAvailabilityForGuestCount(raw, knownGuests);
  }
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }

  const unknown = unknownAvailabilityReply(data);
  if (unknown) return unknown;

  if (!Array.isArray(data.kamar)) return null;
  const terminalReply = topLevelReply(data, "deterministic_availability_over_capacity");
  if (terminalReply) return terminalReply;

  const period = typeof data.periode === "string" ? data.periode : data.tanggal ?? "tanggal tersebut";
  const rooms = data.kamar as Array<Record<string, unknown>>;
  const available = rooms.filter(
    (room) => Number(room.kamar_tersedia ?? 0) > 0 && room.tidak_tersedia !== true,
  );

  if (available.length === 0) {
    return {
      intent: "deterministic_availability_full",
      reply:
        `${greet ? "Halo Kak, mohon" : "Mohon"} maaf, untuk tanggal ${period} semua kamar kami sudah penuh 🙏\n\n` +
        "Kalau tanggalnya bisa digeser, kabari tanggal lain, nanti kami cek terlebih dahulu ya, Kak.",
    };
  }

  // Tamu menyebut satu tipe saja → jawab spesifik tipe itu.
  if (focusRoomName) {
    const focusLower = focusRoomName.toLowerCase();
    const focus = rooms.find((room) => String(room.nama ?? "").toLowerCase() === focusLower);
    if (focus) {
      const count = Number(focus.kamar_tersedia ?? 0);
      const quote = formatRoomQuoteText(focus).replace(/^, /, "");
      const priceText = quote ? ` Harganya ${quote}.` : "";
      if (count > 0 && focus.tidak_tersedia !== true) {
        return {
          intent: "deterministic_availability_focus",
          reply:
            `Masih ada, Kak. Untuk tanggal ${period}, ${focusRoomName} tersisa ${count} unit.${priceText}\n\n` +
            "Rencananya untuk berapa orang? Biar kami siapkan bookingnya.",
        };
      }
      const others = available
        .filter((room) => String(room.nama ?? "").toLowerCase() !== focusLower)
        .slice(0, 4)
        .map((room) => {
          const c = Number(room.kamar_tersedia ?? 0);
          return `- ${String(room.nama ?? "Kamar")}: ${c} unit${formatRoomQuoteText(room)}`;
        });
      return {
        intent: "deterministic_availability_focus_full",
        reply:
          `Mohon maaf Kak, untuk tanggal ${period} ${focusRoomName} sudah penuh.` +
          (others.length > 0
            ? `\n\nPilihan yang masih tersedia:\n${others.join("\n")}\n\nMau kami bantu amankan salah satunya?`
            : "\n\nKalau tanggalnya bisa digeser, kabari tanggal lain, nanti kami cek terlebih dahulu ya, Kak."),
      };
    }
  }

  const lines = available.slice(0, 5).map((room) => {
    const count = Number(room.kamar_tersedia ?? 0);
    const price = Number(room.harga_per_malam ?? room.nightly_rate ?? 0);
    const priceText = price > 0 ? formatRoomQuoteText(room) : "";
    return `- ${String(room.nama ?? "Kamar")}: ${count} kamar tersedia${priceText}`;
  });

  return {
    intent: "deterministic_availability",
    reply:
      `${greet ? "Halo Kak, untuk" : "Untuk"} tanggal ${period}, kamar yang masih tersedia:\n${lines.join("\n")}\n\n` +
      "Rencananya untuk berapa orang, Kak? Nanti kami bantu pilihkan yang pas.",
  };
}

/**
 * True bila `reply` (hampir) sama dengan balasan bot terakhir di riwayat.
 *
 * Insiden 16 Sep 2026: tamu bertanya jumlah tempat tidur, harga 2 kamar
 * 2 malam, ruang tamu, dan cara booking — keempatnya dibalas daftar
 * ketersediaan yang IDENTIK. Dedup pra-kirim sengaja tidak memblokir ini
 * (jendelanya dipotong di inbound terakhir supaya pertanyaan ulang tetap
 * terjawab). Fast-path deterministik lah yang harus mundur: bila jawabannya
 * sama persis dengan yang barusan dikirim, pesan tamu jelas meminta hal lain
 * → serahkan ke agent.
 */
export function repeatsLastBotReply(
  reply: string,
  messages: Array<{ direction: string; body?: string }>,
): boolean {
  const norm = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
  const target = norm(reply ?? "");
  if (target.length < 40) return false;
  const lastOutbound = [...messages]
    .reverse()
    .find((m) => m.direction === "out" && norm(m.body ?? "").length > 0);
  if (!lastOutbound) return false;
  const prev = norm(lastOutbound.body ?? "");
  if (prev === target) return true;
  // Sapaan pembuka bisa berbeda ("Halo Kak, untuk" vs "Untuk"); bandingkan
  // badan balasan setelah sapaan.
  const stripGreeting = (v: string) => v.replace(/^halo kak,?\s*/, "");
  const a = stripGreeting(prev);
  const b = stripGreeting(target);
  if (a === b) return true;
  const prefix = b.slice(0, 120);
  return prefix.length >= 60 && a.startsWith(prefix);
}

export function lastBotAskedGuestCount(
  messages: Array<{ direction: string; body?: string }>,
): boolean {
  const lastOutbound = [...messages]
    .reverse()
    .find((message) => message.direction === "out" && (message.body ?? "").trim());
  const body = (lastOutbound?.body ?? "").toLowerCase();
  return /\brencana untuk berapa orang\b|\bberapa orang\b/.test(body) && /\btersedia\b/.test(body);
}

export function formatAvailabilityForGuestCount(
  raw: string,
  guests: ParsedGuestCount,
): FastFaqResult | null {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }

  const unknown = unknownAvailabilityReply(data);
  if (unknown) return unknown;

  if (!Array.isArray(data.kamar)) return null;
  const terminalReply = topLevelReply(data, "deterministic_availability_over_capacity");
  if (terminalReply) return terminalReply;

  const period = typeof data.periode === "string" ? data.periode : data.tanggal ?? "tanggal tersebut";
  const rooms = data.kamar as Array<Record<string, unknown>>;
  const available = rooms.filter(
    (room) => Number(room.kamar_tersedia ?? 0) > 0 && room.tidak_tersedia !== true,
  );
  const suitable = available.filter((room) => room.cocok_untuk_jumlah_tamu === true);
  const largestStandard = rooms.reduce((max, room) => {
    const standard = Number(room.kapasitas_tamu);
    return Number.isFinite(standard) && standard > max ? standard : max;
  }, 0);
  // 5–8 tamu masih bisa "cocok" lewat extra bed, tetapi itu bukan jawaban
  // daftar Single..Family. Utamakan kombinasi yang sudah dihitung tool.
  const exceedsStandardRoom = largestStandard > 0 && guests.total > largestStandard;
  const guestLabel =
    guests.children > 0
      ? `${guests.adults} dewasa dan ${guests.children} anak`
      : `${guests.total} tamu`;
  const toolCombinationText = formatToolCombinationRecommendations(data);

  if (suitable.length > 0 && !exceedsStandardRoom) {
    const lines = suitable.slice(0, 5).map((room) => {
      const count = Number(room.kamar_tersedia ?? 0);
      const price = Number(room.harga_per_malam ?? room.nightly_rate ?? 0);
      const maxGuests = Number(
        room.kapasitas_maksimal_dengan_extra_bed ?? room.kapasitas_tamu ?? 0,
      );
      const extraBeds = Number(room.extra_bed_dibutuhkan ?? 0);
      const extraBedRate = Number(room.tarif_extra_bed_per_malam ?? 0);
      const priceText = price > 0 ? formatRoomQuoteText(room) : "";
      const capacityText = maxGuests > 0 ? `, maks ${maxGuests} tamu/kamar` : "";
      const catatanExtraBed = typeof room.catatan_extra_bed === "string" ? room.catatan_extra_bed.trim() : "";
      const extraBedText = catatanExtraBed
        ? `, ${catatanExtraBed}`
        : extraBeds > 0 && room.melewati_kapasitas !== true
          ? `, ${formatOptionalExtraBedOffer(extraBeds, extraBedRate)}`
          : extraBeds > 0
            ? extraBedRate > 0
              ? `, butuh ${extraBeds} extra bed @ Rp${extraBedRate.toLocaleString("id-ID")}/malam`
              : `, butuh ${extraBeds} extra bed`
            : "";
      return `- ${String(room.nama ?? "Kamar")}: ${count} kamar tersedia${priceText}${capacityText}${extraBedText}`;
    });

    // Sebutkan juga tipe lain yang stoknya masih ada supaya tamu tahu
    // ada alternatif (mis. saat butuh > 1 kamar atau ingin tipe berbeda).
    const suitableIds = new Set(suitable.map((r) => String(r.room_type_id)));
    const others = available.filter((r) => !suitableIds.has(String(r.room_type_id)));
    const otherLines = others.slice(0, 5).map((room) => {
      const count = Number(room.kamar_tersedia ?? 0);
      const price = Number(room.harga_per_malam ?? room.nightly_rate ?? 0);
      const maxGuests = Number(
        room.kapasitas_maksimal_dengan_extra_bed ?? room.kapasitas_tamu ?? 0,
      );
      const priceText = price > 0 ? formatRoomQuoteText(room) : "";
      const capacityText = maxGuests > 0 ? `, maks ${maxGuests} tamu/kamar` : "";
      return `- ${String(room.nama ?? "Kamar")}: ${count} kamar tersedia${priceText}${capacityText}`;
    });

    const alternativesBlock =
      otherLines.length > 0
        ? `\n\nTipe lain yang juga tersedia:\n${otherLines.join("\n")}`
        : "";

    return {
      intent: "deterministic_availability_guest_count",
      reply:
        `Untuk ${period} dengan ${guestLabel}, pilihan yang tersedia dan cukup kapasitas:\n` +
        `${lines.join("\n")}${alternativesBlock}\n\n` +
        "Kakak mau pilih tipe kamar yang mana, atau butuh lebih dari 1 kamar?",
    };
  }

  if (available.length === 0) {
    return {
      intent: "deterministic_availability_full",
      reply:
        `Mohon maaf Kak, untuk ${period} kamar kami sudah penuh.\n\n` +
        "Kalau Kakak berkenan, kirim tanggal alternatif ya, nanti saya cek lagi.",
    };
  }

  if (toolCombinationText) {
    return {
      intent: "deterministic_availability_multi_room_combination",
      reply: withLargeGroupHandoff(
        `Untuk ${period} dengan ${guestLabel}, tidak ada satu kamar yang cukup sendiri. Saran saya pakai kombinasi kamar berikut:\n\n` +
          `${toolCombinationText}\n\n` +
          "Mau saya bantu proses opsi ini, Kak?",
        guests.total,
      ),
    };
  }

  const options = buildCombinationOptions(data, available);
  const combination = findBestCombination(options, guests.total);
  if (combination) {
    const lines = combination.picks.map((pick) => {
      const totalPrice = pick.price * pick.quantity;
      const priceText = totalPrice > 0 ? `, total ${formatRp(totalPrice)}/malam` : "";
      return `- ${pick.quantity} kamar ${pick.name}${priceText}`;
    });

    // Hasil "kombinasi" berisi 1 kamar saja berarti kamar itu memang cukup
    // sendiri. Log 7 Des 2026: "tidak ada satu kamar yang cukup sendiri, tapi
    // ... kombinasi: - 1 kamar Family Room 222" — kalimatnya bertentangan.
    if (combination.rooms === 1) {
      return {
        intent: "deterministic_availability_multi_room_combination",
        reply: withLargeGroupHandoff(
          `Untuk ${period} dengan ${guestLabel}, masih tersedia:\n` +
            `${lines.join("\n")}\n\n` +
            `Kamar ini cukup untuk ${guests.total} tamu. Kakak mau saya bantu proses?`,
          guests.total,
        ),
      };
    }

    return {
      intent: "deterministic_availability_multi_room_combination",
      reply: withLargeGroupHandoff(
        `Untuk ${period} dengan ${guestLabel}, tidak ada satu kamar yang cukup sendiri, tapi masih bisa pakai kombinasi beberapa kamar:\n` +
          `${lines.join("\n")}\n\n` +
          `Kombinasi ini cukup untuk ${guests.total} tamu. Kakak mau saya bantu proses opsi ${combination.rooms} kamar ini?`,
        guests.total,
      ),
    };
  }

  const lines = available.slice(0, 5).map((room) => {
    const count = Number(room.kamar_tersedia ?? 0);
    const maxGuests = Number(
      room.kapasitas_maksimal_dengan_extra_bed ?? room.kapasitas_tamu ?? 0,
    );
    const capacityText = maxGuests > 0 ? `maks ${maxGuests} tamu/kamar` : "kapasitas belum terdata";
    return `- ${String(room.nama ?? "Kamar")}: ${count} kamar tersedia, ${capacityText}`;
  });

  return {
    intent: "deterministic_availability_over_capacity",
    reply:
      `Maaf Kak, untuk ${period} stok kamar yang tersedia belum cukup untuk ${guestLabel}.\n\n` +
      `Yang masih tersedia:\n${lines.join("\n")}\n\n` +
      "Kalau tanggalnya tidak bisa diubah, saat ini belum ada opsi kamar lain yang cukup di sistem.",
  };
}
