import assert from "node:assert/strict";
import { findTrainingContext, inferTrainingIntent } from "../src/services/training-retrieval.service";

type Case = {
  message: string;
  expected: string;
};

const cases: Case[] = [
  // Short stays must remain normal daily stays.
  { message: "Saya mau menginap 1 malam", expected: "general" },
  { message: "Saya mau menginap 2 malam", expected: "general" },
  { message: "Tinggal 3 hari", expected: "general" },
  { message: "Sewa 6 malam", expected: "general" },

  // Long stays and explicit package words.
  { message: "Saya mau menginap 7 malam", expected: "inquiry_monthly_rental" },
  { message: "Tinggal 20 hari", expected: "inquiry_monthly_rental" },
  { message: "Sewa 1 minggu", expected: "inquiry_monthly_rental" },
  { message: "Ada harga kost bulanan?", expected: "inquiry_monthly_rental" },
  { message: "Bisa kontrak satu bulan?", expected: "inquiry_monthly_rental" },

  // Booking lifecycle must not collapse into availability.
  { message: "Saya mau booking Deluxe", expected: "booking_request" },
  { message: "Tolong pesan kamar Family", expected: "booking_request" },
  { message: "Saya sudah booking", expected: "booking_status" },
  { message: "Status booking saya bagaimana?", expected: "booking_status" },
  { message: "Kode booking saya mana?", expected: "booking_status" },
  { message: "Mau batal booking", expected: "booking_cancel" },
  { message: "Tolong hapus reservasi saya", expected: "booking_cancel" },
  { message: "Bisa ganti tanggal booking?", expected: "booking_change" },
  { message: "Saya mau reschedule reservasi", expected: "booking_change" },

  // Availability must require an actual availability signal.
  { message: "Masih ada kamar besok?", expected: "availability_check" },
  { message: "Cek ketersediaan Deluxe", expected: "availability_check" },
  { message: "Ada kamar kosong?", expected: "availability_check" },
  { message: "Booking", expected: "general" },

  // Other core intents should remain stable.
  { message: "Harga Deluxe berapa?", expected: "pricing_inquiry" },
  { message: "Ada wifi dan air panas?", expected: "facility_inquiry" },
  { message: "Lokasinya dekat UNNES?", expected: "location_inquiry" },
  { message: "Saya sudah transfer DP", expected: "payment_inquiry" },
  { message: "Kamarnya kotor dan AC rusak", expected: "complaint" },
];

for (const testCase of cases) {
  const actual = inferTrainingIntent(testCase.message);
  assert.equal(
    actual,
    testCase.expected,
    `Intent mismatch for ${JSON.stringify(testCase.message)}: expected ${testCase.expected}, got ${actual}`,
  );
}

// ── Ambang contoh positif (7 Des 2026: 0 dari 2.903 balasan memakai contoh) ──
{
  const thresholds: number[] = [];
  const curatedRows = [
    { id: "hit", user_message: "ada kamar tgl 25?", ideal_assistant_response: "Ada Kak", intent: "availability_check", stage: "availability", similarity: 0.56 },
    { id: "weak", user_message: "fasilitas apa saja", ideal_assistant_response: "AC, WiFi", intent: "facility_inquiry", stage: "facility", similarity: 0.42 },
  ];
  const fakeDb = {
    rpc: async (name: string, args: { match_threshold: number }) => {
      thresholds.push(args.match_threshold);
      if (name === "match_chatbot_training_examples") return { data: curatedRows, error: null };
      return { data: [], error: null };
    },
  } as never;
  const silence = console.info;
  console.info = () => {};
  const found = await findTrainingContext(
    fakeDb,
    { userMessage: "masih ada kamar kosong tanggal 25?" },
    { apiKey: "k", baseUrl: "http://x", model: "m" } as never,
    { limit: 2, queryEmbedding: [0.1] },
  );
  console.info = silence;
  assert.deepEqual(found.map((ex) => ex.id), ["hit"], "contoh relevan (raw 0,56 + boost) harus terpakai");
  assert.ok(thresholds.every((t) => t <= 0.5), "RPC tidak boleh memotong di 0,72 lagi");
}

console.log(`✓ ${cases.length} training retrieval regression cases passed`);
