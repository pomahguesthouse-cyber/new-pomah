/**
 * IO kecil untuk daftar tunggu: simpan entri sebagai tag di `whatsapp_threads.tags`.
 * Tag terlihat di inbox admin, jadi staf tahu siapa yang menunggu tanggal apa.
 * Keputusan murninya ada di `guest-retention.service.ts`.
 */
import { todayWIB } from "@/lib/date";
import { formatStayEcho } from "@/lib/id-date";
import {
  addWaitlistTag,
  buildWaitlistTag,
  waitlistEntryFromSlots,
} from "@/services/guest-retention.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Db = { from: (table: string) => any };

function matchingEntry(reply: string, slots: Record<string, unknown> | null, today: string) {
  const entry = waitlistEntryFromSlots(slots, today);
  if (!entry) return null;
  return reply.includes(formatStayEcho(entry.checkIn, entry.checkOut)) ? entry : null;
}

/**
 * Daftarkan tamu ke daftar tunggu untuk tanggal yang barusan dijawab "penuh".
 * Kandidat tanggal: slot di memori (jalur cepat) lalu slot di DB (jalur agent).
 * Kandidat hanya dipakai bila rentangnya PERSIS tertulis di balasan "penuh"
 * (`formatStayEcho`), supaya slot lama dari giliran sebelumnya tidak tercatat.
 * Tidak melempar.
 */
export async function registerWaitlistForThread(
  db: Db,
  input: {
    threadId: string;
    phone: string;
    reply: string;
    memSlots?: Record<string, unknown> | null;
  },
): Promise<string | null> {
  try {
    const today = todayWIB();
    let entry = matchingEntry(input.reply, input.memSlots ?? null, today);
    if (!entry) {
      const { data } = await db
        .from("wa_booking_states")
        .select("slots")
        .eq("phone", input.phone)
        .maybeSingle();
      entry = matchingEntry(
        input.reply,
        (data?.slots ?? null) as Record<string, unknown> | null,
        today,
      );
    }
    if (!entry) {
      console.info(
        `[waitlist] tanggal di balasan tidak cocok dengan slot — tidak dicatat (${input.phone.slice(-6)})`,
      );
      return null;
    }

    const { data: thread } = await db
      .from("whatsapp_threads")
      .select("tags")
      .eq("id", input.threadId)
      .maybeSingle();
    const tags = addWaitlistTag((thread?.tags ?? []) as string[], entry);
    const { error } = await db.from("whatsapp_threads").update({ tags }).eq("id", input.threadId);
    if (error) {
      console.warn("[waitlist] gagal simpan tag:", error.message ?? error);
      return null;
    }
    const tag = buildWaitlistTag(entry);
    console.info(`[waitlist] ${input.phone.slice(-6)} → ${tag}`);
    return tag;
  } catch (e) {
    console.warn("[waitlist] gagal mencatat (non-fatal):", e);
    return null;
  }
}
