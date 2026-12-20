# Moota build failure

- [x] Isolate HMAC signature verification from browser-safe Moota helpers without changing webhook verification.
- [x] Webhook/mutation regressions exit 0, browser bundling and homepage checks passed, changed-file lint exit 0, fresh build OK. No publish.

# Manager authorization and data visibility

- [x] Diagnose live role/RLS, use the existing property, assign the missing manager role without creating another account.
- [x] Add server guards, restricted manager database policies, protected RPCs and safe invoice property reads.
- [ ] Verify manager reads and forbidden actions safely, run related/full regressions, and commit. No publish if tests fail.

# Jawaban pengembalian kunci saat check-out

- [x] Tambahkan FAQ deterministik, pengecualian check-in/komplain/multi-intent, dan prompt Front Office yang sinkron.
- [x] Jalankan regresi kunci serta lima rangkaian tes terkait, lalu commit tanpa deploy.

# Perbaikan chatbot 11 Desember 2026

- [x] Pisahkan fasilitas make up dari pengunjung dan layanan kamar dari ketersediaan; booking aktif mendapat jawaban hati-hati dan push staf; 13 tes terkait exit 0, tanpa deploy.

- [x] Pertahankan daftar kamar untuk pertanyaan ketersediaan dan hasil tool.
- [x] Konfirmasi daftar tunggu tanpa menarik janji sebelumnya.
- [x] Pisahkan pernyataan sudah bayar dari FAQ DP; minta bukti dan push staf.
- [x] Tambahkan dan jalankan regresi baru serta tes terkait (12 tes, seluruh exit code 0).

# Model ringkasan hemat kredit

- [x] Selaraskan default ringkasan otomatis, cron, dan manual ke Flash-Lite yang tersedia, tanpa mengganti model balasan tamu.
- [x] Jalankan regresi konfigurasi, transport, dan ringkasan; seluruh test:wa-refactor exit 0.
- [x] Ukur perbandingan kredit dengan prompt ringkasan identik: sampel terkontrol hemat 62,6%, kedua model 3/3 valid; produksi belum diukur. Bukti dan batasan di docs/wa-summary-cost-measurement.md.

# Edit booking manager

- [x] Izinkan perubahan jumlah tamu, tanggal, dan kamar dengan harga dari data tepercaya serta validasi kapasitas/bentrok.
- [x] Regresi manager, booking, kapasitas, invoice dan model AI lulus; migrasi diterapkan dan izin eksekusi diverifikasi. Lint exit 0, build OK. Tidak mengubah booking asli; simpan langsung sebagai manager belum diuji (akun pemeriksa tidak memiliki role tim).

# Approved SEO review

- [x] Verify stale findings and preserve the confirmed primary domain pomahguesthouse.com; existing descriptive H1, accessible social links and lodging/room/breadcrumb schemas verified.
- [x] Complete missing metadata fallbacks and page-specific social previews, and add login canonical without changing sign-in behavior.
- [x] Link/re-authorize Google Search Console; domain ownership and existing sitemap submission verified (23 URLs, zero reported errors).
- [x] Four SEO suites and seven-page browser checks passed; lint exit 0 (warnings), build OK. Five findings recorded fixed; robots/sitemap warnings remain because the scanner expects the Lovable hostname rather than the owner's confirmed custom domain. Publish still needed for source changes.
