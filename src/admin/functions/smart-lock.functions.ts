/**
 * Smart Lock PIN — server functions for Tuya Smart Lock Open Service.
 *
 * Staff create / list / delete temporary door-lock passwords without the Tuya
 * Access Secret ever reaching the browser. The Deon app (the lock's own app) runs
 * on the Tuya platform, so these call Tuya's cloud OpenAPI.
 *
 * Env (server only): TUYA_ACCESS_ID, TUYA_ACCESS_SECRET, TUYA_ENDPOINT
 *   (default https://openapi-sg.iotbing.com — Singapore data center).
 *
 * NOTE on AES: Tuya's create flow needs a ticket, then the PIN is AES-encrypted
 * with the (decrypted) ticket key. The scheme here follows Tuya's commonly
 * documented approach; validate it on the first real create test.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHmac, createCipheriv, createDecipheriv } from "node:crypto";
import { requireFullStaff } from "@/admin/lib/role-guard";
import { sha256Hex } from "@/lib/sha256-hex";

const ENDPOINT = () => process.env.TUYA_ENDPOINT ?? "https://openapi-sg.iotbing.com";
const ACCESS_ID = () => process.env.TUYA_ACCESS_ID ?? "";
const ACCESS_SECRET = () => process.env.TUYA_ACCESS_SECRET ?? "";

function assertConfigured() {
  if (!ACCESS_ID() || !ACCESS_SECRET()) {
    throw new Error("TUYA_ACCESS_ID / TUYA_ACCESS_SECRET belum diset di environment server.");
  }
}

// ── Tuya signing ──────────────────────────────────────────────────────────
const hmac = (s: string) =>
  createHmac("sha256", ACCESS_SECRET()).update(s, "utf8").digest("hex").toUpperCase();

async function tuyaFetch(
  method: "GET" | "POST" | "DELETE",
  path: string,
  token: string,
  body?: unknown,
): Promise<any> {
  const t = Date.now().toString();
  const bodyStr = body === undefined ? "" : JSON.stringify(body);
  const bodyHash = sha256Hex(bodyStr);
  const stringToSign = `${method}\n${bodyHash}\n\n${path}`;
  const signStr = token
    ? ACCESS_ID() + token + t + stringToSign
    : ACCESS_ID() + t + stringToSign;

  const headers: Record<string, string> = {
    client_id: ACCESS_ID(),
    sign: hmac(signStr),
    t,
    sign_method: "HMAC-SHA256",
    "Content-Type": "application/json",
  };
  if (token) headers["access_token"] = token;

  const res = await fetch(ENDPOINT() + path, {
    method,
    headers,
    body: bodyStr === "" ? undefined : bodyStr,
  });
  const j = await res.json();
  if (!j.success) {
    const err = new Error(`Tuya ${path}: ${j.code ?? ""} ${j.msg ?? "gagal"}`);
    (err as any).tuyaCode = j.code;
    throw err;
  }
  return j.result;
}

let cachedToken: { value: string; expiresAt: number } | null = null;
async function getToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) return cachedToken.value;
  const r = await tuyaFetch("GET", "/v1.0/token?grant_type=1", "");
  cachedToken = { value: r.access_token, expiresAt: Date.now() + r.expire_time * 1000 };
  return cachedToken.value;
}

// ── AES (verify against Tuya docs) ────────────────────────────────────────
const aesAlgo = (key: Buffer) =>
  key.length === 16 ? "aes-128-ecb" : key.length === 24 ? "aes-192-ecb" : "aes-256-ecb";

// Dekripsi ticket_key (hex) memakai Access Secret, PKCS7, hasil dibaca sebagai string UTF-8.
// String itulah kunci sebenarnya (umumnya 16 karakter → AES-128) untuk enkripsi PIN.
function decryptTicketKey(ticketKeyHex: string): string {
  const key = Buffer.from(ACCESS_SECRET(), "utf8");
  const d = createDecipheriv(aesAlgo(key), key, null);
  d.setAutoPadding(true);
  const out = Buffer.concat([d.update(Buffer.from(ticketKeyHex, "hex")), d.final()]);
  return out.toString("utf8");
}

// Enkripsi PIN dengan kunci hasil dekripsi (byte UTF-8 dari string), ECB + PKCS7, output hex uppercase.
function encryptPassword(pin: string, keyStr: string): string {
  const key = Buffer.from(keyStr, "utf8");
  const c = createCipheriv(aesAlgo(key), key, null);
  c.setAutoPadding(true);
  return Buffer.concat([c.update(pin, "utf8"), c.final()]).toString("hex").toUpperCase();
}

// ── Server functions ──────────────────────────────────────────────────────

const deviceInput = z.object({ deviceId: z.string().trim().min(1).max(64) });

export const listLockCodes = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => deviceInput.parse(d))
  .handler(async ({ data }) => {
    assertConfigured();
    const token = await getToken();
    const result = await tuyaFetch(
      "GET",
      `/v1.0/devices/${data.deviceId}/door-lock/temp-passwords`,
      token,
    );
    return (result ?? []) as Array<{
      id: number;
      name: string;
      effective_time: number;
      invalid_time: number;
      phase?: number;
    }>;
  });

const createInput = z.object({
  deviceId: z.string().trim().min(1).max(64),
  name: z.string().trim().max(60).default("Tamu"),
  pin: z.string().trim().regex(/^\d{7}$/, "PIN lock WiFi harus tepat 7 digit angka"),
  start: z.number().int().positive(), // epoch detik
  end: z.number().int().positive(),
});

export const createLockCode = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => createInput.parse(d))
  .handler(async ({ data }) => {
    assertConfigured();
    if (data.end <= data.start) throw new Error("Waktu berakhir harus setelah waktu mulai.");
    const token = await getToken();
    const ticket = await tuyaFetch(
      "POST",
      `/v1.0/devices/${data.deviceId}/door-lock/password-ticket`,
      token,
    );
    const realKey = decryptTicketKey(ticket.ticket_key);
    const encrypted = encryptPassword(data.pin, realKey);
    // Create memakai path TUNGGAL `temp-password` (list & delete memakai jamak `temp-passwords`).
    return await tuyaFetch(
      "POST",
      `/v1.0/devices/${data.deviceId}/door-lock/temp-password`,
      token,
      {
        name: data.name,
        password: encrypted,
        password_type: "ticket",
        effective_time: data.start,
        invalid_time: data.end,
        ticket_id: ticket.ticket_id,
      },
    );
  });

const deleteInput = z.object({
  deviceId: z.string().trim().min(1).max(64),
  passwordId: z.union([z.string(), z.number()]).transform((v) => String(v)),
});

export const deleteLockCode = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => deleteInput.parse(d))
  .handler(async ({ data }) => {
    assertConfigured();
    const token = await getToken();
    try {
      const result = await tuyaFetch(
        "DELETE",
        `/v1.0/devices/${data.deviceId}/door-lock/temp-passwords/${data.passwordId}`,
        token,
      );
      return { removed: true, result };
    } catch (e) {
      // 2304 = password sudah kedaluwarsa: sudah nonaktif di lock, anggap beres.
      if ((e as any)?.tuyaCode === 2304) return { removed: false, alreadyExpired: true };
      throw e;
    }
  });
