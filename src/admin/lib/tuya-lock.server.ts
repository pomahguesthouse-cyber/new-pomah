/**
 * Shared Tuya Smart Lock Open Service client (server-only; uses node:crypto).
 *
 * Keep this file out of any client/admin-page import graph — it is imported by
 * `smart-lock.functions.ts` (server functions) and `guest-lock-code.ts`
 * (payment flow) only.
 *
 * Env: TUYA_ACCESS_ID, TUYA_ACCESS_SECRET, TUYA_ENDPOINT
 *   (default https://openapi-sg.iotbing.com — Singapore data center).
 */

import { createHmac, createCipheriv, createDecipheriv } from "node:crypto";
import { sha256Hex } from "@/lib/sha256-hex";

const ENDPOINT = () => process.env.TUYA_ENDPOINT ?? "https://openapi-sg.iotbing.com";
const ACCESS_ID = () => process.env.TUYA_ACCESS_ID ?? "";
const ACCESS_SECRET = () => process.env.TUYA_ACCESS_SECRET ?? "";

export function assertTuyaConfigured() {
  if (!ACCESS_ID() || !ACCESS_SECRET()) {
    throw new Error("TUYA_ACCESS_ID / TUYA_ACCESS_SECRET belum diset di environment server.");
  }
}

/** Physical rooms that have a smart lock, keyed by room number. */
export const ROOM_LOCKS: Record<string, { deviceId: string; label: string }> = {
  "205": { deviceId: "a38ead0ae0b9a32997znus", label: "Deluxe 205" },
  "222": { deviceId: "a3e2c91f203295f5281mug", label: "Family Room" },
};

export function lockForRoomNumber(roomNumber: string | null | undefined) {
  if (!roomNumber) return null;
  return ROOM_LOCKS[String(roomNumber).trim()] ?? null;
}

/** Random 7-digit PIN (Tuya WiFi locks require exactly 7 digits). */
export function generatePin7(): string {
  return String(Math.floor(1000000 + Math.random() * 9000000));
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
  const stringToSign = `${method}\n${sha256Hex(bodyStr)}\n\n${path}`;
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

// ── AES (cloud-verified scheme) ─────────────────────────────────────────────
const aesAlgo = (key: Buffer) =>
  key.length === 16 ? "aes-128-ecb" : key.length === 24 ? "aes-192-ecb" : "aes-256-ecb";

function decryptTicketKey(ticketKeyHex: string): string {
  const key = Buffer.from(ACCESS_SECRET(), "utf8");
  const d = createDecipheriv(aesAlgo(key), key, null);
  d.setAutoPadding(true);
  const out = Buffer.concat([d.update(Buffer.from(ticketKeyHex, "hex")), d.final()]);
  return out.toString("utf8");
}

function encryptPassword(pin: string, keyStr: string): string {
  const key = Buffer.from(keyStr, "utf8");
  const c = createCipheriv(aesAlgo(key), key, null);
  c.setAutoPadding(true);
  return Buffer.concat([c.update(pin, "utf8"), c.final()]).toString("hex").toUpperCase();
}

// ── Operations ──────────────────────────────────────────────────────────────

export interface TempCode {
  id: number;
  name: string;
  effective_time: number;
  invalid_time: number;
  phase?: number;
}

export async function listTempPasswords(deviceId: string): Promise<TempCode[]> {
  assertTuyaConfigured();
  const token = await getToken();
  const result = await tuyaFetch("GET", `/v1.0/devices/${deviceId}/door-lock/temp-passwords`, token);
  return (result ?? []) as TempCode[];
}

export async function createTempPassword(o: {
  deviceId: string;
  name: string;
  pin: string; // 7 digits
  start: number; // epoch seconds
  end: number; // epoch seconds
}): Promise<{ id: number }> {
  assertTuyaConfigured();
  if (o.end <= o.start) throw new Error("Waktu berakhir harus setelah waktu mulai.");
  const token = await getToken();
  const ticket = await tuyaFetch(
    "POST",
    `/v1.0/devices/${o.deviceId}/door-lock/password-ticket`,
    token,
  );
  const encrypted = encryptPassword(o.pin, decryptTicketKey(ticket.ticket_key));
  // Create uses the SINGULAR path `temp-password` (list/delete use the plural).
  return await tuyaFetch("POST", `/v1.0/devices/${o.deviceId}/door-lock/temp-password`, token, {
    name: o.name,
    password: encrypted,
    password_type: "ticket",
    effective_time: o.start,
    invalid_time: o.end,
    ticket_id: ticket.ticket_id,
  });
}

export async function deleteTempPassword(
  deviceId: string,
  passwordId: string,
): Promise<{ removed: boolean; alreadyExpired?: boolean }> {
  assertTuyaConfigured();
  const token = await getToken();
  try {
    await tuyaFetch("DELETE", `/v1.0/devices/${deviceId}/door-lock/temp-passwords/${passwordId}`, token);
    return { removed: true };
  } catch (e) {
    if ((e as any)?.tuyaCode === 2304) return { removed: false, alreadyExpired: true };
    throw e;
  }
}
