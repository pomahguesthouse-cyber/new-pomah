-- Cron retensi calon tamu (7 Des 2026): pengingat pembayaran, tindak lanjut
-- setelah harga, daftar tunggu, dan alert permintaan tinggi.
-- Memanggil /api/cron/guest-retention tiap 5 menit. Lihat
-- src/routes/api.cron.guest-retention.ts.
--
-- HARUS DIJALANKAN MANUAL setelah deploy bila pipeline migrasi tidak
-- menerapkan file ini sendiri. Aman diulang (idempotent).

DO $unschedule$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'guest-retention') THEN
    PERFORM cron.unschedule('guest-retention');
  END IF;
END
$unschedule$;

SELECT cron.schedule(
  'guest-retention',
  '*/5 * * * *',
  $cmd$
    SELECT net.http_post(
      url                  := 'https://pomahguesthouse.com/api/cron/guest-retention',
      headers              := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 30000
    );
  $cmd$
);
