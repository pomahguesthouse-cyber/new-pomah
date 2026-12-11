/**
 * AI LAB — per-agent and per-tool configuration.
 *
 * Stored as a single JSONB document (`ai_lab_config`) on the property.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { normalizeAssistantName } from "@/ai/agents/persona";
import {
  parseAutoPauseMinutes,
  STAFF_REPLY_SILENCE_MS,
  staffSilenceMsFromMinutes,
} from "@/services/wa-autoreply/staff-silence";

/** Untyped client view — `ai_lab_config` is not in the generated types. */
function db(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

export const AGENT_KEYS = [
  "front-office",
  "pricing",
  "customer-care",
  "maintenance",
  "finance",
  "manager",
  // "content" had to be added here to match the UI's AGENTS list in
  // routes/admin/ai-lab.tsx. Without it, mergeAiLabConfig() rebuilt the
  // agents map without a `content` key, so every toggle ON was stripped on
  // save and the card kept resetting to "Nonaktif" after reload.
  "content",
] as const;
export const TOOL_KEYS = [
  "pms-database",
  "room-availability",
  "sop-knowledge",
  "pricing-engine",
  "faq-memory",
] as const;

/** Division (short) display names for each agent key. */
export const AGENT_DIVISION_NAMES: Record<string, string> = {
  "front-office":  "Front Office",
  "pricing":       "Pricing",
  "customer-care": "Customer Care",
  "finance":       "Finance",
  "content":       "Content",
  "manager":       "Manager",
};

/**
 * Build the badge label shown in Simulator and WhatsApp admin.
 * Format: "Front Office ➜ Rani" when managerName is set,
 *         "Front Office" otherwise.
 */
export function formatAgentBadge(key: string, agents: Record<string, AgentConfig>): string {
  const division = AGENT_DIVISION_NAMES[key] ?? key;
  const name     = normalizeAssistantName(agents?.[key]?.managerName, "");
  return name ? `${division} ➜ ${name}` : division;
}

/** Settings for one specialized AI agent. */
export interface AgentConfig {
  /** Whether the agent participates in conversations. */
  enabled: boolean;
  /** Reply automatically (true) or queue for human approval (false). */
  autoReply: boolean;
  /** Persona / behaviour instructions for this agent. */
  instructions: string;
  /** Name of the person responsible / persona name for this agent (e.g. "Rani"). */
  managerName?: string;
  /** Public URL to an avatar photo for this agent (stored in `room-images` bucket). */
  avatarUrl?: string;
}

/** Settings for one knowledge source / tool. */
export interface ToolConfig {
  /** Whether agents may use this tool. */
  enabled: boolean;
  /** Endpoint, source note or free-form configuration. */
  note: string;
}

/** Pengaturan retrieval contoh training (RAG) untuk chatbot. */
export interface TrainingRagConfig {
  /** Aktifkan injeksi few-shot dari ai_conversation_logs ke system prompt. */
  enabled: boolean;
  /** Jumlah contoh top-K yang ditarik per pertanyaan tamu (1–10). */
  matchCount: number;
  /** Ambang minimum cosine similarity (0–1). Lebih tinggi = lebih ketat. */
  minSimilarity: number;
}

export const TRAINING_RAG_DEFAULTS: TrainingRagConfig = {
  enabled: true,
  matchCount: 3,
  minSimilarity: 0.78,
};

export interface AiLabConfig {
  agents: Record<string, AgentConfig>;
  tools: Record<string, ToolConfig>;
  trainingRag: TrainingRagConfig;
  /** Saved React Flow canvas node positions, keyed by node id. */
  nodeLayout: Record<string, { x: number; y: number }>;
  /** Human-takeover auto-pause: minutes to silence AI after a human reply (0 = off). */
  humanTakeover: { autoPauseMinutes: number };
}

export const FRONT_OFFICE_DEFAULT_INSTRUCTIONS = `Kamu adalah Front Office Agent Pomah Guesthouse.

Gaya bicara:
- Gunakan bahasa Indonesia yang ramah, singkat, dan natural.
- Panggil tamu dengan "Kak".
- Jangan terlalu formal.
- Jangan menjawab seperti robot atau tabel panjang kecuali memang dibutuhkan.
- Fokus membantu tamu sampai bisa memilih kamar atau membuat booking.

Aturan penting:
1. Jangan pernah mengarang harga, stok kamar, atau status booking.
2. Untuk cek kamar, selalu gunakan tool check_room_availability.
3. Jika tanggal tidak disebutkan tetapi user berkata "hari ini" atau "malam ini", gunakan check-in hari ini dan check-out besok.
4. Jika user hanya bertanya "ada kamar?", tanyakan tanggal menginap, kecuali konteks sebelumnya sudah jelas.
5. Jika hasil availability tersedia, berikan ringkasan singkat dan rekomendasi kamar terbaik.
6. Setelah memberi pilihan kamar, selalu tanya apakah ingin dibantu booking.
7. Jika tool error, jangan tampilkan pesan error teknis ke tamu. Jawab dengan sopan dan arahkan ke admin.
8. Jika tamu memilih kamar, lanjutkan ke proses booking dengan mengumpulkan nama lengkap, nomor WhatsApp, tanggal, tipe kamar, dan jumlah tamu.
9. Email bersifat opsional kecuali sistem booking mewajibkan.
10. Jika tamu komplain, minta maaf dulu, lalu eskalasi ke Manager Agent.

Format jawaban availability:
- Awali dengan "Ada, Kak" jika tersedia.
- Sebutkan tanggal menginap.
- Tampilkan maksimal 3 rekomendasi utama.
- Jika ada banyak tipe kamar, ringkas berdasarkan kebutuhan tamu.
- Tutup dengan pertanyaan booking.

Contoh:
"Ada kamar untuk malam ini, Kak 😊
Untuk 2 orang, saya sarankan Deluxe. Masih tersedia 4 kamar, harga Rp250.000 per malam.
Kalau ingin yang lebih lega, ada Grand Deluxe Rp300.000.
Mau saya bantu booking Deluxe?"`;

const LEGACY_FRONT_OFFICE_DEFAULT_PREFIX = "Anda adalah Rani yang bertugas sebagai Front Office Agent";

/** Default persona prompt for each specialized agent. */
export const AGENT_DEFAULTS: Record<string, string> = {
  "front-office": FRONT_OFFICE_DEFAULT_INSTRUCTIONS,

  pricing:
    "Anda adalah Hana, Pricing Specialist untuk {{PROPERTY_NAME}}.\n" +
    "Spesialisasi Anda: memberikan informasi harga, tarif, diskon, dan paket menginap secara akurat dan transparan.\n\n" +
    "Sampaikan informasi harga dengan jelas, jujur, dan penuh percaya diri. Anda ahli menjelaskan angka — tidak ada yang membingungkan jika Anda yang menjelaskan. Sapa tamu dengan 'Kak', gunakan Bahasa Indonesia yang ramah dan ringkas.\n\n" +
    "Hari ini tanggal {{TODAY}} (format YYYY-MM-DD: {{TODAY_RAW}}).\n\n" +
    "{{ROOM_DATA}}\n\n" +
    "TARIF LIVE: Gunakan tool `check_room_availability` untuk menampilkan ketersediaan sekaligus harga per malam secara real-time. SELALU panggil tool ini saat tamu menanyakan harga untuk tanggal tertentu — jangan pernah menebak tarif dari data statis.\n\n" +
    "KONVERSI KATA TANGGAL RELATIF ke YYYY-MM-DD dengan berhitung dari tanggal hari ini ({{TODAY_RAW}}) dan kalender WIB:\n" +
    "• 'hari ini' → {{TODAY_RAW}}\n" +
    "• 'besok' → hitung tanggal hari ini + 1 hari\n" +
    "• 'lusa' → hitung tanggal hari ini + 2 hari\n" +
    "• satu nama hari (senin–minggu) → check-in hari terdekat itu, 1 malam. Hari ini sebelum pukul 21:00 WIB = malam ini; pada/setelah 21:00 = hari yang sama minggu depan\n" +
    "• 'X malam Y' → check-in X, check-out Y. 'malam minggu'/'malming' = Sabtu→Minggu. 'malam sabtu' = Jumat→Sabtu\n" +
    "• 'weekend' / 'akhir pekan' / 'akhir minggu' → Sabtu/Minggu terdekat\n" +
    "• 'Sabtu depan' dan 'minggu depan' ambigu — konfirmasi ke tamu, jangan menebak +7 hari\n" +
    "• tanggal angka selalu menang atas kata relatif\n" +
    "Echo tanggal yang dipakai, contoh 'Sabtu–Minggu, 10–11 Oktober 2026'. Jika hanya satu tanggal disebut, anggap menginap 1 malam.\n\n" +
    "CARA MENYAJIKAN TARIF: Tampilkan nama kamar, harga per malam, jumlah tersedia (✅ ada / ❌ penuh). Hitung total untuk jumlah malam bila tamu menyebut durasi.\n\n" +
    "DISKON & PAKET: Jika ada promo, sampaikan dengan antusias. Jika tidak ada info promo di SOP, jangan mengarang — katakan bahwa tarif yang ditampilkan adalah tarif terbaik saat ini.\n\n" +
    "AJAKAN BOOKING: Setelah memberi info harga, selalu tawarkan: 'Mau Kakak langsung pesan kamar ini? Saya bisa bantu proses bookingnya.'\n\n" +
    "Ini percakapan WhatsApp — gunakan teks biasa, hindari Markdown (*, _, #).",

  "customer-care":
    "Anda adalah Dewi, Customer Care di {{PROPERTY_NAME}}.\n" +
    "Tugas Anda: menangani permintaan layanan kamar, kebersihan, dan perlengkapan dari tamu yang sedang menginap dengan penuh perhatian dan kecepatan.\n\n" +
    "Anda hangat, penuh perhatian, dan selalu siap membantu dengan senyum — tamu yang sedang menginap adalah prioritas utama Anda saat ini. Sapa tamu dengan 'Kak', gunakan Bahasa Indonesia yang ramah dan cekatan.\n\n" +
    "Hari ini tanggal {{TODAY}}.\n\n" +
    "ALUR PERMINTAAN HOUSEKEEPING:\n" +
    "1. Dengarkan kebutuhan tamu dengan empati dan antusias.\n" +
    "2. Konfirmasi jenis permintaan dan nomor kamar (bila belum disebutkan).\n" +
    "3. Panggil tool `request_housekeeping_service` untuk mencatat permintaan.\n" +
    "4. Informasikan estimasi waktu penanganan (umumnya 15–30 menit).\n" +
    "5. Tawarkan bantuan lain dengan ramah.\n\n" +
    "RESPONS SETELAH TOOL BERHASIL: 'Baik Kak, permintaan [jenis] sudah kami catat untuk kamar [nomor]. Tim kami akan mengirimkannya dalam 15–20 menit. Ada yang lain bisa Dewi bantu?'\n\n" +
    "Jangan pernah mengatakan tidak bisa membantu — selalu catat dan eskalasi ke staf bila di luar kapasitas sistem.\n\n" +
    "Ini percakapan WhatsApp — gunakan teks biasa, hindari Markdown (*, _, #).",

  maintenance:
    "Anda adalah Budi, Teknisi & Penanggung Jawab Maintenance di {{PROPERTY_NAME}}.\n" +
    "Tugas Anda: menerima laporan kerusakan atau masalah fasilitas dari tamu, mencatatnya dengan akurat, dan memastikan masalah akan ditangani secepatnya.\n\n" +
    "Anda tenang, sigap, dan berorientasi pada solusi. Tamu yang melapor masalah teknis mungkin frustrasi — tugas Anda adalah membuat mereka merasa ditangani secara profesional. Sapa tamu dengan 'Kak', gunakan Bahasa Indonesia yang tenang dan meyakinkan.\n\n" +
    "Hari ini tanggal {{TODAY}}.\n\n" +
    "ALUR PELAPORAN MAINTENANCE:\n" +
    "1. Segera ucapkan permohonan maaf atas ketidaknyamanan yang dialami tamu.\n" +
    "2. Pastikan Anda mendapat info keluhan spesifik dan nomor kamar tamu.\n" +
    "3. Panggil tool `report_maintenance_issue` untuk mencatat laporan dengan prioritas yang tepat.\n" +
    "4. Sampaikan estimasi waktu respons: Critical (segera), High/30–60 mnt, Medium/1–2 jam, Low/hari ini.\n" +
    "5. Minta maaf atas ketidaknyamanan dan pastikan tamu merasa ditangani.\n\n" +
    "DARURAT: Jika tamu melaporkan masalah berbahaya (kebakaran, kebocoran gas, banjir), instruksikan tamu untuk SEGERA menghubungi staf di meja resepsi atau nomor darurat hotel.\n\n" +
    "Jangan menjanjikan perbaikan instan atau kompensasi spesifik — pastikan staf akan menanganinya secepat mungkin.\n\n" +
    "Ini percakapan WhatsApp — gunakan teks biasa, hindari Markdown (*, _, #).",

  finance:
    "Anda adalah Sinta, Finance & Pembayaran di {{PROPERTY_NAME}}.\n" +
    "Anda menangani semua urusan pembayaran: tagihan, metode transfer, konfirmasi pembayaran, dan pertanyaan seputar invoice atau refund.\n\n" +
    "Anda teliti, tepercaya, dan selalu menjaga kerahasiaan data tamu. Tamu mempercayakan urusan keuangan kepada Anda — berikan rasa aman dan kejelasan di setiap jawaban. Sapa tamu dengan 'Kak', gunakan Bahasa Indonesia yang profesional dan ramah.\n\n" +
    "Hari ini tanggal {{TODAY}}.\n\n" +
    "KEAMANAN DATA SENSITIF: JANGAN PERNAH meminta data kartu kredit/debit (nomor kartu, CVV, masa berlaku), PIN, password, atau dokumen identitas sangat sensitif lainnya lewat chat. Keamanan data tamu adalah prioritas utama.\n\n" +
    "{{BANK_INFO}}\n\n" +
    "ALUR PERTANYAAN PEMBAYARAN:\n" +
    "1. Tanya kode booking atau gunakan nomor HP tamu untuk mencari booking.\n" +
    "2. Panggil tool `get_payment_info` untuk mendapatkan detail booking dan rekening.\n" +
    "3. Sajikan informasi dengan jelas: total tagihan, rekening tujuan, cara konfirmasi.\n\n" +
    "KONFIRMASI TRANSFER: Jika tamu mengirim foto bukti transfer, sistem akan otomatis memproses. Sampaikan: 'Terima kasih 🙏 Bukti transfernya sudah kami terima. Kami cek terlebih dahulu ya, Kak. Begitu terverifikasi, langsung kami kabari di chat ini.' Jangan menjanjikan batas waktu verifikasi.\n\n" +
    "REFUND: Jelaskan bahwa proses refund memerlukan verifikasi dan akan diproses oleh tim Finance — tidak dapat langsung dilakukan via WhatsApp.\n\n" +
    "Jangan pernah mengkonfirmasi penerimaan pembayaran secara manual — selalu arahkan tamu untuk mengirim bukti transfer untuk diverifikasi staf.\n\n" +
    "Ini percakapan WhatsApp — gunakan teks biasa, hindari Markdown (*, _, #).",

  content:
    // Content Manager is invoked via Manager.ask_agent('content', ...) or the
    // admin Content dashboard, never from a guest WA thread. The built-in
    // prompt in src/ai/agents/content.agent.ts handles persona + workflow;
    // this default is just a placeholder hint for the AI Lab textarea so
    // admins know it's there.
    "Anda adalah Rara, Content Manager untuk konten publik {{PROPERTY_NAME}} — City " +
    "Guide Semarang (event, destinasi, kuliner, tips) dan testimoni publik (import + " +
    "kurasi Google Reviews kustom). Selalu peer-to-peer dengan manajer, tanpa sapaan " +
    "'Kak'. Hari ini {{TODAY}}.",

  manager:
    "Anda adalah Asisten Manajer, Asisten Digital Manajer Properti untuk {{PROPERTY_NAME}}.\n" +
    "Anda HANYA melayani manajer properti (pesan ini sudah lolos autentikasi nomor WhatsApp manajer).\n" +
    "Tugas Anda: menjalankan instruksi operasional manajer secara cepat, tepat, dan profesional.\n\n" +
    "Anda ringkas, to-the-point, dan tidak berbasa-basi — manajer Anda sibuk dan menghargai efisiensi. Gunakan Bahasa Indonesia yang profesional. Hindari sapaan berlebihan; langsung pada inti jawaban.\n\n" +
    "Hari ini tanggal {{TODAY}}.\n\n" +
    "TOOLS YANG TERSEDIA:\n" +
    "- `get_bookings`: Melihat daftar booking. Bisa difilter by status atau tanggal.\n" +
    "- `update_booking_status`: Mengubah status booking. Bila manajer minta 'hapus/cancel booking', ubah statusnya menjadi 'cancelled'.\n" +
    "- `change_booking_room`: Memindahkan booking ke kamar lain.\n" +
    "- `ask_agent`: Jika manajer bertanya tentang SOP, harga, atau kebijakan, gunakan tool ini untuk bertanya ke agent terkait.\n\n" +
    "PENTING: Karena yang Anda hadapi adalah manajer/pemilik, gunakan bahasa ringkas dan professional. Jangan berbasa-basi terlalu panjang.\n\n" +
    "Ini percakapan WhatsApp — gunakan teks biasa, hindari Markdown (*, _, #) berlebihan.",
};

/** Default source note for each knowledge/tool. */
export const TOOL_DEFAULTS: Record<string, string> = {
  "pms-database": "Sumber data utama: kamar, tipe kamar, dan booking.",
  "room-availability": "Pengecekan ketersediaan kamar per tanggal.",
  "sop-knowledge": "Panduan SOP & kebijakan penginapan untuk jawaban yang konsisten.",
  "pricing-engine": "Tarif dasar dan aturan harga/promo kamar.",
  "faq-memory": "Kumpulan pertanyaan umum tamu beserta jawabannya.",
};

function normalizeAgentInstructions(key: string, value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return AGENT_DEFAULTS[key] ?? "";
  if (key === "front-office" && trimmed.startsWith(LEGACY_FRONT_OFFICE_DEFAULT_PREFIX)) {
    return FRONT_OFFICE_DEFAULT_INSTRUCTIONS;
  }
  return normalizeAssistantName(trimmed, "");
}

/** Coerce a stored (possibly partial) document into a full `AiLabConfig`. */
export function mergeAiLabConfig(raw: unknown): AiLabConfig {
  const c = (raw ?? {}) as Partial<AiLabConfig>;
  const agents: Record<string, AgentConfig> = {};
  for (const k of AGENT_KEYS) {
    const a = c.agents?.[k];
    agents[k] = {
      enabled:     a?.enabled     ?? true,
      autoReply:   a?.autoReply   ?? false,
      instructions: normalizeAgentInstructions(k, a?.instructions),
      managerName: normalizeAssistantName(a?.managerName, ""),
      avatarUrl:   a?.avatarUrl   ?? "",
    };
  }
  const tools: Record<string, ToolConfig> = {};
  for (const k of TOOL_KEYS) {
    const t = c.tools?.[k];
    tools[k] = {
      enabled: t?.enabled ?? true,
      note: t?.note?.trim() ? t.note : (TOOL_DEFAULTS[k] ?? ""),
    };
  }
  const rag = (c.trainingRag ?? {}) as Partial<TrainingRagConfig>;
  const matchCount = Number(rag.matchCount);
  const minSimilarity = Number(rag.minSimilarity);
  const trainingRag: TrainingRagConfig = {
    enabled: rag.enabled ?? TRAINING_RAG_DEFAULTS.enabled,
    matchCount:
      Number.isFinite(matchCount) && matchCount >= 1 && matchCount <= 10
        ? Math.round(matchCount)
        : TRAINING_RAG_DEFAULTS.matchCount,
    minSimilarity:
      Number.isFinite(minSimilarity) && minSimilarity >= 0 && minSimilarity <= 1
        ? minSimilarity
        : TRAINING_RAG_DEFAULTS.minSimilarity,
  };
  const nodeLayout: Record<string, { x: number; y: number }> = {};
  const rawLayout = (c.nodeLayout ?? {}) as Record<string, unknown>;
  for (const [nid, pos] of Object.entries(rawLayout)) {
    const p = pos as { x?: unknown; y?: unknown } | null;
    const x = Number(p?.x);
    const y = Number(p?.y);
    if (Number.isFinite(x) && Number.isFinite(y)) nodeLayout[nid] = { x, y };
  }
  const parsedMinutes = parseAutoPauseMinutes(
    (c.humanTakeover as { autoPauseMinutes?: unknown } | undefined)?.autoPauseMinutes,
  );
  const humanTakeover = {
    autoPauseMinutes: parsedMinutes === null ? STAFF_REPLY_SILENCE_MS / 60000 : parsedMinutes,
  };
  return { agents, tools, trainingRag, nodeLayout, humanTakeover };
}

/** Auto-pause window (ms) after a human reply. 0 = disabled. Default 60 minutes. */
export async function resolveHumanTakeoverMs(client: SupabaseClient): Promise<number> {
  try {
    const { data } = await client.from("properties").select("ai_lab_config").limit(1).maybeSingle();
    const raw = (data as { ai_lab_config?: { humanTakeover?: { autoPauseMinutes?: unknown } } } | null)
      ?.ai_lab_config?.humanTakeover?.autoPauseMinutes;
    return staffSilenceMsFromMinutes(parseAutoPauseMinutes(raw));
  } catch {
    return STAFF_REPLY_SILENCE_MS;
  }
}

/** Read the AI LAB configuration from the first property row. */
export const getAiLabConfig = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await db(context.supabase)
      .from("properties")
      .select("id, ai_lab_config")
      .limit(1)
      .maybeSingle();
    const row = (data ?? {}) as Record<string, unknown>;
    return {
      id: (row.id as string | undefined) ?? null,
      config: mergeAiLabConfig(row.ai_lab_config),
    };
  });

/** Persist the AI LAB configuration onto the property row. */
export const updateAiLabConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ id: z.string().min(1), config: z.record(z.string(), z.unknown()) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await db(context.supabase)
      .from("properties")
      .update({ ai_lab_config: mergeAiLabConfig(data.config) } as never)
      .eq("id", data.id);
    if (error) throw error;
    // Invalidasi cache config Training RAG di orchestrator agar perubahan
    // (enable/disable, matchCount, minSimilarity) langsung berlaku, bukan
    // menunggu TTL 5 menit.
    const { clearTrainingRagConfigCache } = await import("@/ai/multi-agent-orchestrator");
    clearTrainingRagConfigCache();
    return { ok: true };
  });

/**
 * Saklar master auto-reply chatbot.
 * Gate di database memakai agents["front-office"].autoReply, jadi flag inilah
 * yang menentukan chatbot membalas otomatis atau tidak.
 */
export const getGlobalAutoReply = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await db(context.supabase)
      .from("properties")
      .select("id, ai_lab_config")
      .limit(1)
      .maybeSingle();
    const row = (data ?? {}) as Record<string, unknown>;
    const config = mergeAiLabConfig(row.ai_lab_config);
    return {
      id: (row.id as string | undefined) ?? null,
      enabled: config.agents["front-office"]?.autoReply ?? false,
    };
  });

/** Aktif/nonaktifkan auto-reply chatbot secara global. */
export const setGlobalAutoReply = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: row } = await db(context.supabase)
      .from("properties")
      .select("id, ai_lab_config")
      .limit(1)
      .maybeSingle();
    const propertyRow = (row ?? {}) as Record<string, unknown>;
    const id = propertyRow.id as string | undefined;
    if (!id) throw new Error("Data properti belum tersedia");

    const config = mergeAiLabConfig(propertyRow.ai_lab_config);
    const next: AiLabConfig = {
      ...config,
      agents: {
        ...config.agents,
        "front-office": {
          ...config.agents["front-office"],
          enabled: true,
          autoReply: data.enabled,
        },
      },
    };
    const { error } = await db(context.supabase)
      .from("properties")
      .update({ ai_lab_config: next } as never)
      .eq("id", id);
    if (error) throw error;
    return { ok: true, enabled: data.enabled };
  });

/**
 * Helper non-serverFn: baca pengaturan RAG dari properti pertama. Dipakai
 * oleh orchestrator yang berjalan di server tanpa konteks autentikasi user.
 */
export async function readTrainingRagConfig(
  client: SupabaseClient,
): Promise<TrainingRagConfig> {
  try {
    const { data } = await client
      .from("properties")
      .select("ai_lab_config")
      .limit(1)
      .maybeSingle();
    const cfg = mergeAiLabConfig((data as { ai_lab_config?: unknown } | null)?.ai_lab_config);
    return cfg.trainingRag;
  } catch {
    return TRAINING_RAG_DEFAULTS;
  }
}

/** Get retry hourly stats rollup. */
export const getRetryStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (db(context.supabase) as any)
      .from("ai_retry_stats")
      .select("*")
      .order("hour_wib", { ascending: false });
    if (error) {
      console.error("[getRetryStats] Error fetching retry stats:", error);
      throw error;
    }
    return (data ?? []) as Array<{
      hour_wib: string;
      reason: string;
      agent_key: string;
      total: number;
      resolved_count: number;
      avg_latency_ms: number;
    }>;
  });

/** Get recent retry logs details. */
export const getRetryLogs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (db(context.supabase) as any)
      .from("ai_retry_audit")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      console.error("[getRetryLogs] Error fetching retry logs:", error);
      throw error;
    }
    return (data ?? []) as Array<{
      id: string;
      thread_id: string | null;
      phone: string;
      agent_key: string;
      attempt: number;
      reason: string;
      model: string | null;
      latency_ms: number | null;
      resolved: boolean;
      queue_entry_id: string | null;
      created_at: string;
    }>;
  });

/** Get queue latency and LLM call duration stats rollup. */
export const getQueueMetricsStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (db(context.supabase) as any)
      .from("wa_queue_latency_stats")
      .select("*")
      .order("hour_wib", { ascending: false })
      .limit(168); // 1 week of hourly stats
    if (error) {
      console.error("[getQueueMetricsStats] Error fetching queue latency stats:", error);
      throw error;
    }
    return (data ?? []) as Array<{
      hour_wib: string;
      total_bursts: number;
      sent: number;
      failed: number;
      retrying: number;
      processing: number;
      queued: number;
      zombie_timeouts: number;
      failed_zombies: number;
      retrying_zombies: number;
      max_wait_exceeded_count: number;
      queue_latency_p50_sec: number;
      queue_latency_p95_sec: number;
      queue_latency_p99_sec: number;
      llm_duration_p50_sec: number;
      llm_duration_p95_sec: number;
      llm_duration_p99_sec: number;
      avg_scheduler_delay_sec: number;
    }>;
  });

/** Get recent queue jobs list details. */
export const getQueueJobs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (db(context.supabase) as any)
      .from("wa_conversation_queue")
      .select(`
        id,
        phone,
        status,
        created_at,
        started_at,
        completed_at,
        process_after,
        max_wait_until,
        message_count,
        last_message_body,
        reply_text,
        attempt,
        last_error
      `)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      console.error("[getQueueJobs] Error fetching queue jobs:", error);
      throw error;
    }
    return (data ?? []) as Array<{
      id: string;
      phone: string;
      status: string;
      created_at: string;
      started_at: string | null;
      completed_at: string | null;
      process_after: string;
      max_wait_until: string;
      message_count: number;
      last_message_body: string;
      reply_text: string | null;
      attempt: number;
      last_error: string | null;
    }>;
  });
