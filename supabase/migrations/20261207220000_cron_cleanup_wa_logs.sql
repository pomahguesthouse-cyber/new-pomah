-- Pembersihan rutin log WhatsApp (7 Des 2026).
--   whatsapp_webhook_events: payload mentah webhook Meta. Hanya dipakai untuk
--     menolak kiriman ulang (delivery_id), dan Meta hanya mengirim ulang dalam
--     hitungan hari. Event yang sudah diproses dihapus setelah 30 hari.
--   wa_conversation_queue: riwayat antrian balasan. Status akhir (sent, merged,
--     failed) dihapus setelah 60 hari; antrian aktif tidak disentuh.
--     ai_retry_audit.queue_entry_id memakai ON DELETE SET NULL.
-- Maksimal 5.000 baris per jalan supaya tidak mengunci tabel lama.
-- Sudah dijadwalkan langsung di produksi (job 33 dan 34). Aman diulang:
-- cron.schedule dengan nama yang sama memperbarui job yang ada.

SELECT cron.schedule(
  'cleanup_whatsapp_webhook_events_30d',
  '15 19 * * *',
  $cmd$ delete from public.whatsapp_webhook_events where id in (select id from public.whatsapp_webhook_events where processed_at is not null and received_at < now() - interval '30 days' limit 5000); $cmd$
);

SELECT cron.schedule(
  'cleanup_wa_conversation_queue_60d',
  '35 19 * * *',
  $cmd$ delete from public.wa_conversation_queue where id in (select id from public.wa_conversation_queue where status in ('sent', 'merged', 'failed') and coalesce(completed_at, updated_at, created_at) < now() - interval '60 days' limit 5000); $cmd$
);
