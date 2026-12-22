# Architecture rules

- Share room-item/service detection between availability parsers and the WhatsApp service; active-booking requests use a cautious reply and the existing staff-push notifier so room inventory cannot answer service requests.

- Keep completed-payment detection in the shared booking inline answers so the FAQ and WhatsApp confirmation path agree without changing payment verification.
- Resolve short waitlist acknowledgements deterministically from the latest bot reply before FAQ/AI routing so general intents cannot contradict an existing waitlist promise.
- Pass availability tool usage to the reply relevance filter so tool-backed room lists are never treated as unsolicited prices.
- Keep the default WhatsApp summary model shared across automatic, cron and manual summaries; use the server-only Gateway SDK for that default without replaying failures on the guest-reply model, to prevent hidden cost escalation.

- All authenticated admin server functions use requireStaff for explicitly allowed manager operations or requireFullStaff otherwise; check roles with the caller’s RLS client before using privileged clients to prevent service-role bypasses.
- Manager permissions use restrictive RLS policies plus guarded mutation RPCs without broadening is_staff; managers create room lines only through the validated server booking workflow so existing room prices cannot be altered directly.
- Read invoice/property identity through get_staff_property_profile when the caller cannot read properties; keep credentials in the admin-only base table.

- Keep Moota signature verification and Node crypto in moota-signature.server.ts, separate from browser-safe parsing helpers; this prevents crypto from entering the client bundle without weakening webhook authentication.

- Keep modules reachable from admin pages free of Node-only imports: put non-server-function helpers of a `.functions.ts` file in a sibling `.server.ts`, and load server-only flows from shared services through `createServerOnlyFn`; otherwise the browser build fails on Node built-ins.

- Manager operational booking edits use the service-role-only atomic manager_edit_booking RPC after caller-role verification; retained rooms use stored rates/extra beds, new rooms use database catalog rates with zero extra beds, and total is recalculated only for changed dates/rooms so form prices cannot override billing.
- A staff-silence bypass carries its pause end through every later pause gate (`effectivePauseForTurn`); only longer pauses such as admin handoff still silence the turn, otherwise the bypassed reply is dropped before sending.

- Module-level caches reachable from request handlers store only finished values, never an in-flight Promise (dynamic imports included); a Promise shared across requests can hang later visitors on Cloudflare Workers.
- `src/routes/mcp.ts` is hand-owned (generator banner removed) and wraps the MCP handler so authenticated GET stream requests get 405; the stateless transport's idle stream is cancelled by Workers as a hung request.
