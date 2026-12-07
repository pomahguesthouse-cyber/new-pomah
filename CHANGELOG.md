# Changelog

## 2026-12-07 — Fix Google review requests, remove scheduled SEO articles, revive summaries

- **Google review request fixed.** The old edge function `send-review-request` never sent anything: pg_cron could not read `app.settings.service_role_key` (8 of 8 runs failed), it only looked for status `checked_out` (set on 4 bookings ever; finished stays are usually `confirmed`), used the UTC date, always sent free text (rejected outside Meta's 24-hour window), and had no dedupe. Replaced by `/api/cron/review-requests` (pg_cron hourly 13.05–19.05 WIB): bookings checking out today (WIB) with status confirmed/checked_in/checked_out, one message per booking, skipped for staff numbers and guests with a complaint in the last 14 days. Free text when the guest chatted in the last 23 hours, otherwise the Meta template `WHATSAPP_REVIEW_TEMPLATE_NAME` (`{{1}}` = guest first name); without a template those guests are skipped. Messages appear in the admin inbox. The edge function is deleted.
- **Shared outreach helper.** `services/guest-outreach.ts` (`recordThenSendGuest`) records the outbound first, then sends as text or template; guest-retention uses it too.
- **Scheduled SEO articles removed** (disabled since July, last article 28 June): `/api/cron/run-article-schedules`, the schedule server functions and the Schedules panel in Admin → SEO. Manual article generation and City Guide events stay; past events are still removed nightly by `delete-past-city-guide-events`. The `seo_article_schedules` table remains until a later migration.
- **Conversation summaries running again.** The Cloudflare cron in `server.ts` does not run on Lovable hosting (17 of 17 active threads had stale summaries) and the old pg_cron job pointed at the `project--….lovable.app` address and was disabled. `wa-summary-refresh` is rescheduled every minute on the production domain.

## 2026-12-07 — Remove dead backend code

From the backend audit; every item was checked against code, pg_cron and DB callers.

- Removed routes with no caller: `/api/debug-db` (exposed staff numbers, guest messages and the queue to anyone holding the old `WPP_WEBHOOK_TOKEN`), `/api/queue-worker` (already answered `disabled`), `/api/cron/sync-explore` (no pg_cron job, no auth, spent Gemini quota on each call).
- Removed 8 modules nothing imported: `admin/functions/auth.functions.ts`, `chatbot-evaluation.functions.ts`, `whatsapp-summary.functions.ts`, `training/wa-training-ignore.functions.ts`, `lib/internal-route-auth.ts`, `services/ai-json.service.ts`, `wa-autoreply/takeover-commands.ts`, `webhook/deduplicator.ts`.
- Removed the no-op `markWaSeen` / `setWaTyping` (WPPConnect leftovers) and their calls. The unused `_token` argument of `sendWhatsAppMessage` stays; it comes from `get_autoreply_context` and removing it changes no behavior.
- Unscheduled three nightly pg_cron cleanups that failed every night because their tables no longer exist (`cleanup_ai_debug_logs_14d`, `cleanup_booking_form_logs_30d_safe`, `cleanup_log_notifications_90d`).

## 2026-12-07 — WhatsApp reply speed: queued follow-ups, typing indicator

From the speed review (35 days): AI replies took a median of 11.9 s (90% within 27 s), fast-path replies 7.0 s; 7% of queue entries took over 30 s.

- **Messages sent while the bot is replying no longer wait ~45 s.** `wa_queue_upsert` schedules them after the worker lock (120 s, kept alive by heartbeats), capped at 45 s, and nothing brought them forward when the worker finished. `queueComplete` and `queueFail` now move that phone's pending entries to 1.5 s from now. 10 entries in 35 days waited ~45 s this way (for example "bisa pake CC ga kak?" answered after 46 s).
- **Typing indicator.** After the human-handoff gate (so only when the bot will reply), the bot marks the guest's last message as read and shows "typing…" through the Meta `/messages` endpoint. When it shows, the "Kami cek terlebih dahulu ya, Kak." text ack is skipped. The result is stored on each reply as `metadata.typing_indicator`. The old no-op seen/typing calls before the handoff gate are removed.

## 2026-12-07 — Guest retention: waitlist, follow-up, payment reminder, demand alert

From the conversation review (2 Nov – 7 Dec 2026): of 57 guests who asked about rooms or prices, 32 conversations ended "full" (graduation and holiday dates), 27 went quiet after a price with no follow-up, and 2 WhatsApp bookings expired unpaid.

- **Waitlist.** The sold-out reply now tells the guest their number is on the waitlist for those dates, and the thread gets a tag such as `daftar-tunggu 2026-12-11→2026-12-12 4 tamu` (visible in the admin inbox). The tag is only written when the dates in the reply match the conversation slots. When rooms open (cancellation, expiry, stop sell lifted), the guest gets one message; if they have not chatted in 24 hours, staff get a push to contact them. Past dates are dropped.
- **High demand.** When 3+ different guests asked about a night in the last 14 days and 3 or fewer rooms are left, staff get one push per night suggesting a higher rate (set it in Admin → pricing calendar or with the WhatsApp price command). Prices are not changed automatically.
- **Booking nudge.** A "thank you" after a price gets one booking prompt instead of the plain closing. If a guest goes quiet 2+ hours after a price (and did not get that prompt), the bot sends one follow-up within the 24-hour window, never between 21.00 and 08.00 WIB, and not when an admin is in the chat, a booking exists, a booking flow is running, or AI is paused.
- **Payment reminder.** About 25 minutes before an unpaid transfer booking expires (1-hour hold), the guest gets one reminder with the booking code, deadline (WIB) and amount (full for 1–2 nights, 50% deposit for 3+). Pay-at-check-in bookings are skipped.
- All four run from `/api/cron/guest-retention` every 5 minutes. **Action:** after deploy, schedule it with `supabase/migrations/20261207180000_cron_guest_retention.sql`.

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
