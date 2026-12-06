/**
 * Payload lokasi WhatsApp (Meta type=location) dan gelembung inbox.
 * Tidak memanggil jaringan.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POMAH_GEO, POMAH_NAP_ADDRESS, POMAH_NAME } from "../src/public/lib/site-identity";
import { isStaffOutboundMetadata, staffSilenceUntil } from "../src/services/wa-autoreply/staff-silence";
import {
  buildMetaLocationPayload,
  composeSettingsAddress,
  googleMapsPinUrl,
  inboundLocationMetadata,
  displayMessagePreview,
  locationSendFailureMessage,
  locationShareBody,
  locationShareMetadata,
  LOCATION_WINDOW_CLOSED_MESSAGE,
  readLocationBubble,
  resolvePomahShareLocation,
  shouldHideLocationPlaceholder,
} from "../src/services/wa-location";

const fallback = resolvePomahShareLocation(null);
assert.equal(fallback.name, "Pomah Guesthouse");
assert.equal(fallback.name, POMAH_NAME);
assert.equal(fallback.latitude, -7.0209);
assert.equal(fallback.longitude, 110.3881);
assert.equal(fallback.latitude, POMAH_GEO.latitude);
assert.equal(fallback.longitude, POMAH_GEO.longitude);
assert.equal(fallback.address, POMAH_NAP_ADDRESS);
assert.equal(fallback.address, "Jl. Dewi Sartika IV No. 71, Sampangan, Semarang 50221");

assert.equal(composeSettingsAddress(null), null);
assert.equal(composeSettingsAddress({ address: "  ", city: "Semarang" }), null);
assert.equal(
  composeSettingsAddress({ address: "Jl. Contoh No. 1", city: "Semarang", country: "Indonesia" }),
  "Jl. Contoh No. 1, Semarang, Indonesia",
);
assert.equal(
  composeSettingsAddress({ address: "Jl. A, Semarang", city: "Semarang", country: "Indonesia" }),
  "Jl. A, Semarang, Indonesia",
);

const fromSettings = resolvePomahShareLocation({
  address: "Jl. Contoh No. 1",
  city: "Semarang",
});
assert.equal(fromSettings.address, "Jl. Contoh No. 1, Semarang");
assert.equal(fromSettings.name, "Pomah Guesthouse");
assert.equal(fromSettings.latitude, -7.0209);
assert.equal(fromSettings.longitude, 110.3881);

const payload = buildMetaLocationPayload("6281234567890", fallback);
assert.deepEqual(payload, {
  messaging_product: "whatsapp",
  to: "6281234567890",
  type: "location",
  location: {
    latitude: -7.0209,
    longitude: 110.3881,
    name: "Pomah Guesthouse",
    address: POMAH_NAP_ADDRESS,
  },
});
assert.throws(() => buildMetaLocationPayload("6281", { ...fallback, latitude: 120 }));
assert.throws(() => buildMetaLocationPayload("6281", { ...fallback, longitude: 200 }));
assert.throws(() => buildMetaLocationPayload("6281", { ...fallback, address: "  " }));

const body = locationShareBody(fallback);
assert.equal(body, `📍 Lokasi: Pomah Guesthouse – ${POMAH_NAP_ADDRESS}`);

const metadata = locationShareMetadata(fallback);
assert.equal(metadata.type, "location");
assert.equal(metadata.media_type, "location");
assert.equal(metadata.is_manual_admin, true);
assert.equal(metadata.source, "admin_inbox");
assert.equal(metadata.latitude, -7.0209);
assert.equal(isStaffOutboundMetadata(metadata), true);
const silence = staffSilenceUntil([
  { direction: "out", sent_at: new Date().toISOString(), metadata },
]);
assert.ok(silence, "kiriman lokasi dihitung balasan staf");

assert.equal(locationSendFailureMessage(true, "HTTP 400"), LOCATION_WINDOW_CLOSED_MESSAGE);
assert.match(LOCATION_WINDOW_CLOSED_MESSAGE, /24 jam/);
assert.match(LOCATION_WINDOW_CLOSED_MESSAGE, /lokasi/i);
assert.equal(locationSendFailureMessage(false, "gateway down"), "gateway down");
assert.equal(locationSendFailureMessage(false, "  "), "Lokasi gagal dikirim.");

const inbound = inboundLocationMetadata({
  type: "location",
  location: { latitude: "-7.021", longitude: "110.388", name: "Tamu", address: "Dekat gerbang" },
});
assert.equal(inbound.type, "location");
assert.equal(inbound.latitude, -7.021);
assert.equal(inbound.longitude, 110.388);
assert.equal(inbound.name, "Tamu");
assert.deepEqual(inboundLocationMetadata({ type: "text" }), {});
assert.deepEqual(
  inboundLocationMetadata({ type: "image", location: { latitude: 1, longitude: 2 } }),
  {},
);

const bubble = readLocationBubble({
  body: "[Lampiran location]",
  metadata: { media_type: "location", ...inbound },
});
assert.equal(bubble?.label, "Lokasi");
assert.equal(bubble?.href, googleMapsPinUrl(-7.021, 110.388));
assert.match(bubble?.href ?? "", /query=-7\.021,110\.388/);
assert.equal(bubble?.caption, "Tamu – Dekat gerbang");
assert.equal(displayMessagePreview("[Lampiran location]"), "📍 Lokasi");
assert.equal(displayMessagePreview("halo"), "halo");
assert.equal(displayMessagePreview(body), body);
assert.equal(shouldHideLocationPlaceholder("[Lampiran location]"), true);
assert.equal(shouldHideLocationPlaceholder("  [Lampiran Location]  "), true);
assert.equal(shouldHideLocationPlaceholder(body), false);

const outboundBubble = readLocationBubble({ body, metadata });
assert.equal(outboundBubble?.label, "Lokasi");
assert.equal(outboundBubble?.href, googleMapsPinUrl(-7.0209, 110.3881));
assert.equal(outboundBubble?.caption, null);

const noCoords = readLocationBubble({
  body: "[Lampiran location]",
  metadata: { media_type: "location" },
});
assert.equal(noCoords?.label, "Lokasi");
assert.equal(noCoords?.href, null);
assert.equal(readLocationBubble({ body: "halo", metadata: { type: "text" } }), null);

const fnSrc = readFileSync("src/admin/functions/whatsapp.functions.ts", "utf8");
assert.match(fnSrc, /export const sendShareLocation/);
assert.match(fnSrc, /export const previewShareLocation/);
assert.match(fnSrc, /requireSupabaseAuth/);
assert.match(fnSrc, /requireWhatsAppStaff/);
assert.match(fnSrc, /sendWhatsAppLocation/);
assert.match(fnSrc, /locationShareMetadata\(pin\)/);
assert.match(fnSrc, /locationSendFailureMessage/);
assert.match(fnSrc, /isMetaReengagementError/);
assert.match(fnSrc, /laterPause\(existingPause, staffPause\)/);
const locationInsert = fnSrc.slice(fnSrc.indexOf("export const sendShareLocation"));
assert.match(locationInsert, /direction: "out",\s*\n\s*from_me: true/);

const metaSrc = readFileSync("src/services/whatsapp-meta.service.ts", "utf8");
assert.match(metaSrc, /export async function sendMetaLocationMessage/);
assert.match(metaSrc, /buildMetaLocationPayload/);
assert.match(readFileSync("src/services/wa-location.ts", "utf8"), /type: "location"/);

const composerSrc = readFileSync("src/admin/modules/whatsapp/wa-reply-composer.tsx", "utf8");
assert.match(composerSrc, /MapPin/);
assert.match(composerSrc, /AlertDialog/);
assert.match(composerSrc, /Bagikan lokasi/);
assert.match(composerSrc, /Kirim lokasi Pomah\?/);
const locationButtons = composerSrc.match(/<LocationButton/g) ?? [];
assert.equal(locationButtons.length, 2, "tombol lokasi di composer rapat dan desktop");

const pageSrc = readFileSync("src/admin/modules/whatsapp/whatsapp-page.tsx", "utf8");
assert.match(pageSrc, /sendShareLocation/);
assert.match(pageSrc, /onShareLocation=\{onShareLocation\}/);
assert.match(pageSrc, /readLocationBubble/);
assert.match(pageSrc, /toast\.error\(res\.error\)/);

console.log("test-wa-location: OK");
