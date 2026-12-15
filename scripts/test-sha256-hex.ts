/**
 * Memastikan sha256Hex (murni JS) identik dengan node:crypto,
 * termasuk di batas blok padding dan teks non-ASCII.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sha256Hex } from "../src/lib/sha256-hex";
import { fingerprintAction } from "../src/services/manager-chat/pending-actions";

const reference = (text: string): string => createHash("sha256").update(text).digest("hex");

const samples = ["", "abc", "Pomah Guesthouse 🙏", "é".repeat(200)];
for (const length of [55, 56, 57, 63, 64, 65, 119, 120, 1000]) samples.push("x".repeat(length));

for (const sample of samples) assert.equal(sha256Hex(sample), reference(sample));

const args = { booking_code: "PMH-1", amount: 250000, confirmed: true };
const { confirmed: _confirmed, ...rest } = args;
assert.equal(
  fingerprintAction("update_payment_status", args),
  reference(`update_payment_status:${JSON.stringify(rest)}`).slice(0, 24),
);

process.stdout.write("test-sha256-hex: OK\n");
