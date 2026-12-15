/**
 * Pin lokasi Pomah untuk pesan WhatsApp Cloud API `type: location`.
 *
 * Koordinat tidak ada di tabel `properties` (hanya alamat teks). Sumber
 * koordinat adalah POMAH_GEO, pin yang sama dengan JSON-LD LodgingBusiness.
 * Alamat memakai baris settings bila terisi, kalau tidak konstanta NAP.
 */
import { POMAH_GEO, POMAH_NAME, POMAH_NAP_ADDRESS } from "@/public/lib/site-identity";

export type WaLocationPin = {
  latitude: number;
  longitude: number;
  name: string;
  address: string;
};

export type PropertyAddressFields = {
  address?: string | null;
  city?: string | null;
  country?: string | null;
};

export const LOCATION_WINDOW_CLOSED_MESSAGE =
  "Tamu belum chat dalam 24 jam, lokasi tidak bisa dikirim. Minta tamu mengirim pesan dulu, lalu coba lagi.";

const LOCATION_PLACEHOLDER = /^\[lampiran location\]$/i;

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function containsFold(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

/** Alamat dari settings. Null bila jalan kosong — jangan kirim kota saja. */
export function composeSettingsAddress(property: PropertyAddressFields | null | undefined): string | null {
  const street = clean(property?.address);
  if (!street) return null;
  const city = clean(property?.city);
  const country = clean(property?.country);
  const parts = [street];
  if (city && !containsFold(street, city)) parts.push(city);
  const soFar = parts.join(", ");
  if (country && !containsFold(soFar, country)) parts.push(country);
  return parts.join(", ");
}

/**
 * Pin yang dikirim ke tamu. Nama selalu "Pomah Guesthouse".
 * Koordinat selalu POMAH_GEO. Alamat settings menang bila ada.
 */
export function resolvePomahShareLocation(property?: PropertyAddressFields | null): WaLocationPin {
  return {
    latitude: POMAH_GEO.latitude,
    longitude: POMAH_GEO.longitude,
    name: POMAH_NAME,
    address: composeSettingsAddress(property) ?? POMAH_NAP_ADDRESS,
  };
}

export function parseCoord(value: unknown, kind: "lat" | "lng"): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return null;
  if (kind === "lat" && (n < -90 || n > 90)) return null;
  if (kind === "lng" && (n < -180 || n > 180)) return null;
  return n;
}

export function locationShareBody(pin: WaLocationPin): string {
  return `📍 Lokasi: ${pin.name} – ${pin.address}`;
}

/** Metadata whatsapp_messages. `source: admin_inbox` supaya jeda bot staf berlaku. */
export function locationShareMetadata(pin: WaLocationPin): Record<string, unknown> {
  return {
    is_manual_admin: true,
    source: "admin_inbox",
    type: "location",
    media_type: "location",
    latitude: pin.latitude,
    longitude: pin.longitude,
    name: pin.name,
    address: pin.address,
  };
}

/** Payload Meta Cloud API. `to` sudah digit E.164 tanpa "+". */
export function buildMetaLocationPayload(to: string, pin: WaLocationPin): Record<string, unknown> {
  const latitude = parseCoord(pin.latitude, "lat");
  const longitude = parseCoord(pin.longitude, "lng");
  const name = clean(pin.name).slice(0, 1000);
  const address = clean(pin.address).slice(0, 1000);
  if (latitude == null) throw new Error("Latitude lokasi tidak valid.");
  if (longitude == null) throw new Error("Longitude lokasi tidak valid.");
  if (!name || !address) throw new Error("Nama dan alamat lokasi wajib diisi.");
  return {
    messaging_product: "whatsapp",
    to,
    type: "location",
    location: { latitude, longitude, name, address },
  };
}

export function locationSendFailureMessage(isReengagement: boolean, gatewayError: string | null): string {
  if (isReengagement) return LOCATION_WINDOW_CLOSED_MESSAGE;
  const err = gatewayError?.trim();
  return err || "Lokasi gagal dikirim.";
}

export function googleMapsPinUrl(latitude: number, longitude: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
}

type InboundLocationMessage = {
  type?: string | null;
  location?: {
    latitude?: number | string | null;
    longitude?: number | string | null;
    name?: string | null;
    address?: string | null;
  } | null;
};

/** Kolom metadata tambahan untuk pesan lokasi masuk. Tidak mengubah isi body. */
export function inboundLocationMetadata(message: InboundLocationMessage): Record<string, unknown> {
  if (message.type !== "location") return {};
  const latitude = parseCoord(message.location?.latitude, "lat");
  const longitude = parseCoord(message.location?.longitude, "lng");
  const name = clean(message.location?.name);
  const address = clean(message.location?.address);
  return {
    type: "location",
    ...(latitude != null && longitude != null ? { latitude, longitude } : {}),
    ...(name ? { name } : {}),
    ...(address ? { address } : {}),
  };
}

export type LocationBubble = {
  label: "Lokasi";
  href: string | null;
  caption: string | null;
};

function metaRecord(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return {};
  return metadata as Record<string, unknown>;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? clean(value) : "";
}

export function shouldHideLocationPlaceholder(body: string | null | undefined): boolean {
  return LOCATION_PLACEHOLDER.test((body ?? "").trim());
}

/** Pratinjau daftar thread. Isi tersimpan tetap `[Lampiran location]` supaya bot tidak berubah. */
export function displayMessagePreview(preview: string | null | undefined): string {
  if (shouldHideLocationPlaceholder(preview)) return "📍 Lokasi";
  return preview ?? "";
}

/** Gelembung "Lokasi" + tautan Google Maps. Null bila pesan ini bukan lokasi. */
export function readLocationBubble(message: {
  body?: string | null;
  metadata?: unknown;
} | null | undefined): LocationBubble | null {
  const meta = metaRecord(message?.metadata);
  const nested =
    meta.location && typeof meta.location === "object" && !Array.isArray(meta.location)
      ? (meta.location as Record<string, unknown>)
      : null;
  const type = textOf(meta.type ?? meta.media_type).toLowerCase();
  const placeholder = shouldHideLocationPlaceholder(message?.body);
  if (type !== "location" && !placeholder) return null;

  const latitude = parseCoord(meta.latitude ?? nested?.latitude, "lat");
  const longitude = parseCoord(meta.longitude ?? nested?.longitude, "lng");
  const name = textOf(meta.name ?? nested?.name);
  const address = textOf(meta.address ?? nested?.address);
  const caption = !placeholder && textOf(message?.body) ? null : [name, address].filter(Boolean).join(" – ") || null;
  const href =
    latitude != null && longitude != null ? googleMapsPinUrl(latitude, longitude) : null;
  return { label: "Lokasi", href, caption };
}
