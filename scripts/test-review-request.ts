/**
 * Permintaan ulasan Google (7 Des 2026): versi edge function tidak pernah
 * terkirim. Sekarang route pg_cron, satu pesan per booking, teks bebas di
 * jendela 24 jam, template Meta di luar jendela.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  REVIEW_LINK,
  buildReviewRequestText,
  guestFirstName,
  hourWIB,
  planReviewRequest,
  reviewTemplateConfig,
  reviewTemplateLogBody,
  reviewTemplateParams,
  type ReviewCandidate,
} from "../src/services/review-request.service";

const H = 60 * 60_000;
// Senin 7 Des 2026 15.00 WIB.
const NOW = Date.parse("2026-12-07T08:00:00Z");
const TODAY = "2026-12-07";
assert.equal(hourWIB(NOW), 15);

const base: ReviewCandidate = {
  status: "confirmed",
  checkOut: TODAY,
  alreadySent: false,
  hasRecentComplaint: false,
  lastInboundAt: new Date(NOW - 2 * H).toISOString(),
  isStaff: false,
};
const plan = (
  over: Partial<ReviewCandidate> = {},
  opts: Partial<{ nowMs: number; templateConfigured: boolean }> = {},
) =>
  planReviewRequest(
    { ...base, ...over },
    { nowMs: NOW, todayWib: TODAY, templateConfigured: true, ...opts },
  );
const reason = (d: ReturnType<typeof plan>) => (d.send ? `send:${d.channel}` : d.reason);

// Status: booking selesai umumnya tetap "confirmed" — tetap dikirimi.
assert.equal(reason(plan()), "send:text", "confirmed + chat 2 jam lalu → teks bebas");
assert.equal(reason(plan({ status: "checked_out" })), "send:text");
assert.equal(reason(plan({ status: "checked_in" })), "send:text");
for (const s of ["pending", "expired", "cancelled", null])
  assert.equal(reason(plan({ status: s })), "status", String(s));

assert.equal(reason(plan({ checkOut: "2026-12-06" })), "not_checkout_today");
assert.equal(reason(plan({ alreadySent: true })), "already_sent", "satu pesan per booking");
assert.equal(
  reason(plan({ hasRecentComplaint: true })),
  "complaint",
  "tamu yang komplain tidak dimintai ulasan",
);
assert.equal(reason(plan({ isStaff: true })), "staff", "booking uji coba staf dilewati");
assert.equal(
  reason(plan({ handoverPaused: true })),
  "handover",
  "thread yang sedang di-handoff tidak menerima permintaan ulasan",
);

// Jam kirim 13.00–19.59 WIB.
assert.equal(
  reason(plan({}, { nowMs: Date.parse("2026-12-07T05:30:00Z") })),
  "outside_hours",
  "12.30 WIB terlalu cepat",
);
assert.equal(
  reason(plan({}, { nowMs: Date.parse("2026-12-07T06:00:00Z") })),
  "send:text",
  "13.00 WIB boleh",
);
assert.equal(
  reason(plan({}, { nowMs: Date.parse("2026-12-07T13:00:00Z") })),
  "outside_hours",
  "20.00 WIB terlalu malam",
);

// Jendela 24 jam Meta.
assert.equal(
  reason(plan({ lastInboundAt: new Date(NOW - 30 * H).toISOString() })),
  "send:template",
  "lewat jendela → template",
);
assert.equal(
  reason(plan({ lastInboundAt: null })),
  "send:template",
  "booking web, belum pernah chat → template",
);
assert.equal(
  reason(plan({ lastInboundAt: null }, { templateConfigured: false })),
  "window_closed_no_template",
  "tanpa template tidak mengirim pesan yang pasti ditolak Meta",
);

// Nama panggilan dan isi pesan.
assert.equal(guestFirstName("BERLIAN TRIATMA"), "Berlian");
assert.equal(guestFirstName("Bapak Susilo Hadi"), "Susilo");
assert.equal(guestFirstName(""), "");
const text = buildReviewRequestText("syahrul alwi", "Pomah Guesthouse");
assert.match(text, /^Halo Kak Syahrul,/);
assert.ok(text.includes(REVIEW_LINK));
assert.match(buildReviewRequestText(null, "Pomah Guesthouse"), /^Halo Kak, terima kasih/);
assert.deepEqual(reviewTemplateParams("Berlian Triatma"), ["Berlian"]);
assert.deepEqual(reviewTemplateParams(""), ["Kakak"], "parameter template tidak boleh kosong");
assert.match(reviewTemplateLogBody("Berlian"), /template/);

// Konfigurasi template dari env.
assert.equal(reviewTemplateConfig({}), null);
assert.deepEqual(reviewTemplateConfig({ WHATSAPP_REVIEW_TEMPLATE_NAME: " review_request " }), {
  name: "review_request",
  language: "id",
});
assert.deepEqual(
  reviewTemplateConfig({
    WHATSAPP_REVIEW_TEMPLATE_NAME: "review_request",
    WHATSAPP_REVIEW_TEMPLATE_LANG: "en",
  }),
  { name: "review_request", language: "en" },
);

// Kabel: route baru terdaftar, edge function lama hilang, retensi pakai helper bersama.
{
  const route = readFileSync("src/routes/api.cron.review-requests.ts", "utf8");
  assert.match(route, /recordThenSendGuest\(/);
  assert.match(
    route,
    /\.in\("status", \[\.\.\.REVIEW_ELIGIBLE_STATUSES\]\)/,
    "tidak hanya status checked_out",
  );
  assert.match(route, /\.eq\("check_out", todayWib\)/, "tanggal hari ini dalam WIB");
  assert.match(readFileSync("src/routeTree.gen.ts", "utf8"), /'\/api\/cron\/review-requests'/);
  assert.equal(existsSync("supabase/functions/send-review-request/index.ts"), false);
  const retention = readFileSync("src/routes/api.cron.guest-retention.ts", "utf8");
  assert.match(
    retention,
    /recordThenSendGuest\(db, \{ \.\.\.params, label: "guest-retention" \}\)/,
  );
  const outreach = readFileSync("src/services/guest-outreach.ts", "utf8");
  assert.match(outreach, /sendMetaTemplateMessage\(/);
  assert.match(outreach, /send_status: "pending"/, "dicatat sebelum dikirim (dedupe)");
}

// Jadwal artikel SEO dibuang; Explore tetap.
{
  assert.equal(existsSync("src/routes/api.cron.run-article-schedules.ts"), false);
  const sched = readFileSync("src/admin/modules/seo/schedules.functions.ts", "utf8");
  for (const gone of [
    "listSchedules",
    "createSchedule",
    "updateSchedule",
    "deleteSchedule",
    "computeNextRunUTC",
  ]) {
    assert.doesNotMatch(sched, new RegExp(`export (const|function) ${gone}\\b`), gone);
  }
  for (const kept of ["listGeneratedArticles", "createManualEvent", "listActivePublicEvents"]) {
    assert.match(sched, new RegExp(`export const ${kept}\\b`), kept);
  }
  assert.doesNotMatch(readFileSync("src/routes/admin/seo.tsx", "utf8"), /SchedulesManager/);
}

console.log(
  "✓ review request: hari check-out WIB, satu per booking, teks/template; jadwal artikel dibuang",
);
