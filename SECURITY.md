# Security

Status: **plan**. Nothing here is built yet. When a control ships, add the file and the test that proves
it next to the line. A control without a test is listed under "Known gaps", not here.

Every item that was marked *(verify)* was checked on 16 Dec 2026 against the docs of the pinned
versions (next 16.5.2, @clerk/nextjs 7.15.1, convex 1.51.2, n8n 3.6.4). Each now says what was found
and whether it was read ("docs") or executed ("run"). The detail is in [docs/SPEC.md](docs/SPEC.md).

## Threat model in one paragraph

Three kinds of caller: an anonymous visitor, a signed-in neighbor, and whoever can reach the two webhook
surfaces (n8n's webhook URL and Convex's HTTP endpoints). The signed-in neighbor is the main adversary:
they have a valid token and will call Convex functions directly, with arguments the UI would never send.
The UI is therefore not a security boundary at all.

## Authentication and authorization (Convex)

- Identity comes only from `ctx.auth.getUserIdentity()`. No function takes a user ID, role or owner as an
  argument to decide who the caller is.
- Two helpers, `requireUser` and `requireAdmin`, are the first line of every non-public function. Public
  functions are a short named list.
- Ownership is checked by loading the document and comparing its owner to the caller, inside the same
  mutation that changes it.
- Role lives in the Convex `users` table. No client-callable function writes it. The first admin is set
  from the server side (see PHASES.md, open question 3).
- Every function has argument validators (`v.*`). Strings have length limits. Category and condition are
  fixed lists. IDs are typed table IDs.
- Functions that only n8n or the scheduler should reach are `internal*`, not public.
- Request status changes go through one state-machine function, so an illegal move is rejected in one place.
  It has a `system` actor for exactly one case: declining a removed tool's pending requests.
- Object validators reject extra keys (docs), so a caller can't slip `role` or `ownerId` into a mutation.
- Missing and forbidden give the same error to the caller, so IDs can't be probed.

## Data minimization

- The public query builds its result server-side with name and category only. Filtering in the browser
  does not count: the data would already have left.
- Every query returns a picked set of fields, never a whole document, and has a `returns` validator
  so an extra field fails instead of leaking (docs).
- Other users are shown by display name only. No email is stored at all. No Clerk ID reaches a browser.
- Webhook payloads carry IDs and the few fields the notification text needs. The spec gives the text
  and maps each field to it.
- n8n stores run data for 72 hours, not the default 14 days. The request workflow stores no run
  data, for normal or failed runs, so the HMAC computed for a rejected body never reaches the run
  history (checked in n8n's database).
- The overdue endpoint returns only what a reminder needs.
- Logs and the n8n mock notification never print a secret or a full payload.

## Webhooks, both directions

- HMAC-SHA256 over the raw request body. The body is JSON and carries `sentAt`, so the timestamp is
  signed. The signature travels in `X-LendLoop-Signature`. (The first plan put the timestamp in a
  header and signed `timestamp.body`. Changed because n8n's Crypto node signs a binary property as it
  stands.)
- The receiver recomputes over the raw bytes, compares in constant time, and rejects a `sentAt` more
  than five minutes from its clock. Convex: `crypto.subtle.verify` in the default runtime (run: HMAC
  output matches `openssl`; that the compare is constant-time is the underlying library's claim, not
  one this project tested). n8n: Crypto node, then `crypto.timingSafeEqual` in a Code node (docs and
  source; run in Phase 5, results in `n8n/README.md`).
- A separate secret for each direction, so leaking one does not open the other.
- Each event has an ID. The n8n workflow remembers the IDs it has handled, after the notification
  went out, and skips a repeat: a retry whose answer was lost, or a captured request replayed inside
  the 300 seconds. It also skips an event older than the last one handled for the same request.
  Checked against real n8n. Known limit: two copies arriving in the same instant can both pass.
- Convex counts a delivery only when the answer is a 200 whose body is the event's ID. It sends only
  to an `https` URL, or `http` on this machine, and doesn't follow redirects.
- Reminders are claimed per loan and day when n8n fetches the overdue list, and each claim carries
  the n8n run's ID. A second run gets only unclaimed loans; a retried or replayed call gets the same
  page and claims nothing new. The write-back only updates a claimed row. Each is one Convex
  mutation, and mutations are serializable transactions (docs: "true serializability"). Convex has
  no UNIQUE constraint; the index read inside the transaction is the guard.
- Convex → n8n delivery uses an outbox row written in the same transaction as the change (scheduling
  from a mutation is atomic, docs). A scheduled action runs at most once and Convex does not retry it
  (docs), so a cron sweep re-schedules what is due. Rows are claimed with a lease and an attempt
  number, back off, and are marked failed after five attempts. Failed rows are visible to admin.
- n8n: Retry On Fail on the HTTP Request nodes (2 to 5 tries, at most 5 s apart, fixed interval:
  source), plus an error workflow. The Error Trigger fires only for published, automatic runs, never
  for manual tests (docs).
- The Convex HTTP endpoints accept only POST and JSON, and cap the body at 16 KiB. HTTP actions have
  no auth and no argument validation of their own (docs), so the handler does both.

## Secrets

- Next.js: only `NEXT_PUBLIC_*` values reach the browser, and none of them is a secret.
- Convex secrets live in Convex environment variables, set with `npx convex env set NAME` and no
  value, which prompts, so the value never reaches shell history (docs). n8n secrets live in Crypto
  credentials, never in a node's fields, because fields are exported and credentials are exported by
  id and name only (docs). `$env` in n8n expressions is blocked by default and stays blocked.
- Exports are committed without `pinData`, `staticData`, `shared` and `meta`.
- `.env.example` has names and empty values. `.env*` is gitignored. `.env.local` is mode 600.
- Exported workflow JSON is checked for secrets before each commit.
- The pre-push hook scans for secrets. History is scanned once more before the repo goes public.

## Browser

- **XSS:** React escaping only. No `dangerouslySetInnerHTML`, no user text in `href`, `src` or `style`.
  A Content-Security-Policy with a per-request nonce and no `unsafe-inline` for scripts, built by
  `lib/csp.ts` and tested in `lib/csp.test.ts`. (Clerk's own strict option was read and not used:
  it leaves `'unsafe-inline'` in `script-src` and allows hosts this app never calls.) **Styles do keep `'unsafe-inline'`**:
  Clerk's components need it (docs: "due to Clerk's usage of runtime CSS-in-JS"). Development also
  adds `'unsafe-eval'`; production does not. A nonce policy makes every page render dynamically (docs).
- **CSRF:** the browser sends its token to Convex inside the WebSocket and as an
  `Authorization: Bearer` header, not as a cookie (read in the convex 1.51.2 client source; the docs
  don't discuss CSRF). So a cross-site form cannot make a Convex call. This holds for browser-to-Convex
  calls only: Clerk's own session is a cookie, so the app has no route handler and no Server Action
  that reads it and changes state. If one is ever added, it re-checks auth inside.
- **Headers:** `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `frame-ancestors 'none'`,
  `Permissions-Policy`, HSTS in production.
- **Redirects:** after sign-in the user lands on `/app`. Clerk validates `redirect_url` against
  `allowedRedirectOrigins`; its default list was read on Clerk's main branch, not at the pinned tag,
  so nothing is claimed until the Phase 7 test with an off-site `redirect_url` passes.
- Route protection is `auth.protect()` in the `/app` layout (Clerk now deprecates matching routes in
  middleware, and Next.js 16 calls the file `proxy.ts`). It is for UX. The real check is in Convex.

## Abuse and limits

- Rate limits on creating listings and requests: 10 a minute per user, a hand-written fixed-window
  counter. Convex has no built-in limiter (docs); its rate limiter is a separate package.
- Caps: 50 live listings per owner, 20 pending requests per borrower and per tool. Every list is paginated.
- The HTTP endpoints are **not** rate limited. See Known gaps.

## Dependencies

- The brief fixes the stack. Anything beyond it is asked for first and gets a line here saying why.
- Lockfile committed. n8n image pinned to an exact version in docker-compose.
- n8n in docker-compose is bound to localhost, with its own login.

## Known gaps

Everything, until Phase 1 lands. Keep this list honest: the README's security section is written from
this file, and a claim nobody tested does not go in it.

Gaps that are decisions, not unfinished work:

- No rate limit on the two HTTP endpoints. An HTTP action gets no client address, and a shared
  counter would let anyone who can reach the port lock n8n out. Signature check before any read, and
  a body cap, are what's there. In production this sits at a gateway.
- A reminder can be lost for one day if n8n dies between claiming and sending. Chosen over the
  opposite failure, a repeated reminder.
- Styles are allowed inline by the CSP, because of Clerk.
- Paging options come from the caller. The server caps a page at 50 rows and refuses one that
  comes back with more than 100 (`convex/lib/page.ts`), but the first read of an over-long range
  still happens before it is refused. Convex's own per-query read limits are the bound on that.
- Which claims Clerk puts in the Convex token by default is not settled by the docs (Clerk's and
  Convex's pages differ). A real token is decoded in Phase 1 before anything is said about it.
