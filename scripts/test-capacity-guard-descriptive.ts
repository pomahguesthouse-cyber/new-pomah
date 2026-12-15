/**
 * Regresi: guard kapasitas kombinasi tidak boleh membuang balasan normal
 * hanya karena deskripsi kamar menyebut "bisa tambah extra bed".
 */
import assert from "node:assert/strict";
import { analyzeCombinationLine, guardCombinationCapacity } from "../src/services/wa-autoreply/combination-capacity-guard";

const rooms = [
  { name: "Deluxe Room", capacity: 2, extraBedCapacity: 1 },
  { name: "Family Room", capacity: 4, extraBedCapacity: 1 },
  { name: "Single Room", capacity: 1, extraBedCapacity: 0 },
];
const stay = { checkIn: "2026-12-12", checkOut: "2026-12-13" };

// Deskripsi fasilitas bukan opsi kombinasi.
assert.equal(analyzeCombinationLine("Deluxe Room — kapasitas 2 orang, bisa tambah extra bed", rooms), null);
assert.equal(analyzeCombinationLine("Family Room (extra bed tersedia)", rooms), null);
// Penawaran nyata tetap terbaca.
assert.ok(analyzeCombinationLine("Deluxe Room + 1 extra bed", rooms));
assert.ok(analyzeCombinationLine("1 Family Room + 1 Deluxe Room", rooms));

const normal =
  "Untuk tanggal 12 Des yang tersedia:\n" +
  "• Deluxe Room — kapasitas 2 orang, bisa tambah extra bed. Rp350.000/malam\n" +
  "• Family Room — kapasitas 4 orang. Rp600.000/malam\nMau pilih yang mana, Kak?";
for (const guests of [2, 3, 4]) {
  const r = guardCombinationCapacity(normal, rooms, guests, stay);
  assert.equal(r.fallback, false, `${guests} tamu: balasan normal tidak boleh diganti fallback`);
  assert.equal(r.text, normal);
}

// Klaim "kapasitas 4" = kapasitas standar kombinasi → bukan klaim palsu.
const std = "Opsi: 2 Deluxe Room + 1 extra bed, kapasitas 4 orang (5 dengan extra bed). Rp800.000/malam";
assert.equal(guardCombinationCapacity(std, rooms, 5, stay).removed, 0);

// Kombinasi yang memang kurang tetap dibuang; opsi kamar lain di balasan dipertahankan.
const mixed =
  "Pilihan untuk 7 tamu:\n• Family Room + Single Room + 1 extra bed\n• Family Room + Deluxe Room + 1 extra bed\nMau yang mana, Kak?";
const m = guardCombinationCapacity(mixed, rooms, 7, stay);
assert.equal(m.removed, 1, "opsi kapasitas 6 dibuang");
assert.equal(m.fallback, false);
assert.ok(m.text.includes("Family Room + Deluxe Room"));

// Semua kombinasi kurang dan tidak ada opsi kamar tersisa → tetap fail-closed.
const allBad = "Untuk 7 tamu bisa pakai Family Room + Single Room + 1 extra bed ya Kak.";
assert.equal(guardCombinationCapacity(allBad, rooms, 7, stay).fallback, true);

console.log("✓ capacity guard descriptive regressions passed");
