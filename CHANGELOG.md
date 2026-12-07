# Changelog

## 2026-12-07 — Staff alerts: app push only

Staff alerts no longer go to WhatsApp by default; they go to the staff app as push notifications. The owner chose app-only over setting up Meta Utility templates.

- Covered: new booking, booking expired, booking updated, payment proof, complaint, admin handoff, booking write failed, booking change request, booking stuck, bot loop, zombie worker, RPC failure, AI credit. Each event sends one push.
- Alerts that only went to WhatsApp before (bot loop, zombie worker, RPC failure, AI credit, payment proof from the CC tool) now send a push. Payment proof from an inbound image is not pushed twice.
- Push still goes out when no manager or super admin has a WhatsApp number.
- The new-booking recovery cron checks for a push log (`push:new_booking:<booking>`) instead of WhatsApp logs.
- To send WhatsApp to staff again, set `STAFF_ALERT_WHATSAPP=on`. It needs approved Utility templates (see the entry below); push keeps going either way.
- Guest WhatsApp messages are unchanged.

## 2026-12-07 — WhatsApp bot: staff alerts, LLM retry, training examples

From the WhatsApp log review (2 Nov – 7 Dec 2026).

- **Staff alerts.** All 32 WhatsApp alerts to staff in the last 30 days failed with Meta 131047/131026 (outside the 24-hour window). New booking, booking expired, booking updated, complaint and booking-stuck alerts now also send an app push, once per event. Every staff WhatsApp alert without its own template now uses the generic handoff template when `WHATSAPP_STAFF_HANDOFF_TEMPLATE_NAME` is set (body: `{{1}}` reason, `{{2}}` guest name, `{{3}}` phone, `{{4}}` message). **Action:** create and approve that Utility template in Meta, then set the env (and `WHATSAPP_STAFF_BOOKING_TEMPLATE_NAME` for the booking template). Without it, WhatsApp to staff still fails outside the 24-hour window; push still arrives.
- **LLM retry.** After a timeout, the single retry uses `google/gemini-2.5-flash-lite` (override with `AI_RETRY_MODEL`, `off` disables). Every same-model retry in `ai_retry_audit` timed out again.
- **Training examples.** Positive examples were never used (0 of 2,903 replies): the 0.72 cosine threshold was never reached. Candidates now start at raw similarity 0.5 and must score 0.62 after rerank (`TRAINING_MIN_SIM`, `TRAINING_MIN_FINAL_SCORE`). Logs print the top raw score when nothing passes. Negative examples keep 0.72.
- **Date parsing.** "chek-in nya tanggal 11 cek-out nya tgl 12" (labels, no month) is now parsed instead of falling to the LLM.
- **Copy.** A one-room "combination" no longer says no single room fits. A second closing ("Terima kasih" then "Siap") is not repeated.

## 2026-10-09 — Telegram AI chat removed

Removed the Telegram AI chat bot: `/api/telegram`, `/api/telegram/$agentKey`, Admin → Telegram (bots, linking, group bindings), the settings bot-token field, and the chat services. Staff alerts stay on WhatsApp and push. WhatsApp guest chat, AI agents, the manager notifier, the conversation monitor, and push are unchanged.

Apply `supabase/migrations/20261010020000_drop_telegram.sql` manually after deploy. It drops `telegram_agent_conversations`, `telegram_agent_bots`, `telegram_agent_channels`, and `telegram_chat_history`, the `properties.telegram_*` columns, the `property_managers.telegram_*` columns (including `telegram_chat_id`), `conversation_alerts.telegram_message_id`, the link-token guard, and any cron job whose name or command matches telegram. Bookings, prices, and WhatsApp history are not touched.

Before applying, run the preflight in the pull request (row counts, columns, cron jobs, bot usernames only). Then delete each bot webhook (`deleteWebhook`) and revoke the bot token in BotFather. The only username written in product code is `rania_pomah_bot`; live usernames are in `properties.telegram_bot_username` and `telegram_agent_bots.bot_username`.

## 2026-10-09 — WhatsApp is Meta Cloud API only

Removed the retired Evolution API gateway (routes, inbox poll, send fallback, admin token/webhook UI, and `EVOLUTION_*` env usage).

Outbound bot replies, invoices, brochures, staff notifications, admin replies at `/admin/whatsapp`, and the Android admin app now send only through Meta (`LOVABLE_API_KEY` / `WHATSAPP_API_KEY`).

Guest history in `whatsapp_threads` and `whatsapp_messages` is kept. Apply `supabase/migrations/20261009183000_drop_evolution.sql` manually after deploy. The job `evolution-inbox-poll` was already unscheduled in production on 9 Oct 2026; the migration unschedules it again if it is still present.

The already-applied scheduler file `supabase/migrations/20260819053800_51c5bab4-869c-4db7-a8e6-c305749da18a.sql` still contains the original `cron.schedule('evolution-inbox-poll', ...)` statement. It is left unchanged so migration history stays valid. Comment-only wording in `20260930140000_wa_inbound_push_hardening.sql` was updated; the SQL itself is unchanged.
