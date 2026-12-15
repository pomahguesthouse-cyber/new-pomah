import assert from "node:assert/strict";
import {
  cashReceivedInPeriod,
  roomsInBooking,
  wibCreatedRange,
  wibDate,
} from "../src/admin/modules/finance/finance-calc";

// Room-night: 3 kamar dihitung 3, kamar batal/expired tidak dihitung, tanpa baris = 1.
assert.equal(roomsInBooking([{ booking_status: "confirmed" }, { booking_status: "confirmed" }, { booking_status: "pending" }]), 3);
assert.equal(roomsInBooking([{ booking_status: "confirmed" }, { booking_status: "cancelled" }, { booking_status: "expired" }]), 1);
assert.equal(roomsInBooking([]), 1);
assert.equal(roomsInBooking(null), 1);

// Tanggal WIB: 2026-09-30 20:00 UTC = 1 Okt WIB.
assert.equal(wibDate("2026-09-30T20:00:00Z"), "2026-10-01");
assert.deepEqual(wibCreatedRange("2026-09-01", "2026-09-30"), {
  gte: "2026-09-01T00:00:00+07:00",
  lt: "2026-10-01T00:00:00+07:00",
});

// Kas: DP September untuk menginap Oktober masuk kas September.
const rows = [
  { created_at: "2026-09-15T03:00:00Z", paid_amount: 500000, status: "confirmed" }, // DP Sep, inap Okt
  { created_at: "2026-09-20T03:00:00Z", paid_amount: "250000", status: "confirmed" },
  { created_at: "2026-09-21T03:00:00Z", paid_amount: 999, status: "expired" },
  { created_at: "2026-09-30T20:00:00Z", paid_amount: 100000, status: "confirmed" }, // 1 Okt WIB
];
assert.equal(cashReceivedInPeriod(rows, "2026-09-01", "2026-09-30"), 750000);
assert.equal(cashReceivedInPeriod(rows, "2026-10-01", "2026-10-31"), 100000);

console.log("✓ finance calc regressions passed");
