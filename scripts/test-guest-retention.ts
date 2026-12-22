/**
 * Retensi calon tamu (7 Des 2026): daftar tunggu, permintaan tinggi,
 * tindak lanjut setelah harga, pengingat pembayaran.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEMAND_MIN_GUESTS,
  LEAD_FOLLOWUP_AGENT,
  THANKS_WITH_BOOKING_CTA_REPLY,
  WAITLIST_SOLD_OUT_NOTE,
  addWaitlistTag,
  buildDemandAlertMessage,
  buildLeadFollowupMessage,
  buildPaymentReminderMessage,
  buildUnrecordedPaymentStaffAlert,
  guestSignalledPayment,
  planPaymentReminder,
  buildWaitlistOpenMessage,
  buildWaitlistTag,
  countDemandByNight,
  hasOpenQuote,
  isClosingSmallTalk,
  isPriceQuote,
  isQuietHourWIB,
  isSoldOutReply,
  lastBotReplyWasClosing,
  markWaitlistNotified,
  mentionsWaitlist,
  parseWaitlistTag,
  planDemandAlerts,
  planLeadFollowup,
  planWaitlist,
  shouldRemindPayment,
  soldOutReplyWithWaitlist,
  waitlistEntryFromSlots,
  type ReminderBooking,
  type RetentionMessage,
} from "../src/services/guest-retention.service";
import { checkGuestPaymentSignalSince, expiredBookingClosingNote } from "../src/services/manager-notifier.service";

const H = 60 * 60_000;
const M = 60_000;
// Senin 7 Des 2026 12.00 WIB.
const NOW = Date.parse("2026-12-07T05:00:00Z");
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

// ── Jam tenang WIB ───────────────────────────────────────────────────────
assert.equal(isQuietHourWIB(NOW), false, "12.00 WIB bukan jam tenang");
assert.equal(isQuietHourWIB(Date.parse("2026-12-07T14:30:00Z")), true, "21.30 WIB jam tenang");
assert.equal(isQuietHourWIB(Date.parse("2026-12-06T23:59:00Z")), true, "06.59 WIB jam tenang");
assert.equal(isQuietHourWIB(Date.parse("2026-12-07T01:00:00Z")), false, "08.00 WIB boleh");

// ── Klasifikasi pesan ────────────────────────────────────────────────────
assert.equal(isPriceQuote("Deluxe: 4 kamar tersedia, Rp230.000/malam"), true);
assert.equal(isPriceQuote("Family Room 222, total Rp 500.000/malam"), true);
assert.equal(
  isPriceQuote("Maaf Kak, untuk tanggal 11–12 Des seluruh kamar kami sudah penuh."),
  false,
);
assert.equal(isPriceQuote("Boleh tahu untuk tanggal berapa?"), false);
for (const closing of [
  "terima kasih",
  "Terima kasih kak 🙏",
  "ok kak",
  "siap",
  "nanti saya kabari ya kak",
  "oke deh",
]) {
  assert.equal(isClosingSmallTalk(closing), true, closing);
}
for (const question of [
  "kalau 3 orang bisa?",
  "yang deluxe ada foto?",
  "bisa extra bed ga kak",
  "jadi totalnya berapa",
]) {
  assert.equal(isClosingSmallTalk(question), false, question);
}

// ── 1a. Daftar tunggu ────────────────────────────────────────────────────
{
  const reply = soldOutReplyWithWaitlist("Jumat–Sabtu, 11–12 Desember 2026");
  assert.ok(reply.includes(WAITLIST_SOLD_OUT_NOTE));
  assert.equal(isSoldOutReply(reply), true);
  assert.equal(mentionsWaitlist(reply), true);
  assert.doesNotMatch(
    reply,
    /Terima kasih sudah menghubungi/,
    "penutup lama diganti kalimat daftar tunggu",
  );

  const entry = { checkIn: "2026-12-11", checkOut: "2026-12-12", guests: 4 };
  const tag = buildWaitlistTag(entry);
  assert.equal(tag, "daftar-tunggu 2026-12-11→2026-12-12 4 tamu");
  assert.deepEqual(parseWaitlistTag(tag), entry);
  assert.deepEqual(parseWaitlistTag("daftar-tunggu 2026-12-11→2026-12-12"), {
    ...entry,
    guests: 0,
  });
  assert.equal(
    parseWaitlistTag("daftar-tunggu 2026-12-12→2026-12-11"),
    null,
    "check-out sebelum check-in",
  );
  assert.equal(parseWaitlistTag("vip"), null);
  assert.equal(
    parseWaitlistTag("daftar-tunggu-dikabari 2026-12-11→2026-12-12"),
    null,
    "tag sudah dikabari bukan antrean",
  );

  // Rentang sama tidak digandakan; tag lain tetap.
  const tags = addWaitlistTag(["vip", "daftar-tunggu 2026-12-11→2026-12-12"], entry);
  assert.deepEqual(tags, ["vip", tag]);
  const two = addWaitlistTag(tags, { checkIn: "2026-12-25", checkOut: "2026-12-26", guests: 0 });
  assert.equal(two.length, 3, "tanggal kedua untuk tamu yang sama disimpan juga");

  assert.deepEqual(markWaitlistNotified(two, tag), [
    "vip",
    "daftar-tunggu 2026-12-25→2026-12-26",
    "daftar-tunggu-dikabari 2026-12-11→2026-12-12 4 tamu",
  ]);

  // Slot percakapan → entri.
  assert.deepEqual(
    waitlistEntryFromSlots(
      { checkIn: "2026-12-11", checkOut: "2026-12-12", partialAdults: 3, partialChildren: 1 },
      "2026-12-07",
    ),
    entry,
  );
  assert.deepEqual(
    waitlistEntryFromSlots(
      { checkIn: "2026-12-11", checkOut: "2026-12-12", adults: 2 },
      "2026-12-07",
    ),
    { ...entry, guests: 2 },
  );
  assert.equal(
    waitlistEntryFromSlots({ checkIn: "2026-12-01", checkOut: "2026-12-02" }, "2026-12-07"),
    null,
    "tanggal lewat",
  );
  assert.equal(waitlistEntryFromSlots({}, "2026-12-07"), null);

  // Rencana: lewat → buang; kamar kurang → tunggu; cukup → kabari.
  const deluxe2 = { name: "Deluxe", available: 2, maxGuestsPerRoom: 3 };
  const actions = planWaitlist(
    [
      {
        tag: "a",
        entry: { checkIn: "2026-12-01", checkOut: "2026-12-02", guests: 0 },
        availability: [deluxe2],
      },
      {
        tag: "b",
        entry: { checkIn: "2026-12-11", checkOut: "2026-12-12", guests: 0 },
        availability: [{ ...deluxe2, available: 0 }],
      },
      {
        tag: "c",
        entry: { checkIn: "2026-12-11", checkOut: "2026-12-12", guests: 10 },
        availability: [deluxe2],
      },
      {
        tag: "d",
        entry: { checkIn: "2026-12-11", checkOut: "2026-12-12", guests: 4 },
        availability: [deluxe2],
      },
      {
        tag: "e",
        entry: { checkIn: "2026-12-11", checkOut: "2026-12-12", guests: 0 },
        availability: [deluxe2],
      },
    ],
    "2026-12-07",
  );
  assert.deepEqual(
    actions.map((a) => `${a.kind}:${a.tag}`),
    ["drop:a", "notify:d", "notify:e"],
    "lewat dibuang, penuh/kurang kapasitas menunggu, cukup dikabari",
  );

  const open = buildWaitlistOpenMessage(entry, [deluxe2]);
  assert.match(open, /11–12 Desember 2026/);
  assert.match(open, /Deluxe: 2 kamar/);
  assert.match(open, /belum kami tahan/, "jujur: kamar belum ditahan");
}

// ── 1b. Permintaan tinggi ────────────────────────────────────────────────
{
  const stays = [
    { phone: "a", checkIn: "2026-12-11", checkOut: "2026-12-13", askedAt: iso(-2 * H) },
    { phone: "b", checkIn: "2026-12-11", checkOut: "2026-12-12", askedAt: iso(-5 * 24 * H) },
    { phone: "c", checkIn: "2026-12-11", checkOut: "2026-12-12", askedAt: iso(-1 * H) },
    { phone: "c", checkIn: "2026-12-11", checkOut: "2026-12-12", askedAt: iso(-1 * H) }, // tamu sama
    { phone: "d", checkIn: "2026-12-11", checkOut: "2026-12-12", askedAt: iso(-20 * 24 * H) }, // terlalu lama
    { phone: "e", checkIn: "2026-11-20", checkOut: "2026-11-21", askedAt: iso(-1 * H) }, // malam lewat
  ];
  const demand = countDemandByNight(stays, NOW, "2026-12-07");
  assert.equal(demand.get("2026-12-11"), 3, "3 tamu berbeda dalam 14 hari");
  assert.equal(demand.get("2026-12-12"), 1, "malam kedua hanya tamu a");
  assert.equal(demand.has("2026-11-20"), false);
  assert.equal(demand.has("2026-12-13"), false, "malam check-out tidak dihitung");

  const avail = new Map([
    ["2026-12-11", { available: 2, total: 8 }],
    ["2026-12-12", { available: 1, total: 8 }],
  ]);
  const alerts = planDemandAlerts(demand, avail);
  assert.deepEqual(alerts, [{ night: "2026-12-11", guests: 3, availableRooms: 2, totalRooms: 8 }]);
  assert.equal(
    planDemandAlerts(demand, new Map([["2026-12-11", { available: 6, total: 8 }]])).length,
    0,
    "stok masih banyak",
  );
  assert.equal(DEMAND_MIN_GUESTS, 3);
  const msg = buildDemandAlertMessage(alerts[0], (d) => d);
  assert.match(msg, /PERMINTAAN TINGGI 2026-12-11/);
  assert.match(msg, /sisa 2 dari 8 kamar/);
}

// ── 2. Tindak lanjut ─────────────────────────────────────────────────────
{
  const quote =
    "Untuk tanggal 12–13 Desember: Deluxe 4 kamar, Rp230.000/malam. Kakak mau pilih yang mana?";
  const base = (extra: RetentionMessage[] = [], quoteAgo = 3 * H): RetentionMessage[] => [
    {
      direction: "in",
      body: "halo kak masih ada kamar tgl 12 desember?",
      sent_at: iso(-quoteAgo - M),
    },
    {
      direction: "out",
      body: quote,
      sent_at: iso(-quoteAgo),
      metadata: { agent_key: "front-office" },
    },
    ...extra,
  ];
  const plan = (
    messages: RetentionMessage[],
    over: Partial<Parameters<typeof planLeadFollowup>[0]> = {},
  ) => planLeadFollowup({ messages, nowMs: NOW, bookedSinceQuote: false, blocked: false, ...over });

  assert.deepEqual(plan(base()).send, true, "harga lalu diam 3 jam → tindak lanjut");
  assert.equal((plan(base([], 1 * H)) as { reason: string }).reason, "too_soon");
  assert.equal(
    plan(
      base([{ direction: "in", body: "nanti saya diskusi dulu ya kak", sent_at: iso(-170 * M) }]),
    ).send,
    true,
  );
  assert.equal(
    (
      plan(base([{ direction: "in", body: "kalau 3 orang muat?", sent_at: iso(-170 * M) }])) as {
        reason: string;
      }
    ).reason,
    "guest_continued",
  );
  assert.equal(
    (
      plan(
        base([
          { direction: "in", body: "terima kasih kak", sent_at: iso(-170 * M) },
          { direction: "out", body: THANKS_WITH_BOOKING_CTA_REPLY, sent_at: iso(-169 * M) },
        ]),
      ) as { reason: string }
    ).reason,
    "cta_sent",
    "penutup sudah mengajak booking → tidak menindaklanjuti lagi",
  );
  assert.equal(
    (
      plan(
        base([
          {
            direction: "out",
            body: "Halo Kak, mau memastikan…",
            sent_at: iso(-30 * M),
            metadata: { agent: LEAD_FOLLOWUP_AGENT },
          },
        ]),
      ) as {
        reason: string;
      }
    ).reason,
    "already_followed_up",
  );
  assert.equal(
    (
      plan(
        base([
          {
            direction: "out",
            body: "bisa kak",
            sent_at: iso(-170 * M),
            metadata: { is_manual_admin: true },
          },
        ]),
      ) as {
        reason: string;
      }
    ).reason,
    "admin_engaged",
  );
  assert.equal(
    (
      plan(
        base([
          {
            direction: "out",
            body: "Booking-nya sudah kami buat. Kode booking: PG-ABCDE",
            sent_at: iso(-170 * M),
          },
        ]),
      ) as {
        reason: string;
      }
    ).reason,
    "booked",
  );
  assert.equal(
    (plan(base([], 23 * H)) as { reason: string }).reason,
    "window_closed",
    "lewat 22 jam dari pesan tamu",
  );
  assert.equal((plan(base(), { bookedSinceQuote: true }) as { reason: string }).reason, "booked");
  assert.equal((plan(base(), { blocked: true }) as { reason: string }).reason, "blocked");
  assert.equal((plan(base(), { aiPausedUntil: iso(H) }) as { reason: string }).reason, "ai_paused");
  assert.equal(
    (plan(base(), { bookingState: "AWAITING_NAME" }) as { reason: string }).reason,
    "booking_flow_active",
  );
  assert.equal(plan(base(), { bookingState: "IDLE" }).send, true);
  {
    const night = Date.parse("2026-12-07T14:30:00Z"); // 21.30 WIB
    const msgs: RetentionMessage[] = [
      { direction: "in", body: "ada kamar?", sent_at: new Date(night - 3 * H - M).toISOString() },
      { direction: "out", body: quote, sent_at: new Date(night - 3 * H).toISOString() },
    ];
    assert.equal((plan(msgs, { nowMs: night }) as { reason: string }).reason, "quiet_hours");
  }
  // Balasan "penuh" bukan harga.
  assert.equal(
    (
      plan([
        { direction: "in", body: "tgl 11 ada?", sent_at: iso(-3 * H - M) },
        { direction: "out", body: soldOutReplyWithWaitlist("11–12 Des"), sent_at: iso(-3 * H) },
      ]) as { reason: string }
    ).reason,
    "no_quote",
  );

  const withDates = buildLeadFollowupMessage({ checkIn: "2026-12-12", checkOut: "2026-12-13" });
  assert.match(withDates, /12–13 Desember 2026/);
  assert.match(withDates, /tidak apa-apa/);
  assert.doesNotMatch(buildLeadFollowupMessage(null), /untuk Sabtu|undefined/);
}

// ── Penutup dengan ajakan ────────────────────────────────────────────────
{
  const quote = { direction: "out", body: "Deluxe Rp230.000/malam, mau saya bantu proses?" };
  assert.equal(hasOpenQuote([quote, { direction: "in", body: "terima kasih" }]), true);
  assert.equal(
    hasOpenQuote([{ direction: "out", body: "Halo Kak, ada yang bisa dibantu?" }]),
    false,
  );
  assert.equal(
    hasOpenQuote([
      quote,
      { direction: "out", body: "Booking-nya sudah kami buat ya, Kode booking: PG-ABCDE" },
    ]),
    false,
  );
  assert.equal(
    hasOpenQuote([quote, { direction: "out", body: THANKS_WITH_BOOKING_CTA_REPLY }]),
    false,
    "ajakan sekali saja",
  );
  assert.equal(
    lastBotReplyWasClosing([{ direction: "out", body: THANKS_WITH_BOOKING_CTA_REPLY }]),
    true,
  );
  assert.equal(
    lastBotReplyWasClosing([
      {
        direction: "out",
        body: "Sama-sama, Kak 🙏 Kalau ada yang ingin ditanyakan lagi, kabari kami kapan saja ya.",
      },
    ]),
    true,
  );
  assert.equal(lastBotReplyWasClosing([quote]), false);
}

// ── 3. Pengingat pembayaran ──────────────────────────────────────────────
{
  const booking = (over: Partial<ReminderBooking> = {}): ReminderBooking => ({
    id: "b1",
    reference_code: "PG-ABCDE",
    status: "pending",
    payment_status: "unpaid",
    payment_method: "transfer",
    expires_at: iso(20 * M),
    check_in: "2026-12-12",
    check_out: "2026-12-13",
    total_amount: 230000,
    ...over,
  });
  assert.equal(shouldRemindPayment(booking(), NOW, false), true, "sisa 20 menit → ingatkan");
  assert.equal(shouldRemindPayment(booking(), NOW, true), false, "sudah diingatkan");
  assert.equal(
    shouldRemindPayment(booking({ expires_at: iso(40 * M) }), NOW, false),
    false,
    "masih 40 menit",
  );
  assert.equal(
    shouldRemindPayment(booking({ expires_at: iso(2 * M) }), NOW, false),
    false,
    "terlalu mepet",
  );
  assert.equal(
    shouldRemindPayment(booking({ payment_status: "partial" }), NOW, false),
    false,
    "sudah DP",
  );
  assert.equal(shouldRemindPayment(booking({ status: "confirmed" }), NOW, false), false);
  assert.equal(
    shouldRemindPayment(booking({ payment_method: "onsite" }), NOW, false),
    false,
    "bayar di tempat",
  );
  assert.equal(shouldRemindPayment(booking({ expires_at: null }), NOW, false), false);

  // Insiden 22 Des 2026 (PG-QQ75C): bukti transfer masuk 15.33, pengingat tetap terkirim 16.10.
  const proof = [{ body: "[Tamu mengirim lampiran bukti transfer pembayaran]", metadata: { payment_proof_candidate: true } }];
  assert.equal(guestSignalledPayment(proof), true, "lampiran bukti transfer");
  assert.equal(guestSignalledPayment([{ body: "Ini sudah aku tf kak", metadata: {} }]), true);
  assert.equal(guestSignalledPayment([{ body: "sudah DP ya kak", metadata: null }]), true);
  assert.equal(guestSignalledPayment([{ body: "Nanti jam 4 kurang aku sampe ya kak", metadata: {} }]), false);
  assert.equal(guestSignalledPayment([{ body: "nanti aku transfer ya kak", metadata: {} }]), false);
  assert.equal(guestSignalledPayment([{ body: "no reknya masih sama kak?", metadata: {} }]), false);
  assert.equal(planPaymentReminder(booking(), NOW, false, false), "remind");
  assert.equal(planPaymentReminder(booking(), NOW, false, true), "staff_check", "sudah transfer → staf, bukan tamu");
  assert.equal(planPaymentReminder(booking(), NOW, true, true), "skip");
  assert.equal(planPaymentReminder(booking({ payment_status: "paid" }), NOW, false, true), "skip");
  const staffAlert = buildUnrecordedPaymentStaffAlert(booking({ expires_at: "2026-12-07T05:35:00Z" }), "Fadia Ayu");
  assert.match(staffAlert, /Fadia Ayu/);
  assert.match(staffAlert, /PG-ABCDE/);
  assert.match(staffAlert, /12\.35 WIB/);
  assert.match(staffAlert, /ditahan sampai staf menandai lunas atau membatalkan/);
  assert.doesNotMatch(staffAlert, /batal otomatis/);
  const cron = readFileSync("src/routes/api.cron.guest-retention.ts", "utf8");
  assert.match(cron, /planPaymentReminder\(/);
  assert.match(cron, /payment-unrecorded:/, "staf dikabari lewat push sekali per booking");
  assert.doesNotMatch(cron, /shouldRemindPayment\(/, "cron tidak melewati pemeriksaan bukti transfer");

  assert.match(expiredBookingClosingNote(false), /tanpa pembayaran/);
  assert.doesNotMatch(expiredBookingClosingNote(true), /tanpa pembayaran|Follow up tamu/);
  assert.match(expiredBookingClosingNote(true), /Cek mutasi rekening/);
  assert.equal(await checkGuestPaymentSignalSince(null as never, null, null, null), "none");
  const brokenDb = {
    from: (_table: string) => ({
      select: (_columns: string) => ({
        limit: (_count: number) => ({
          eq: (_column: string, _value: string) => Promise.resolve({ data: null, error: { message: "database down" } }),
        }),
      }),
    }),
  };
  assert.equal(
    await checkGuestPaymentSignalSince(brokenDb as never, "guest-id", null, null),
    "unknown",
    "database yang gagal dibaca harus menahan booking",
  );

  const full = buildPaymentReminderMessage(booking({ expires_at: "2026-12-07T05:35:00Z" }));
  assert.match(full, /PG-ABCDE/);
  assert.match(full, /12\.35 WIB/, "jam batas dalam WIB");
  assert.match(full, /Total yang perlu ditransfer Rp230\.000/, "1–2 malam wajib lunas");
  const dp = buildPaymentReminderMessage(
    booking({ check_out: "2026-12-15", total_amount: 690000 }),
  );
  assert.match(dp, /Minimal DP Rp345\.000 \(total Rp690\.000\)/, "3+ malam boleh DP 50%");
  assert.match(dp, /otomatis batal/);
}

// ── Kabel: tool, autoreply, cron, notifier ───────────────────────────────
{
  const tool = readFileSync("src/tools/availability.tool.ts", "utf8");
  assert.match(tool, /replyToGuest = soldOutReplyWithWaitlist\(periode\)/);
  assert.doesNotMatch(
    tool,
    /JANGAN menawarkan[^"]*waitlist/,
    "agen tidak lagi dilarang menyebut daftar tunggu",
  );

  const auto = readFileSync("src/services/wa-autoreply.service.ts", "utf8");
  assert.match(auto, /registerWaitlistForThread\(/);
  assert.match(auto, /isSoldOutReply\(finalReply\) && mentionsWaitlist\(finalReply\)/);
  assert.match(auto, /hasOpenQuote\(rollingMessages\)/);
  assert.match(auto, /lastBotReplyWasClosing\(rollingMessages\)/);

  const cron = readFileSync("src/routes/api.cron.guest-retention.ts", "utf8");
  for (const fn of ["runPaymentReminders", "runLeadFollowups", "runWaitlist", "runDemandAlerts"]) {
    assert.match(cron, new RegExp(`phase\\("[a-z_]+", \\(\\) => ${fn}\\(`), fn);
  }
  assert.match(cron, /room_type_availability_detail/, "ketersediaan dari RPC yang sama dengan bot");
  assert.match(readFileSync("src/routeTree.gen.ts", "utf8"), /'\/api\/cron\/guest-retention'/);
  assert.match(
    readFileSync("src/services/manager-notifier.service.ts", "utf8"),
    /export async function notifyStaffAction/,
  );
}

// ── Pencatatan daftar tunggu (IO dengan DB palsu) ────────────────────────
{
  const { registerWaitlistForThread } = await import("../src/services/guest-retention-store");
  const { formatStayEcho } = await import("../src/lib/id-date");
  // Tanggal di masa depan relatif terhadap jam sistem, supaya tes tidak kedaluwarsa.
  const day = (n: number) => new Date(Date.now() + n * 24 * H + 7 * H).toISOString().slice(0, 10);
  const ci = day(10);
  const co = day(11);
  const reply = soldOutReplyWithWaitlist(formatStayEcho(ci, co));

  const fake = (dbSlots: Record<string, unknown> | null, tags: string[] = []) => {
    const state = { tags: [...tags] };
    const db = {
      from: (table: string) => {
        const q: any = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data: table === "wa_booking_states" ? { slots: dbSlots } : { tags: state.tags },
            error: null,
          }),
          update: (row: { tags: string[] }) => ({
            eq: async () => {
              state.tags = row.tags;
              return { error: null };
            },
          }),
        };
        return q;
      },
    };
    return { db, state };
  };

  // Jalur cepat: slot memori cocok dengan balasan.
  {
    const { db, state } = fake(null, ["vip"]);
    const tag = await registerWaitlistForThread(db, {
      threadId: "t1",
      phone: "628111",
      reply,
      memSlots: { checkIn: ci, checkOut: co, partialAdults: 2 },
    });
    assert.equal(tag, `daftar-tunggu ${ci}→${co} 2 tamu`);
    assert.deepEqual(state.tags, ["vip", tag]);
  }
  // Jalur agent: slot memori basi (tanggal lain), slot DB cocok → pakai DB.
  {
    const { db, state } = fake({ checkIn: ci, checkOut: co });
    const tag = await registerWaitlistForThread(db, {
      threadId: "t1",
      phone: "628111",
      reply,
      memSlots: { checkIn: day(20), checkOut: day(21) },
    });
    assert.equal(tag, `daftar-tunggu ${ci}→${co}`);
    assert.equal(state.tags.length, 1);
  }
  // Tidak ada slot yang cocok dengan balasan → tidak dicatat sama sekali.
  {
    const { db, state } = fake({ checkIn: day(20), checkOut: day(21) });
    const tag = await registerWaitlistForThread(db, {
      threadId: "t1",
      phone: "628111",
      reply,
      memSlots: null,
    });
    assert.equal(tag, null, "tanggal salah lebih buruk daripada tidak dicatat");
    assert.deepEqual(state.tags, []);
  }
  // Dicatat dua kali untuk tanggal yang sama → tetap satu tag.
  {
    const { db, state } = fake(null, [`daftar-tunggu ${ci}→${co}`]);
    await registerWaitlistForThread(db, {
      threadId: "t1",
      phone: "628111",
      reply,
      memSlots: { checkIn: ci, checkOut: co },
    });
    assert.equal(state.tags.length, 1);
  }
}

console.log("✓ guest retention: daftar tunggu, permintaan tinggi, tindak lanjut, pengingat bayar");
