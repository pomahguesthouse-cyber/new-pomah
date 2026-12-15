/**
 * Alert staf: bawaan push aplikasi saja (keputusan pemilik 7 Des 2026).
 * WhatsApp ke staf hanya bila STAFF_ALERT_WHATSAPP=on.
 *
 * Menjalankan notifier sungguhan dengan DB palsu: tidak boleh ada baris
 * notification_logs channel "wa", push sekali per event, dan push tetap jalan
 * walau tidak ada pengelola/super admin bernomor WA.
 */
import assert from "node:assert/strict";

delete process.env.STAFF_ALERT_WHATSAPP;

const {
  notifyBotLoop,
  notifyBookingStuck,
  notifyComplaint,
  notifyRpcFailure,
  notifyPaymentProof,
  staffAlertWhatsAppEnabled,
} = await import("../src/services/manager-notifier.service");
const { selectStaffPushRecoveryBookings, staffPushDedupeKey } =
  await import("../src/services/staff-booking-alert");
const { recoverStaffBookingAlerts } = await import("../src/services/staff-booking-alert-recovery");

type Row = Record<string, any>;

function fakeDb(seed: { managers?: Row[]; complaints?: Row[]; logs?: Row[] } = {}) {
  const tables: Record<string, Row[]> = {
    notification_logs: [...(seed.logs ?? [])],
    property_managers: seed.managers ?? [],
    guest_complaints: seed.complaints ?? [],
    properties: [{ wpp_token: null, created_at: "2026-01-01" }],
    rpc_failure_events: [],
  };
  const pushes: Row[] = [];

  function builder(table: string) {
    tables[table] ??= [];
    const filters: Array<(r: Row) => boolean> = [];
    let pendingInsert: Row | null = null;
    let pendingUpdate: Row | null = null;
    const rows = () => tables[table].filter((r) => filters.every((f) => f(r)));
    const b: any = {
      select: () => b,
      order: () => b,
      limit: () => b,
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), b),
      neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), b),
      gte: () => b,
      lte: () => b,
      in: (k: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[k])), b),
      insert: (row: Row) => {
        pendingInsert = row;
        return b;
      },
      update: (row: Row) => {
        pendingUpdate = row;
        return b;
      },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      single: async () => {
        if (pendingInsert) {
          const row = pendingInsert;
          pendingInsert = null;
          const dup = tables[table].some(
            (r) => r.dedupe_key && r.dedupe_key === row.dedupe_key && r.channel === row.channel,
          );
          if (dup)
            return {
              data: null,
              error: { message: "duplicate key value violates unique constraint" },
            };
          const saved = { id: `id-${tables[table].length + 1}`, ...row };
          tables[table].push(saved);
          return { data: { id: saved.id }, error: null };
        }
        return { data: rows()[0] ?? null, error: null };
      },
      then: (resolve: (v: unknown) => unknown) => {
        if (pendingInsert) {
          tables[table].push({ id: `id-${tables[table].length + 1}`, ...pendingInsert });
          pendingInsert = null;
          return Promise.resolve({ data: null, error: null, count: 1 }).then(resolve);
        }
        if (pendingUpdate) {
          for (const r of rows()) Object.assign(r, pendingUpdate);
          pendingUpdate = null;
          return Promise.resolve({ data: null, error: null }).then(resolve);
        }
        return Promise.resolve({ data: rows(), error: null, count: rows().length }).then(resolve);
      },
    };
    return b;
  }

  const db = {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Row) => {
      if (fn === "enqueue_staff_push") pushes.push(args.p_payload);
      return { data: null, error: null };
    },
  };
  return { db, tables, pushes };
}

const waRows = (t: Record<string, Row[]>) => t.notification_logs.filter((r) => r.channel === "wa");

// ── Saklar ───────────────────────────────────────────────────────────────
assert.equal(staffAlertWhatsAppEnabled({}), false, "bawaan: WA staf mati");
assert.equal(staffAlertWhatsAppEnabled({ STAFF_ALERT_WHATSAPP: "" }), false);
assert.equal(staffAlertWhatsAppEnabled({ STAFF_ALERT_WHATSAPP: "off" }), false);
for (const on of ["on", "ON", "true", "1", "yes", "ya"]) {
  assert.equal(staffAlertWhatsAppEnabled({ STAFF_ALERT_WHATSAPP: on }), true, on);
}

const superAdmin = {
  id: "sa-1",
  name: "Faizal",
  phone: "6281200000001",
  role: "super_admin",
  is_active: true,
};
const manager = {
  id: "m-1",
  name: "Staf",
  phone: "6281200000002",
  role: "booking_manager",
  is_active: true,
};

// ── Bot macet: push sekali, tanpa WA ─────────────────────────────────────
{
  const { db, tables, pushes } = fakeDb({ managers: [superAdmin] });
  const loop = {
    phone: "6281299999999",
    threadId: null,
    toolName: "check_room_availability",
    repeatCount: 3,
  };
  await notifyBotLoop(db as never, loop);
  await notifyBotLoop(db as never, loop);
  assert.equal(pushes.length, 1, "bot_loop: satu push per jendela dedupe");
  assert.equal(pushes[0].kind, "bot_loop");
  assert.equal(waRows(tables).length, 0, "bot_loop: tidak ada kiriman WA");
}

// ── Booking macet: return true hanya saat push pertama ──────────────────
{
  const { db, tables, pushes } = fakeDb({ managers: [superAdmin] });
  const stuck = {
    phone: "6281299999999",
    state: "AWAITING_NAME",
    stuckSeconds: 120,
    lastInboundBody: "halo",
    lastInboundAt: "2026-12-07T01:00:00Z",
    episodeStartAt: "2026-12-07T01:00:00Z",
    threadId: null,
  };
  assert.equal(await notifyBookingStuck(db as never, stuck), true);
  assert.equal(
    await notifyBookingStuck(db as never, stuck),
    false,
    "episode sama tidak dipush ulang",
  );
  assert.equal(pushes.length, 1);
  assert.equal(waRows(tables).length, 0, "booking_stuck: tidak ada kiriman WA");
}

// ── Komplain: push tetap jalan walau tidak ada pengelola bernomor ───────
{
  const { db, tables, pushes } = fakeDb({
    managers: [{ ...manager, phone: null }],
    complaints: [
      {
        id: "c-1",
        guest_name: "Tamu",
        phone: "6281299999999",
        category: "kebersihan",
        message: "kamar kotor",
        created_at: "2026-12-07T01:00:00Z",
      },
    ],
  });
  await notifyComplaint(db as never, "c-1");
  assert.equal(pushes.length, 1, "komplain: push walau tak ada nomor WA pengelola");
  assert.equal(waRows(tables).length, 0);
}

// ── Error RPC: push walau tidak ada super admin ──────────────────────────
{
  const { db, tables, pushes } = fakeDb({ managers: [] });
  await notifyRpcFailure(db as never, { rpcName: "create_booking", errorMessage: "boom" });
  assert.equal(pushes.length, 1, "rpc_failure: push walau tak ada super admin");
  assert.equal(waRows(tables).length, 0);
}

// ── Bukti transfer: push dari jalur tool, tidak dobel dengan jalur inbound ─
{
  const { db, tables, pushes } = fakeDb({ managers: [superAdmin] });
  await notifyPaymentProof(
    db as never,
    {
      threadId: null,
      phone: "6281299999999",
      guestName: "Tamu",
      imageUrl: "https://example.com/tf.jpg",
      messageId: "agent:1",
    } as never,
  );
  assert.equal(pushes.length, 1, "bukti transfer (tool CC): satu push");
  assert.equal(waRows(tables).length, 0);

  const inbound = fakeDb({
    managers: [superAdmin],
    logs: [
      { id: "x", dedupe_key: "payment_proof:wamid-9:inbound", channel: "push", status: "sent" },
    ],
  });
  await notifyPaymentProof(
    inbound.db as never,
    {
      threadId: null,
      phone: "6281299999999",
      guestName: "Tamu",
      imageUrl: "https://example.com/tf.jpg",
      messageId: "wamid-9",
    } as never,
  );
  assert.equal(inbound.pushes.length, 0, "bukti transfer inbound sudah dipush — jangan dobel");
  assert.equal(waRows(inbound.tables).length, 0);
}

// ── Pemulihan alert booking baru, mode push ──────────────────────────────
{
  const now = Date.parse("2026-12-07T05:00:00Z");
  const bookings = [
    { id: "b-new", status: "confirmed", created_at: "2026-12-07T04:00:00Z" },
    { id: "b-pushed", status: "confirmed", created_at: "2026-12-07T04:00:00Z" },
    { id: "b-cancel", status: "cancelled", created_at: "2026-12-07T04:00:00Z" },
    { id: "b-too-new", status: "confirmed", created_at: "2026-12-07T04:59:30Z" },
  ];
  const logs = [
    { dedupe_key: staffPushDedupeKey("b-pushed"), channel: "push", status: "sent" },
    // Log WA lama yang gagal tidak membuat booking dianggap sudah dialertkan.
    { dedupe_key: "new_booking:b-new:m-1", channel: "wa", status: "failed", attempts: 3 },
  ];
  assert.deepEqual(selectStaffPushRecoveryBookings({ bookings, logs, now }), ["b-new"]);

  const notified: string[] = [];
  const recoveryDb = {
    from: (table: string) => {
      const data =
        table === "bookings"
          ? bookings
          : table === "property_managers"
            ? [manager]
            : table === "notification_logs"
              ? logs
              : [];
      const q: any = {
        select: () => q,
        neq: () => q,
        gte: () => q,
        lte: () => q,
        order: () => q,
        limit: () => q,
        eq: () => q,
        in: () => q,
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data, error: null }).then(resolve),
      };
      return q;
    },
  };
  const res = await recoverStaffBookingAlerts(recoveryDb as never, {
    now: () => now,
    whatsappEnabled: false,
    notify: async (_db, id) => {
      notified.push(id);
    },
  });
  assert.equal(res.ok, true);
  // bookings query di DB palsu tidak memfilter, jadi selector yang memfilter.
  assert.deepEqual(notified, ["b-new"], "mode push: hanya booking tanpa log push");
}

console.log("✓ staff alerts: push saja secara bawaan, WA hanya bila STAFF_ALERT_WHATSAPP=on");
