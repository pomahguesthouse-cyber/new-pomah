import { createServerFn } from "@tanstack/react-start";
import { laterPause } from "@/services/wa-autoreply/admin-handoff";
import { z } from "zod";
import { requireFullStaff, requireStaff } from "@/admin/lib/role-guard";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  persistThreadSummary,
  seedMissingThreadSummary,
  summaryIsMissing,
  clearWhatsappThreadSummary,
} from "@/services/whatsapp-summary.service";
import {
  chatCompletionText,
  getLovableAiConfig,
  resolvePropertyAiConfig,
} from "@/services/ai-client.service";
import { sendWhatsAppLocation, sendWhatsAppMessage } from "@/services/whatsapp.service";
import {
  locationSendFailureMessage,
  locationShareBody,
  locationShareMetadata,
  resolvePomahShareLocation,
  type PropertyAddressFields,
  type WaLocationPin,
} from "@/services/wa-location";
import { isMetaReengagementError } from "@/services/guest-whatsapp.service";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  WA_OUTBOUND_BUCKET,
  WA_SIGNED_URL_TTL_SECONDS,
  adminSendFailureMessage,
  fileNameForMime,
  parseAdminSendInput,
  selectOutboundMediaType,
  threadPreview,
} from "@/services/wa-outbound-attachment";
import { withSignedWhatsAppMedia } from "@/services/wa-signed-media";
import { runDeferred } from "@/lib/cf-context";
import { resolveHumanTakeoverMs } from "@/admin/modules/ai-lab/ai-lab.functions";
import { DEFAULT_SUMMARY_LOVABLE_MODEL } from "@/services/wa-autoreply/summary-model";

/**
 * Kolom daftar thread yang benar-benar dipakai UI inbox. Dulu `select("*")`
 * membawa kolom summary/analisis yang besar untuk setiap baris.
 */
const THREAD_LIST_COLUMNS =
  "id, guest_id, phone, display_name, last_message_at, last_message_preview, unread_count, status, pinned, intent, ai_auto, provider";

/** Kolom pesan yang dirender UI. `raw_payload` (payload mentah webhook) sengaja tidak ikut. */
const MESSAGE_COLUMNS = "id, thread_id, direction, body, sent_at, metadata";

const THREAD_LIST_DEFAULT_LIMIT = 200;
/** Batas pindai untuk hitung Read/Unread. Thread di luar jendela pesan terbaru dianggap Read. */
const THREAD_STATE_SCAN_LIMIT = 5000;
const MESSAGE_STATE_SCAN_LIMIT = 5000;
const THREAD_MESSAGES_DEFAULT_LIMIT = 200;

const listThreadsInput = z
  .object({
    limit: z.number().int().min(1).max(500).optional(),
    q: z.string().max(80).optional(),
    filter: z.enum(["all", "read", "unread"]).optional(),
  })
  .optional();

/** Buang karakter yang memecah sintaks filter PostgREST `or(...)` / wildcard ilike. */
function sanitizeSearch(q: string | undefined): string {
  return (q ?? "").replace(/[%_,()"\\*]/g, " ").replace(/\s+/g, " ").trim();
}

export const listThreads = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .inputValidator((d) => listThreadsInput.parse(d))
  .handler(async ({ data, context }) => {
    const limit = data?.limit ?? THREAD_LIST_DEFAULT_LIMIT;
    const term = sanitizeSearch(data?.q);
    const filter = data?.filter ?? "all";

    let query = context.supabase
      .from("whatsapp_threads")
      .select(THREAD_LIST_COLUMNS)
      .order("pinned", { ascending: false })
      .order("last_message_at", { ascending: false })
      .limit(limit + 1);
    if (term) {
      query = query.or(
        `display_name.ilike.%${term}%,phone.ilike.%${term}%,last_message_preview.ilike.%${term}%`,
      );
    }
    // Read/Unread dihitung dari arah pesan terakhir tiap thread (tanpa kolom baru).
    // Unread = pesan terakhir dari tamu (direction "in"), belum dibalas AI maupun staf.
    // Read = pesan terakhir dari kita ("out"), atau thread tanpa pesan.
    const [allRes, recentRes, unreadRes] = await Promise.all([
      context.supabase.from("whatsapp_threads").select("id").limit(THREAD_STATE_SCAN_LIMIT),
      context.supabase
        .from("whatsapp_messages")
        .select("thread_id, direction")
        .order("sent_at", { ascending: false })
        .limit(MESSAGE_STATE_SCAN_LIMIT),
      context.supabase.from("whatsapp_threads").select("unread_count").gt("unread_count", 0),
    ]);
    if (allRes.error) throw allRes.error;
    if (recentRes.error) throw recentRes.error;
    const lastDir = new Map<string, string>();
    for (const m of recentRes.data ?? []) {
      if (!lastDir.has(m.thread_id)) lastDir.set(m.thread_id, m.direction);
    }
    const awaiting = new Set<string>();
    for (const [id, dir] of lastDir) if (dir === "in") awaiting.add(id);
    const allIds = (allRes.data ?? []).map((r) => r.id);
    const unreadCount = allIds.filter((id) => awaiting.has(id)).length;
    const counts = { all: allIds.length, read: allIds.length - unreadCount, unread: unreadCount };

    type ListRow = NonNullable<Awaited<typeof query>["data"]>[number];
    let raw: ListRow[];
    if (filter === "unread") {
      // Pecah daftar id per 150 supaya URL PostgREST tidak terlalu panjang.
      const ids = [...awaiting];
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
      const results = await Promise.all(chunks.map((c) => query.in("id", c)));
      raw = [];
      for (const r of results) {
        if (r.error) throw r.error;
        raw.push(...(r.data ?? []));
      }
      raw.sort((x, y) =>
        !!x.pinned !== !!y.pinned
          ? x.pinned ? -1 : 1
          : x.last_message_at > y.last_message_at ? -1 : x.last_message_at < y.last_message_at ? 1 : 0,
      );
    } else {
      // Read: ambil lebih banyak lalu buang yang belum dibalas di memori.
      const res = filter === "read" ? await query.limit(limit + 1 + awaiting.size) : await query;
      if (res.error) throw res.error;
      raw = res.data ?? [];
      if (filter === "read") raw = raw.filter((r) => !awaiting.has(r.id));
    }
    const rows = raw.map((r) => ({ ...r, awaiting_reply: awaiting.has(r.id) }));
    const unreadTotal = (unreadRes.data ?? []).reduce((sum, r) => sum + (r.unread_count ?? 0), 0);
    return { threads: rows.slice(0, limit), hasMore: rows.length > limit, unreadTotal, counts };
  });

/** Thread yang sedang diisi summary-nya di latar belakang (hindari seed ganda per isolate). */
const seedingThreads = new Set<string>();

export const getThread = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().uuid(),
        /** Jumlah pesan TERBARU yang dikembalikan (urut naik). */
        limit: z.number().int().min(1).max(500).optional(),
        /** false di HP: panel tamu/booking tidak tampil, lewati 2 query. Default true. */
        withContext: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const limit = data.limit ?? THREAD_MESSAGES_DEFAULT_LIMIT;
    const withContext = data.withContext !== false;

    // Thread dan pesan diambil paralel (dulu berurutan, plus seed summary yang
    // memblokir). Pesan: hanya `limit` terbaru, kolom seperlunya, tanpa raw_payload.
    const [threadRes, messagesRes, lastInboundRes] = await Promise.all([
      context.supabase.from("whatsapp_threads").select("*").eq("id", data.id).single(),
      context.supabase
        .from("whatsapp_messages")
        .select(MESSAGE_COLUMNS)
        .eq("thread_id", data.id)
        .order("sent_at", { ascending: false })
        .limit(limit + 1),
      // Pesan masuk terakhir (untuk jendela 24 jam Meta) walau di luar `limit` terbaru.
      context.supabase
        .from("whatsapp_messages")
        .select("sent_at")
        .eq("thread_id", data.id)
        .eq("direction", "in")
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (threadRes.error) throw threadRes.error;
    if (messagesRes.error) throw messagesRes.error;
    const currentThread = threadRes.data;

    const newestFirst = messagesRes.data ?? [];
    const hasMore = newestFirst.length > limit;
    const page = newestFirst.slice(0, limit).reverse();

    // Guest/booking (best-effort) dan signed URL lampiran berjalan bersamaan.
    const [visibleMessages, { guest, booking }] = await Promise.all([
      withOutboundMediaUrls(page),
      withContext
        ? loadGuestContext(context.supabase, currentThread?.phone)
        : Promise.resolve({ guest: null, booking: null }),
    ]);

    // Seed summary yang hilang tidak lagi menahan respons. Hasilnya muncul lewat
    // event realtime (update whatsapp_threads) -> refetch thread.
    if (summaryIsMissing(currentThread as any) && !seedingThreads.has(data.id)) {
      seedingThreads.add(data.id);
      const threadId = data.id;
      const job = runDeferred("wa-summary-seed", () =>
        seedMissingThreadSummary(context.supabase as any, threadId),
      );
      void Promise.resolve(job).finally(() => seedingThreads.delete(threadId));
    }

    return {
      thread: currentThread,
      messages: visibleMessages,
      guest,
      booking,
      hasMore,
      lastInboundAt: (lastInboundRes.data?.sent_at as string | undefined) ?? null,
    };
  });

/** Pesan lebih lama dari `before` (inklusif; klien membuang duplikat by id). */
export const getOlderMessages = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .inputValidator((d) =>
    z
      .object({
        threadId: z.string().uuid(),
        before: z.string().min(10).max(40),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const limit = data.limit ?? 50;
    const { data: rows, error } = await context.supabase
      .from("whatsapp_messages")
      .select(MESSAGE_COLUMNS)
      .eq("thread_id", data.threadId)
      .lte("sent_at", data.before)
      .order("sent_at", { ascending: false })
      .limit(limit + 1);
    if (error) throw error;
    const newestFirst = rows ?? [];
    const hasMore = newestFirst.length > limit;
    const page = newestFirst.slice(0, limit).reverse();
    return { messages: await withOutboundMediaUrls(page), hasMore };
  });

async function loadGuestContext(
  supabase: any,
  phone: string | null | undefined,
): Promise<{ guest: any; booking: any }> {
  if (!phone) return { guest: null, booking: null };
  const { data: g } = await supabase
    .from("guests")
    .select("id, full_name, email, country, notes")
    .eq("phone", phone)
    .maybeSingle();
  if (!g) return { guest: null, booking: null };
  const { data: b } = await supabase
    .from("bookings")
    .select(
      "id, check_in, check_out, status, adults, children, total_amount, special_requests, room_type_id, room_id",
    )
    .eq("guest_id", g.id)
    .order("check_in", { ascending: false })
    .limit(1)
    .maybeSingle();
  return { guest: g, booking: b };
}

/** Signed URL singkat untuk storage_path (wa-inbound dan wa-outbound). Hanya lewat server function ber-auth admin. */
async function withOutboundMediaUrls<T extends { metadata?: unknown }>(messages: T[]): Promise<T[]> {
  return withSignedWhatsAppMedia(messages, supabaseAdmin.storage);
}

export const sendMessage = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) => parseAdminSendInput(d))
  .handler(async ({ data, context }) => {
    const { data: thread } = await context.supabase
      .from("whatsapp_threads")
      .select("phone")
      .eq("id", data.threadId)
      .single();
    if (!thread) throw new Error("Thread not found");

    const caption = data.body;
    const fileName = data.attachment
      ? fileNameForMime(data.attachment.name, data.attachment.mime)
      : null;
    const mediaType = data.attachment
      ? selectOutboundMediaType({
          mime: data.attachment.mime,
          size: data.attachment.size,
          name: fileName ?? data.attachment.name,
        })
      : null;

    const metadataBase: Record<string, unknown> = {
      is_manual_admin: true,
      source: "admin_inbox",
    };
    if (data.attachment && fileName && mediaType) {
      metadataBase.media_type = mediaType;
      metadataBase.mime_type = data.attachment.mime;
      metadataBase.file_name = fileName;
      metadataBase.storage_path = data.attachment.path;
      metadataBase.size = data.attachment.size;
    }
    // Hanya penanda lokal agar UI bisa mencocokkan gelembung optimistis.
    // Tidak ikut ke argumen sendWhatsAppMessage.
    if (data.clientId) metadataBase.client_id = data.clientId;

    const insertOutbound = async (
      sendStatus: "sent" | "failed" | "local_only",
      wppId: string | null,
      errorText?: string,
    ) => {
      const { error } = await context.supabase.from("whatsapp_messages").insert({
        thread_id: data.threadId,
        direction: "out",
        from_me: true,
        body: caption,
        wpp_id: wppId,
        metadata: {
          ...metadataBase,
          send_status: sendStatus,
          ...(errorText ? { error: errorText.slice(0, 500) } : {}),
        },
      } as any);
      if (error) throw error;
    };

    const { isMetaConfigured } = await import("@/services/whatsapp-meta.service");
    if (isMetaConfigured()) {
      let fileUrl: string | undefined;
      if (data.attachment) {
        const signed = await supabaseAdmin.storage
          .from(WA_OUTBOUND_BUCKET)
          .createSignedUrl(data.attachment.path, WA_SIGNED_URL_TTL_SECONDS);
        const signedUrl = signed.data?.signedUrl;
        if (signed.error || !signedUrl) {
          const message = "Gagal membuat tautan lampiran. Coba unggah ulang.";
          console.error("[Admin WhatsApp] signed url:", signed.error?.message);
          await insertOutbound("failed", null, message);
          return { ok: false as const, error: message };
        }
        fileUrl = signedUrl;
      }

      const sendResult = await sendWhatsAppMessage(
        "",
        thread.phone,
        caption,
        fileUrl,
        fileName ?? undefined,
        mediaType ? { mediaType, mimetype: data.attachment?.mime } : undefined,
      );
      if (!sendResult.ok) {
        const message = adminSendFailureMessage(
          isMetaReengagementError(sendResult),
          sendResult.error,
        );
        console.error("[Admin WhatsApp] WhatsApp gateway send failed:", sendResult.error);
        await insertOutbound("failed", null, message);
        return { ok: false as const, error: message };
      }

      const messageId = sendResult.messageId;
      const wppId = typeof messageId === "string" && messageId.trim() ? messageId.trim() : null;
      await insertOutbound("sent", wppId);
    } else {
      await insertOutbound("local_only", null);
    }

    const pauseMs = await resolveHumanTakeoverMs(context.supabase);
    // Balasan staf tidak boleh memperpendek jeda handoff admin (6 jam).
    let existingPause: string | null = null;
    try {
      const { data: th } = await (context.supabase as any)
        .from("whatsapp_threads")
        .select("ai_paused_until")
        .eq("id", data.threadId)
        .maybeSingle();
      existingPause = (th as { ai_paused_until?: string | null } | null)?.ai_paused_until ?? null;
    } catch {
      existingPause = null;
    }
    const staffPause = pauseMs > 0 ? new Date(Date.now() + pauseMs).toISOString() : null;
    await context.supabase
      .from("whatsapp_threads")
      .update({
        last_message_preview: threadPreview(caption, fileName),
        last_message_at: new Date().toISOString(),
        unread_count: 0,
        ai_paused_until: laterPause(existingPause, staffPause),
      } as any)
      .eq("id", data.threadId);
    return { ok: true as const };
  });

/**
 * Tombol "Kirim Brosur" admin: kirim PDF brosur (bucket `brosur`) sebagai
 * dokumen WhatsApp lewat jalur Meta yang sama dengan kiriman manual staf.
 * Tidak dibatasi anti-spam bot; tetap dicatat supaya bot tidak mengirim ulang.
 */
export const sendBrochure = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: thread } = await context.supabase
      .from("whatsapp_threads")
      .select("phone")
      .eq("id", data.threadId)
      .single();
    if (!thread) throw new Error("Thread not found");

    const { loadPublicBrochure } = await import("@/services/wa-autoreply/brochure-loader");
    const { BROCHURE_CAPTION } = await import("@/services/wa-media-dedup");
    const { adminBrochureLinkText, adminBrochureMetadata } = await import(
      "@/admin/modules/whatsapp/wa-brochure-send"
    );
    const file = await loadPublicBrochure().catch(() => null);
    if (!file) {
      return { ok: false as const, error: "File brosur tidak ditemukan di bucket brosur." };
    }

    const insert = async (
      body: string,
      delivery: "document" | "link",
      sendStatus: "sent" | "failed" | "local_only",
      wppId: string | null,
      errorText?: string,
    ) => {
      const { error } = await context.supabase.from("whatsapp_messages").insert({
        thread_id: data.threadId,
        direction: "out",
        from_me: true,
        body,
        wpp_id: wppId,
        metadata: {
          ...adminBrochureMetadata({ fileName: file.name, url: file.url, delivery }),
          send_status: sendStatus,
          ...(errorText ? { error: errorText.slice(0, 500) } : {}),
        },
      } as any);
      if (error) throw error;
    };
    const idOf = (r: { messageId?: unknown }) =>
      typeof r.messageId === "string" && r.messageId.trim() ? r.messageId.trim() : null;

    let delivery: "document" | "link" = "document";
    const { isMetaConfigured } = await import("@/services/whatsapp-meta.service");
    if (isMetaConfigured()) {
      const doc = await sendWhatsAppMessage(
        "",
        thread.phone,
        BROCHURE_CAPTION,
        file.url,
        file.name,
        { mediaType: "document", mimetype: "application/pdf" },
      );
      if (doc.ok) {
        await insert(BROCHURE_CAPTION, "document", "sent", idOf(doc));
      } else {
        const reengage = isMetaReengagementError(doc);
        if (reengage) {
          const message = adminSendFailureMessage(true, doc.error);
          await insert(BROCHURE_CAPTION, "document", "failed", null, message);
          return { ok: false as const, error: message };
        }
        console.warn("[Admin WhatsApp] brosur document failed, fallback link:", doc.error);
        const text = adminBrochureLinkText(file.url);
        const link = await sendWhatsAppMessage("", thread.phone, text);
        if (!link.ok) {
          const message = adminSendFailureMessage(isMetaReengagementError(link), link.error);
          await insert(text, "link", "failed", null, message);
          return { ok: false as const, error: message };
        }
        delivery = "link";
        await insert(text, "link", "sent", idOf(link));
      }
    } else {
      await insert(BROCHURE_CAPTION, "document", "local_only", null);
    }

    const pauseMs = await resolveHumanTakeoverMs(context.supabase);
    let existingPause: string | null = null;
    try {
      const { data: th } = await (context.supabase as any)
        .from("whatsapp_threads")
        .select("ai_paused_until")
        .eq("id", data.threadId)
        .maybeSingle();
      existingPause = (th as { ai_paused_until?: string | null } | null)?.ai_paused_until ?? null;
    } catch {
      existingPause = null;
    }
    const staffPause = pauseMs > 0 ? new Date(Date.now() + pauseMs).toISOString() : null;
    await context.supabase
      .from("whatsapp_threads")
      .update({
        last_message_preview: threadPreview(BROCHURE_CAPTION, file.name),
        last_message_at: new Date().toISOString(),
        unread_count: 0,
        ai_paused_until: laterPause(existingPause, staffPause),
      } as any)
      .eq("id", data.threadId);
    return { ok: true as const, delivery };
  });

/** Izin yang sama dengan kiriman staf lain: admin, staff, atau manager (`is_staff`). */
async function requireWhatsAppStaff(
  supabase: { from: (table: string) => any },
  userId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", userId);
  if (error) return { ok: false, error: "Gagal memeriksa izin. Coba lagi." };
  const roles = ((data ?? []) as { role?: string }[]).map((row) => row.role);
  const allowed = roles.includes("admin") || roles.includes("staff") || roles.includes("manager");
  if (!allowed) {
    return { ok: false, error: "Anda tidak memiliki izin untuk mengirim lokasi ke tamu." };
  }
  return { ok: true };
}

/** Alamat settings bila ada; koordinat tetap POMAH_GEO. Gagal baca → konstanta. */
async function loadShareLocationPin(): Promise<WaLocationPin> {
  try {
    const { data, error } = await supabaseAdmin
      .from("properties")
      .select("address, city, country")
      .limit(1)
      .maybeSingle();
    if (error) {
      console.warn("[Admin WhatsApp] baca alamat properti:", error.message);
      return resolvePomahShareLocation(null);
    }
    return resolvePomahShareLocation((data ?? null) as PropertyAddressFields | null);
  } catch (error) {
    console.warn("[Admin WhatsApp] baca alamat properti:", error);
    return resolvePomahShareLocation(null);
  }
}

/** Pratinjau alamat di dialog konfirmasi. Tidak mengirim apa pun ke tamu. */
export const previewShareLocation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const gate = await requireWhatsAppStaff(context.supabase, context.userId);
    if (!gate.ok) return { ok: false as const, error: gate.error };
    return { ok: true as const, location: await loadShareLocationPin() };
  });

/**
 * Tombol "Bagikan lokasi": pin WhatsApp native (Meta type location) ke nomor thread.
 * Dicatat seperti balasan staf lain supaya bot diam (staff silence + jeda handoff).
 */
export const sendShareLocation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const gate = await requireWhatsAppStaff(context.supabase, context.userId);
    if (!gate.ok) return { ok: false as const, error: gate.error };

    const { data: thread } = await context.supabase
      .from("whatsapp_threads")
      .select("phone")
      .eq("id", data.threadId)
      .single();
    if (!thread) throw new Error("Thread not found");

    const pin = await loadShareLocationPin();
    const body = locationShareBody(pin);
    const insert = async (
      sendStatus: "sent" | "failed" | "local_only",
      wppId: string | null,
      errorText?: string,
    ) => {
      const { error } = await context.supabase.from("whatsapp_messages").insert({
        thread_id: data.threadId,
        direction: "out",
        from_me: true,
        body,
        wpp_id: wppId,
        metadata: {
          ...locationShareMetadata(pin),
          send_status: sendStatus,
          ...(errorText ? { error: errorText.slice(0, 500) } : {}),
        },
      } as any);
      if (error) throw error;
    };

    const { isMetaConfigured } = await import("@/services/whatsapp-meta.service");
    if (isMetaConfigured()) {
      const sendResult = await sendWhatsAppLocation("", thread.phone, pin);
      if (!sendResult.ok) {
        const message = locationSendFailureMessage(
          isMetaReengagementError(sendResult),
          sendResult.error,
        );
        console.error("[Admin WhatsApp] location send failed:", sendResult.error);
        await insert("failed", null, message);
        return { ok: false as const, error: message };
      }
      const messageId = sendResult.messageId;
      const wppId = typeof messageId === "string" && messageId.trim() ? messageId.trim() : null;
      await insert("sent", wppId);
    } else {
      await insert("local_only", null);
    }

    const pauseMs = await resolveHumanTakeoverMs(context.supabase);
    let existingPause: string | null = null;
    try {
      const { data: th } = await (context.supabase as any)
        .from("whatsapp_threads")
        .select("ai_paused_until")
        .eq("id", data.threadId)
        .maybeSingle();
      existingPause = (th as { ai_paused_until?: string | null } | null)?.ai_paused_until ?? null;
    } catch {
      existingPause = null;
    }
    const staffPause = pauseMs > 0 ? new Date(Date.now() + pauseMs).toISOString() : null;
    await context.supabase
      .from("whatsapp_threads")
      .update({
        last_message_preview: threadPreview(body),
        last_message_at: new Date().toISOString(),
        unread_count: 0,
        ai_paused_until: laterPause(existingPause, staffPause),
      } as any)
      .eq("id", data.threadId);
    return { ok: true as const };
  });

export const markRead = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await context.supabase
      .from("whatsapp_threads")
      .update({ unread_count: 0 })
      .eq("id", data.threadId);
    return { ok: true };
  });

export const togglePinned = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid(), pinned: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    await context.supabase
      .from("whatsapp_threads")
      .update({ pinned: data.pinned })
      .eq("id", data.threadId);
    return { ok: true };
  });

export const setStatus = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) =>
    z.object({ threadId: z.string().uuid(), status: z.enum(["open", "closed"]) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await context.supabase
      .from("whatsapp_threads")
      .update({ status: data.status })
      .eq("id", data.threadId);
    return { ok: true };
  });

export const setAiMode = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) =>
    z.object({ threadId: z.string().uuid(), aiAuto: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    // "Kembalikan ke AI" juga mengakhiri jeda handoff admin dan menutup tiketnya.
    const { error } = await context.supabase
      .from("whatsapp_threads")
      .update({ ai_auto: data.aiAuto })
      .eq("id", data.threadId);
    if (error) throw error;
    if (data.aiAuto) {
      // Jeda handoff (ai_paused_until) hanya bila kolomnya ada di DB; abaikan error.
      try {
        await (context.supabase as any).from("whatsapp_threads").update({ ai_paused_until: null }).eq("id", data.threadId);
      } catch {
        /* kolom belum ada */
      }
      try {
        await (context.supabase as any)
          .from("handoff_tickets")
          .update({ status: "resolved", resolution_note: "AI dikembalikan dari inbox WhatsApp", assigned_to: context.userId })
          .eq("thread_id", data.threadId)
          .eq("status", "open");
      } catch (e) {
        console.warn("[Admin WhatsApp] gagal menutup tiket handoff:", e);
      }
      try {
        // Balasan staf sebelum tombol ini ditekan tidak lagi membuat bot diam.
        const { releaseStaffSilence } = await import("@/services/wa-autoreply/staff-silence");
        await releaseStaffSilence(supabaseAdmin as any, data.threadId);
      } catch (e) {
        console.warn("[Admin WhatsApp] gagal melepas jeda balasan staf:", e);
      }
      try {
        const { clearHumanHandoffForThread } = await import("@/services/frustration-detector");
        await clearHumanHandoffForThread(context.supabase as any, data.threadId);
      } catch (e) {
        console.warn("[Admin WhatsApp] gagal menghapus flag handoff booking:", e);
      }
    }
    return { ok: true };
  });

export const simulateInbound = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) =>
    z.object({ threadId: z.string().uuid(), body: z.string().min(1).max(4000) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await context.supabase.from("whatsapp_messages").insert({
      thread_id: data.threadId,
      direction: "in",
      from_me: false,
      body: data.body,
    });
    await context.supabase
      .from("whatsapp_threads")
      .update({
        last_message_preview: data.body.slice(0, 120),
        last_message_at: new Date().toISOString(),
        unread_count: 1,
      })
      .eq("id", data.threadId);
    return { ok: true };
  });

async function callAI(messages: Array<{ role: string; content: string }>) {
  const config = getLovableAiConfig();
  if (!config) return null;
  return chatCompletionText(config, messages, { temperature: 0.2 });
}

export const draftAiReply = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: messages } = await context.supabase
      .from("whatsapp_messages")
      .select("direction, body")
      .eq("thread_id", data.threadId)
      .order("sent_at", { ascending: true })
      .limit(20);

    const transcript = (messages ?? [])
      .map((m) => `${m.direction === "in" ? "Guest" : "Host"}: ${m.body}`)
      .join("\n");

    const draft = await callAI([
      {
        role: "system",
        content:
          "You are the front-desk concierge at Pomah Guesthouse. Reply to the guest in the same language they used. Be warm, concise (2-4 sentences), and professional. Confirm details when possible. Never invent prices or availability — if unsure, offer to check.",
      },
      {
        role: "user",
        content: `Conversation so far:\n${transcript}\n\nDraft the next reply from the host.`,
      },
    ]);

    const final = draft ?? "Could not generate a draft right now.";
    const lastIn = [...(messages ?? [])].reverse().find((m) => m.direction === "in");
    await context.supabase.from("ai_conversation_logs").insert({
      thread_id: data.threadId,
      user_message: lastIn?.body ?? null,
      ai_response: final,
    });
    return { draft: final };
  });

export const summarizeThread = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: messages } = await context.supabase
      .from("whatsapp_messages")
      .select("direction, body")
      .eq("thread_id", data.threadId)
      .order("sent_at", { ascending: true })
      .limit(45);
    const transcript = (messages ?? [])
      .map((m) => `${m.direction === "in" ? "Guest" : "Host"}: ${m.body}`)
      .join("\n");

    const { generateGatewaySummaryText } = await import("@/services/wa-autoreply/summary-gateway.server");
    const summary = await generateGatewaySummaryText([
      {
        role: "system",
        content:
          "Buat ringkasan (resume) singkat, padat, dan jelas dari riwayat obrolan hotel berikut dalam Bahasa Indonesia (maksimal 2-3 kalimat). " +
          "Fokus pada detail penting seperti nama tamu (jika disebut), tipe kamar yang ditanyakan/dipesan, keluhan, atau status terakhir (misal: sukses booking, batal, atau pending). " +
          "Langsung berikan hasil ringkasannya secara polos tanpa kata pengantar atau tanda kutip.",
      },
      { role: "user", content: transcript },
    ]);
    const finalSummary = summary ?? "Belum ada ringkasan obrolan.";

    let summaryJson: Record<string, string | number | boolean | null> | null = null;
    try {
      const jsonRaw = await generateGatewaySummaryText([
        {
          role: "system",
          content:
            'Analisis percakapan hotel berikut dan balas HANYA dengan JSON (tanpa markdown, tanpa teks lain):\n' +
            '{\n' +
            '  "short_summary": "<ringkasan 1-2 kalimat dalam Bahasa Indonesia>",\n' +
            '  "guest_name": "<nama tamu jika diketahui, atau null>",\n' +
            '  "last_topic": "<topik terakhir yang dibahas>",\n' +
            '  "room_type": "<tipe kamar yang ditanyakan/dipesan, atau null>",\n' +
            '  "check_in": "<tanggal check-in jika diketahui, format YYYY-MM-DD, atau null>",\n' +
            '  "check_out": "<tanggal check-out jika diketahui, format YYYY-MM-DD, atau null>",\n' +
            '  "guest_count": "<jumlah tamu jika diketahui, atau null>",\n' +
            '  "booking_status": "<confirmed|pending|cancelled|inquiry|null>",\n' +
            '  "payment_status": "<paid|partial|unpaid|null>",\n' +
            '  "complaint_active": <true jika ada keluhan aktif, false jika tidak>,\n' +
            '  "needs_human": <true jika butuh eskalasi manusia, false jika tidak>,\n' +
            '  "unresolved_question": "<pertanyaan tamu yang belum terjawab, atau null>"\n' +
            '}',
        },
        { role: "user", content: transcript },
      ], { json: true });
      if (jsonRaw) {
        const match = jsonRaw.match(/\{[\s\S]*\}/);
        if (match) {
          summaryJson = { ...JSON.parse(match[0]), source: "llm" };
        }
      }
    } catch {
      // JSON parse failed — summaryJson stays null, fallback to plain text
    }

    const now = new Date().toISOString();
    await context.supabase
      .from("whatsapp_threads")
      .update({
        chat_summary: finalSummary,
        chat_summary_json: summaryJson,
        chat_summary_updated_at: now,
        chat_summary_version: Date.now() % 2147483647,
      } as any)
      .eq("id", data.threadId);

    return { summary: finalSummary, summaryJson };
  });

export const deleteThread = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await context.supabase
      .from("ai_conversation_logs")
      .delete()
      .eq("thread_id", data.threadId);
    await context.supabase
      .from("whatsapp_messages")
      .delete()
      .eq("thread_id", data.threadId);
    const { error } = await context.supabase
      .from("whatsapp_threads")
      .delete()
      .eq("id", data.threadId);
    if (error) throw error;
    return { ok: true };
  });

export const classifyIntent = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: messages } = await context.supabase
      .from("whatsapp_messages")
      .select("direction, body")
      .eq("thread_id", data.threadId)
      .order("sent_at", { ascending: true })
      .limit(20);
    const transcript = (messages ?? [])
      .map((m) => `${m.direction === "in" ? "Guest" : "Host"}: ${m.body}`)
      .join("\n");

    const raw = await callAI([
      {
        role: "system",
        content:
          'Analisis percakapan tamu hotel ini dan balas HANYA dengan JSON (tanpa teks lain):\n' +
          '{\n' +
          '  "intent": "<salah satu: booking_inquiry|service_request|complaint|recommendation|feedback|other>",\n' +
          '  "intent_label": "<label singkat 2-5 kata Bahasa Indonesia mendeskripsikan kebutuhan tamu>",\n' +
          '  "agent": "<pilih agent yang PALING DOMINAN dalam percakapan ini: Pricing Agent, Front Office Agent, Customer Care Agent, Maintenance Agent, Finance Agent, atau Manager Agent>",\n' +
          '  "confidence": <angka 0.0 sampai 1.0>\n' +
          '}',
      },
      { role: "user", content: transcript },
    ]);

    const allowed = [
      "booking_inquiry",
      "service_request",
      "complaint",
      "recommendation",
      "feedback",
      "other",
    ];

    let intent = "other";
    let intentLabel = "";
    let agent = "Front Office Agent";
    let confidence = 0.7;

    try {
      const match = raw?.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as {
          intent?: string;
          intent_label?: string;
          agent?: string;
          confidence?: number;
        };
        intent = allowed.find((a) => a === parsed.intent) ?? "other";
        intentLabel = String(parsed.intent_label ?? "").slice(0, 80);
        agent = String(parsed.agent ?? "Front Office Agent").slice(0, 60);
        confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0.7));
      } else {
        intent = allowed.find((a) => raw?.toLowerCase().includes(a)) ?? "other";
      }
    } catch {
      intent = allowed.find((a) => raw?.toLowerCase().includes(a)) ?? "other";
    }

    const aiAnalysis = {
      intent_label: intentLabel || intent.replace(/_/g, " "),
      confidence,
      agent,
      tools_used: [] as string[],
      analyzed_at: new Date().toISOString(),
    };

    await context.supabase
      .from("whatsapp_threads")
      .update({ intent, ai_analysis: aiAnalysis } as never)
      .eq("id", data.threadId);

    return { intent, ai_analysis: aiAnalysis };
  });

export const setTrainingExample = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) =>
    z.object({ threadId: z.string().uuid(), value: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await context.supabase
      .from("whatsapp_threads")
      .update({ is_training_example: data.value } as never)
      .eq("id", data.threadId);
    return { ok: true };
  });

export const toggleOverrideAutoReply = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) =>
    z.object({ threadId: z.string().uuid(), value: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await context.supabase
      .from("whatsapp_threads")
      .update({ override_auto_reply: data.value } as never)
      .eq("id", data.threadId);
    return { ok: true };
  });

export const updateChatSummary = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) =>
    z.object({ threadId: z.string().uuid(), summary: z.string() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await persistThreadSummary(context.supabase as any, data.threadId, {
      source: "manual",
      short_summary: data.summary,
      guest_name: null,
      last_topic: "general",
      room_type: null,
      check_in: null,
      check_out: null,
      guest_count: null,
      booking_status: null,
      payment_status: null,
      complaint_active: false,
      unresolved_question: null,
      needs_human: false,
      handoff_reason: null,
    });
    return { ok: true };
  });

export const regenerateStructuredSummary = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const config = await resolvePropertyAiConfig(supabaseAdmin as any, {
      lovableFallbackModel: DEFAULT_SUMMARY_LOVABLE_MODEL,
    });
    if (!config) throw new Error("AI API key tidak tersedia.");

    const { regenerateThreadSummary } = await import("@/services/wa-autoreply.service");
    const result = await regenerateThreadSummary(supabaseAdmin, data.threadId, config);
    if (!result.ok) throw new Error(result.error ?? "Gagal regenerate summary.");
    return { ok: true, summary: result.summary };
  });

export const clearChatSummary = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => z.object({ threadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await clearWhatsappThreadSummary(context.supabase as any, data.threadId);
    return { ok: true };
  });

// ─── Conversation Monitor Functions ──────────────────────────────────────────

export const getConversationAlerts = createServerFn({ method: "GET" })
  .middleware([requireStaff])
  .handler(async ({ context }) => {
    const { data, error } = await (context.supabase as any)
      .from("conversation_alerts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    return { alerts: data ?? [] };
  });

export const dismissConversationAlert = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) =>
    z.object({
      alertId: z.string().uuid(),
      status: z.enum(["handled", "dismissed"]),
      notes: z.string().optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { resolveAlert } = await import("@/services/conversation-monitor.service");
    const result = await resolveAlert(
      context.supabase as any,
      data.alertId,
      "admin",
      data.notes,
    );
    if (!result.ok) throw new Error(result.error ?? "Failed to resolve alert");
    return { ok: true };
  });

export const triggerManualAlert = createServerFn({ method: "POST" })
  .middleware([requireStaff])
  .inputValidator((d) =>
    z.object({
      threadId: z.string().uuid(),
      note: z.string().min(1).max(500),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: thread } = await context.supabase
      .from("whatsapp_threads")
      .select("phone, display_name")
      .eq("id", data.threadId)
      .maybeSingle();
    if (!thread) throw new Error("Thread not found");

    const { triggerManualAlert: doTrigger } = await import("@/services/conversation-monitor.service");
    const result = await doTrigger(context.supabase as any, {
      threadId: data.threadId,
      phone: (thread as any).phone,
      guestName: (thread as any).display_name ?? null,
      note: data.note,
    });
    if (!result.ok) throw new Error(result.error ?? "Failed to trigger alert");
    return { ok: true, alertId: result.alertId };
  });
