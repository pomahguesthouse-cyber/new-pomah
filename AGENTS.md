# Architecture rules

- Share room-item/service detection between availability parsers and the WhatsApp service; active-booking requests use a cautious reply and the existing staff-push notifier so room inventory cannot answer service requests.

- Keep completed-payment detection in the shared booking inline answers so the FAQ and WhatsApp confirmation path agree without changing payment verification.
- Resolve short waitlist acknowledgements deterministically from the latest bot reply before FAQ/AI routing so general intents cannot contradict an existing waitlist promise.
- Pass availability tool usage to the reply relevance filter so tool-backed room lists are never treated as unsolicited prices.
- Keep the default WhatsApp summary model shared across automatic, cron and manual summaries; use the server-only Gateway SDK for that default without replaying failures on the guest-reply model, to prevent hidden cost escalation.