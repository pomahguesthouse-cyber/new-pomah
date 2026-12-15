/** Verifikasi signature Moota hanya di server; jangan impor ke modul bersama UI. */
import { createHmac, timingSafeEqual } from "node:crypto";

/** HMAC-SHA256 hex (sama dengan hash_hmac('sha256', $payload, $secret) di PHP). */
export function mootaSignature(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyMootaSignature(rawBody: string, secret: string, header: string | null | undefined): boolean {
  const token = String(secret ?? "").trim();
  const gotRaw = String(header ?? "").trim();
  if (!token || !gotRaw) return false;
  const expected = mootaSignature(rawBody, token).toLowerCase();
  const got = gotRaw.replace(/^sha256=/i, "").toLowerCase();
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(got, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

