# Pengukuran model ringkasan WhatsApp — 11/12/2026

## Perubahan dan batas cakupan

- Default bersama: `google/gemini-3.1-flash-lite`, model Flash-Lite yang tersedia di katalog workspace (`workspace_models: included`).
- Berlaku untuk ringkasan otomatis, cron, regenerasi terstruktur manual, serta kedua tugas ringkasan manual (teks dan ekstraksi JSON).
- Model balasan tamu, klasifikasi intent, OCR pembayaran, embedding, cooldown, ukuran jendela dan batas keluaran tetap tidak diubah.
- Override `SUMMARY_AI_MODEL` dan endpoint non-Gateway tetap dipertahankan.
- Default ringkasan otomatis sebelumnya **sudah** `google/gemini-2.5-flash-lite`, alias lama yang dilayani sebagai 3.1 Flash-Lite. Karena itu perubahan nama default otomatis bukan penghematan baru.
- Ringkasan manual sebelumnya menggunakan model balasan melalui `callAI`; sekarang khusus Flash-Lite. Fallback konfigurasi cron dan regenerasi manual juga diselaraskan. Ini bukan bukti penghematan seluruh trafik produksi.
- Tidak ada publish, perubahan data tamu, atau pengiriman WhatsApp nyata.

## Metode

Tiga percakapan sintetis: permintaan Deluxe untuk dua tamu, pembayaran DP belum diverifikasi, serta koreksi tanggal tamu yang bertentangan dengan jawaban bot. Prompt dibangun oleh `buildSummaryPrompt` aplikasi.

Pada setiap pasangan, kedua model menerima prompt identik, suhu 0,2, JSON output, dan batas 700 token. Pembanding `google/gemini-3.8-flash` adalah penerus fallback Flash lama. Kredit di bawah diambil langsung dari log Gateway berdasarkan run ID, bukan perkiraan panjang teks.

### Perbandingan terkontrol: penalaran dimatikan untuk kedua model

Pengaturan ini hanya untuk pengukuran, **tidak** diterapkan ke model balasan atau konfigurasi produksi. Tujuannya membandingkan ringkasan valid tanpa mencampur biaya penalaran default pembanding.

| Kasus | Token masukan sama | Flash: token keluaran | Lite: token keluaran | Kredit Flash | Kredit Lite |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ketersediaan | 505 | 215 | 211 | 0,004740 | 0,001771 |
| DP belum diverifikasi | 525 | 201 | 202 | 0,004590 | 0,001737 |
| Koreksi tanggal | 545 | 244 | 236 | 0,005295 | 0,001961 |
| Total | 1.575 | 660 | 649 | **0,014625** | **0,005469** |

Pengurangan kredit sampel: **0,009156 atau 62,6%**. Kedua model: **3/3 JSON valid** yang mempertahankan nama, jumlah tamu dan tanggal terakhir tamu, tanpa mengklaim booking terkonfirmasi. Ini sampel kecil, bukan proyeksi penghematan bulanan atau pengukuran sebelum/sesudah produksi.

Run ID (Flash lalu Lite):

- Ketersediaan: `01a26309-e92c-7522-b723-1e3532d85a7b`, `01a26309-f21a-7d44-9357-77f38e65bfe1`.
- DP: `01a26309-f7c8-7577-aeb1-9c4edefff12c`, `01a2630a-013f-7be3-98f0-391603c4491b`.
- Koreksi tanggal: `01a2630a-0472-74a4-8c69-4c880fff50d7`, `01a2630a-0edc-7aa4-9673-b5a00fa44a7a`.
- Waktu log Gateway: 02:58:45–02:58:54 UTC.

### Run awal: penalaran default, batas produksi tetap 700 token

Flash menghabiskan 670–672 token untuk penalaran dan menghasilkan JSON terpotong pada ketiga kasus. Lite menghasilkan 3/3 ringkasan valid.

- Flash: **0,036045** kredit.
- Lite: **0,005439** kredit.
- Selisih **84,9%**, tetapi **bukan** perbandingan ringkasan sukses yang setara; jangan gunakan sebagai klaim penghematan model.
- Run awal skrip keluar **1**, karena saat itu assertion mensyaratkan kualitas kedua model. Skrip kemudian diperbaiki agar menyatakan kualitas pembanding secara terpisah dan tetap mewajibkan semua hasil Lite lulus; tidak menyembunyikan kegagalan pembanding.

## Verifikasi

- `test:wa-summary-model`, `test:wa-summary-policy`, `test:wa-summary-io`, `test:summary-window`, `test:wa-dec11-regressions`: exit **0**.
- Seluruh `test:wa-refactor`: exit **0**.
- `measure:wa-summary-model --confirm-paid --disable-reasoning`: exit **0**, kualitas pembanding 3/3 dan Lite 3/3.
- Jalur aplikasi `generateSessionSummary` juga dipanggil nyata dengan percakapan sintetis: nama, jumlah tamu dan tanggal terbaca benar; tidak menulis database atau mengirim WA.
- Lint file yang berubah: exit **0**, tanpa error; warning lama/formatting masih ada pada file existing.
- Build terbaru setelah perubahan kode: **build OK**, 02:58:38 UTC.
- Percakapan WhatsApp pelanggan nyata dan penghematan ledger produksi setelah publish belum diuji.

## Mengulang pengukuran

`bun run measure:wa-summary-model --confirm-paid --disable-reasoning` menjalankan enam panggilan berbayar. Hasil sintetis dan run ID ditulis ke `/tmp/wa-summary-benchmark-controlled.json`; ambil biaya aktual masing-masing dari log Gateway. Tanpa `--confirm-paid`, skrip berhenti sebelum memanggil model. Pengukuran berbayar tidak dimasukkan ke suite regresi otomatis.