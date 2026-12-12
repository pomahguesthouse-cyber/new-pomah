/**
 * Pertanyaan pengembalian kunci saat check-out.
 *
 * Bukan pertanyaan jam check-in/check-out. Lokasi penitipan hanya boleh
 * keluar dari data properti yang eksplisit. Tanpa itu, jangan mengarang
 * resepsionis, meja, kotak kunci, atau pintu.
 */

const KEY_WORD = String.raw`(?:kunci(?:\s*nya)?|keys?)`;
const KEY_RETURN_ACTION = String.raw`(?:taruh|taro|taroh|ditaruh|naruh|simpan|tinggal|di\s*tinggal|balikin|kembalikan|dikembalikan|serahkan|kasih|titip|dimana|di\s+mana|dmn|kemana|ke\s+mana|gimana|bagaimana|where|how|leave|put|return|hand\s+in|drop(?:\s+off)?)`;
const KEY_CHECKOUT_CONTEXT = String.raw`(?:(?:check|ceck|cek)\s*[- ]?\s*out|checkout|co|keluar|pulang)`;

/** Topik penarikan/pengembalian kunci; kata "terkunci" dan "dikunci" tidak cocok. */
export const KEY_RETURN_RE = new RegExp(
  `(?:\\b${KEY_WORD}\\b.{0,120}\\b(?:${KEY_RETURN_ACTION}|${KEY_CHECKOUT_CONTEXT})\\b|\\b(?:${KEY_RETURN_ACTION}|${KEY_CHECKOUT_CONTEXT})\\b.{0,120}\\b${KEY_WORD}\\b)`,
  "i",
);

const CHECKIN_KEY_CONTEXT_RE =
  /\b(?:(?:check|ceck|cek)\s*[- ]?\s*in|checkin|cekin|datang\s+(?:malam|pagi)|tiba\s+(?:malam|pagi)|baru\s+(?:datang|tiba|sampai))\b/i;
const KEY_RETURN_MULTI_INTENT_RE =
  /\b(?:late\s*(?:check|ceck|cek)\s*[- ]?\s*out|perpanjang|extend|tambah\s+malam|harga|tarif|rate|kamar\s+kosong|ada\s+kamar|booking|reservasi)\b/i;

const KEY_WORD_RE = new RegExp(String.raw`\b${KEY_WORD}\b`, "i");
const KEY_RETURN_VERB_RE =
  /\b(?:taruh|taro|taroh|ditaruh|naruh|tinggal|ditinggal|balikin|kembalikan|dikembalikan|serahkan|titip|letakkan|diletakkan|simpan|leave|return|drop)\b/i;
const KEY_PLACE_RE =
  /\b(?:di|ke|pada)\s+(?:pintu|resepsionis|receptionist|meja|lobi|lobby|kotak|reception|front\s*desk|satpam|security|lemari|gantungan|bell|resepsi)\b/i;

/** Balasan bila tidak ada instruksi lokasi yang dikonfigurasi. Tanpa tebakan tempat. */
export const CHECKOUT_KEY_HANDOFF_REPLY =
  "Baik, Kak. Pesan Kakak untuk check-out dan pengembalian kunci sudah kami teruskan ke tim Pomah Guesthouse. Tim akan memandu Kakak langsung di chat ini ya 🙏";

function normalize(message: string): string {
  return String(message ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Topik kunci check-out, termasuk pesan yang juga menanyakan hal lain. */
export function isCheckoutKeyTopic(message: string): boolean {
  const text = normalize(message);
  return KEY_RETURN_RE.test(text) && !CHECKIN_KEY_CONTEXT_RE.test(text);
}

/** Hanya pertanyaan kunci saat check-out satu topik yang dijawab di sini. */
export function isKeyReturnQuestion(message: string): boolean {
  const text = normalize(message);
  if (!isCheckoutKeyTopic(text)) return false;
  // Tanda tanya berulang pada satu kalimat ("???") tetap satu pertanyaan.
  if ((text.match(/\?+/g) ?? []).length >= 2) return false;
  return !KEY_RETURN_MULTI_INTENT_RE.test(text);
}

function keyReturnSentence(policy: string): string | null {
  const chunks = policy.split(/\n+|(?<=[.!;])\s+/);
  for (const chunk of chunks) {
    const sentence = chunk.replace(/\s+/g, " ").trim();
    if (!sentence || sentence.includes("?")) continue;
    if (!KEY_WORD_RE.test(sentence)) continue;
    if (!KEY_RETURN_VERB_RE.test(sentence)) continue;
    if (!KEY_PLACE_RE.test(sentence)) continue;
    return sentence;
  }
  return null;
}

/**
 * Instruksi lokasi hanya dari kolom eksplisit atau kalimat hotel_policy
 * yang menyebut kunci, kata kerja pengembalian, dan tempat. Kosong = tidak ada.
 */
export function configuredCheckoutKeyInstruction(
  property: Record<string, unknown> | null | undefined,
): string | null {
  const row = property ?? {};
  for (const field of ["checkout_key_instruction", "key_return_instruction"] as const) {
    const value = typeof row[field] === "string" ? row[field].replace(/\s+/g, " ").trim() : "";
    if (value) return value;
  }
  const policy = typeof row.hotel_policy === "string" ? row.hotel_policy : "";
  return keyReturnSentence(policy);
}

/** Sampaikan teks yang sudah dikonfigurasi, tanpa menambah tempat lain. */
export function formatConfiguredKeyReply(instruction: string): string {
  const text = instruction.replace(/\s+/g, " ").trim();
  if (/[.!?…🙏]$/u.test(text) || /\bKak\b/.test(text)) return text;
  const body = text.replace(/^(?:kuncinya|kunci|key)\s+/i, "");
  return `Untuk check-out, kuncinya ${body} ya, Kak.`;
}
