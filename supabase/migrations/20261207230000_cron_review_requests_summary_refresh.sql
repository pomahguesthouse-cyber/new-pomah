-- 7 Des 2026 — dijalankan langsung di produksi; file ini catatan. Aman diulang.
--
-- 1. Permintaan ulasan Google pindah dari edge function send-review-request
--    (gagal di semua jadwal: app.settings.service_role_key tidak ada) ke route
--    /api/cron/review-requests, tiap jam 13.05–19.05 WIB. Satu pesan per
--    booking (dedupe di route).
-- 2. Ringkasan percakapan: Cloudflare cron di server.ts tidak berjalan di
--    hosting Lovable (17 dari 17 thread aktif tertunggak), dan job lama
--    menunjuk ke alamat project--….lovable.app. Dijadwalkan ulang ke domain
--    produksi, tiap menit (route hanya memanggil AI untuk thread yang berubah).

DO $u$ BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'proactive-google-review-request') THEN
    PERFORM cron.unschedule('proactive-google-review-request');
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'review-requests') THEN
    PERFORM cron.unschedule('review-requests');
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'wa-summary-refresh') THEN
    PERFORM cron.unschedule('wa-summary-refresh');
  END IF;
END $u$;

SELECT cron.schedule(
  'review-requests',
  '5 6-12 * * *',
  $cmd$ SELECT net.http_post(url := 'https://pomahguesthouse.com/api/cron/review-requests', headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 30000); $cmd$
);

SELECT cron.schedule(
  'wa-summary-refresh',
  '* * * * *',
  $cmd$ SELECT net.http_post(url := 'https://pomahguesthouse.com/api/cron/wa-summary-refresh', headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 30000); $cmd$
);
