/**
 * Pesan proaktif ke tamu (tindak lanjut, pengingat, daftar tunggu, ulasan).
 *
 * Simpan outbound dulu — jadi penanda "sudah dicoba" untuk dedupe dan muncul
 * di inbox admin — lalu kirim. Gagal kirim tidak diulang otomatis: lebih baik
 * satu pesan hilang daripada tamu menerima pesan yang sama berkali-kali.
 */
import { saveOutboundMessage } from "@/repositories/message.repository";
import { sendGuestWhatsApp } from "@/services/guest-whatsapp.service";
import { sendMetaTemplateMessage } from "@/services/whatsapp-meta.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Db = { from: (table: string) => any };

export interface GuestTemplate {
  name: string;
  language: string;
  /** Urut sesuai {{1}}, {{2}}, … di template Meta. */
  params: string[];
}

export async function recordThenSendGuest(
  db: Db,
  params: {
    threadId: string;
    phone: string;
    /** Teks yang dikirim (pesan bebas) atau teks yang ditampilkan di inbox (template). */
    body: string;
    metadata: Record<string, unknown>;
    /** Prefix log, mis. "guest-retention". */
    label: string;
    /** Kirim sebagai template Meta (di luar jendela 24 jam). */
    template?: GuestTemplate | null;
  },
): Promise<boolean> {
  const viaTemplate = !!params.template;
  const rowId = await saveOutboundMessage(db as any, {
    threadId: params.threadId,
    body: params.body,
    metadata: {
      ...params.metadata,
      send_status: "pending",
      ...(viaTemplate ? { via_template: params.template!.name } : {}),
    } as any,
  });
  if (!rowId) {
    console.warn(
      `[${params.label}] gagal simpan outbound — tidak dikirim (${params.phone.slice(-6)})`,
    );
    return false;
  }

  const result = viaTemplate
    ? await sendMetaTemplateMessage(
        params.phone,
        params.template!.name,
        params.template!.language,
        params.template!.params,
        params.body,
      )
    : await sendGuestWhatsApp(params.phone, params.body);

  const { data: row } = await db
    .from("whatsapp_messages")
    .select("metadata")
    .eq("id", rowId)
    .maybeSingle();
  await db
    .from("whatsapp_messages")
    .update({
      metadata: {
        ...((row?.metadata ?? {}) as Record<string, unknown>),
        send_status: result.ok ? "sent" : "failed",
        send_error: result.ok ? null : (result.error ?? null),
      },
    })
    .eq("id", rowId);
  if (!result.ok) {
    console.warn(
      `[${params.label}] kirim gagal ke ${params.phone.slice(-6)}: ${result.error ?? "unknown"}`,
    );
  }
  return result.ok;
}
