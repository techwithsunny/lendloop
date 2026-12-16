# LendLoop spec

Status: reviewed twice by a second model (the limit), findings from both rounds applied. Scope comes from [BRIEF.md](../BRIEF.md). Where this file and
the brief disagree, the brief wins and this file is wrong. Security controls and the gates before the
repo goes public are in [SECURITY.md](../SECURITY.md); this file doesn't repeat them.

## Context

LendLoop is a take-home build: a neighborhood tool-lending board on Next.js, Clerk, Convex and n8n.
It is graded on structure, security thinking, UX, integration reliability and documentation, and the
interview walks through the code. So the target is the smallest app that meets every line of the brief,
with each access rule tested and each choice explainable.

## Current state (16 Dec 2026)

Written before any code. Phases 1 to 6 are now built from it; where the code and this file differed,
this file was corrected. What is tested and what isn't is in [SECURITY.md](../SECURITY.md).

## Decisions on the open questions

Each answer names its source. "Run" means it was executed on 16 Dec 2026; "docs" means read, not run.

1. **One laptop.** Convex runs as a local deployment (`npx convex dev`, no Convex account), n8n runs in
   Docker bound to `127.0.0.1:5678`. Convex calls n8n at `http://127.0.0.1:5678`; n8n calls Convex's
   HTTP actions at `http://host.docker.internal:3211` (the port is the one in
   `NEXT_PUBLIC_CONVEX_SITE_URL`; 3211 is Convex's default). Run: a local deployment's action
   fetched `http://127.0.0.1:5999` and got 200, and the n8n container reached the HTTP actions on
   the host. Docs: a cloud deployment refuses non-public addresses, so the cloud is not an option
   without a tunnel.
   The reviewer still needs a free Clerk application; the brief fixes Clerk and there is no way round it.
2. **HMAC in n8n.** Webhook node with "Raw Body" on (bytes land in binary property `data`), then the
   Crypto node (v2), whose HMAC action reads that binary property and takes its secret from a Crypto
   credential. Credentials are exported by id and name only, so no secret reaches the JSON. A Code
   node then compares with `crypto.timingSafeEqual` and checks the timestamp
   (`NODE_FUNCTION_ALLOW_BUILTIN=crypto` in docker-compose). Docs and source for n8n 3.6.4; to be run
   in Phase 5. `$env` is blocked by default and `$vars` is a paid feature, so neither is used.
3. **First admin.** `admin.grantAdmin` is an internal mutation, run with
   `npx convex run admin:grantAdmin '{"userId":"..."}'`. Only someone holding the deployment can run
   it. No public function writes `role`.
4. **Email.** None is stored. The mock notification addresses the user by user ID and display name.
   Real delivery would need an address, and that is the day to add one, not before.
5. **Rate limiting.** Convex has nothing built in; its rate limiter is a separate package. Two
   things instead: the caps below, and a small fixed-window counter (`rateLimits` table) on
   `tools.create` and `requests.create`, 10 a minute each per user, because each request also sends
   a webhook. The HTTP endpoints are not rate limited: see Known limits.
6. **Dates.** UTC whole days as `YYYY-MM-DD`. Overdue means `endDate < today (UTC)`. n8n runs with
   `GENERIC_TIMEZONE=UTC` so "daily" means the same day on both sides. A real neighborhood would use
   its own time zone; that goes in the production note.
7. **Marking returned.** The tool's owner only. The brief doesn't say; the owner is the one who knows
   the tool is back.
8. **Hosted demo.** Not built unless Sunny asks. It needs cloud Convex, a reachable n8n and real
   secrets, and the brief asks for a repo.

## Data model

Six tables. Field types are Convex validators; `_id` and `_creationTime` exist on every row.

```ts
users: {
  tokenIdentifier: v.string(),        // from Clerk via ctx.auth; the only identity key
  displayName: v.string(),            // 1..80, taken from the Clerk token at first sign-in
  role: v.union(v.literal("user"), v.literal("admin")),
  trustedLender: v.boolean(),
}  // index by_token [tokenIdentifier]

tools: {
  ownerId: v.id("users"),
  name: v.string(),                   // 1..80
  category: v.union(...CATEGORIES),   // power-tools | garden | kitchen | camping | other
  condition: v.union(...CONDITIONS),  // new | good | fair | worn
  description: v.string(),            // 0..500
  removedAt: v.optional(v.number()),  // soft delete, by the owner or an admin
}  // indexes by_removed [removedAt], by_owner [ownerId, removedAt], by_category [category, removedAt]
   // (each ends in removedAt so lists read live tools only, however many were removed)

requests: {                           // one row is a borrow request; once approved it is the loan
  toolId: v.id("tools"),
  ownerId: v.id("users"),             // copied from the tool so "incoming" is one index read
  borrowerId: v.id("users"),
  startDate: v.string(),              // "YYYY-MM-DD", inclusive
  endDate: v.string(),                // "YYYY-MM-DD", inclusive
  status: v.union("pending", "approved", "declined", "cancelled", "returned"),
}  // indexes by_borrower [borrowerId], by_borrower_status [borrowerId, status], by_owner [ownerId],
   //         by_tool_status [toolId, status],
   //         by_status_end [status, endDate]

outbox: {                             // one row per notification event owed to n8n
  type: v.union("request.created", "request.approved", "request.declined",
                "request.cancelled", "request.returned"),
  requestId: v.id("requests"),        // which request the news is about
  recipientId: v.id("users"),
  recipientName: v.string(),          // the four fields below are a snapshot taken at the event,
  toolName: v.string(),               // so a later edit can't change what an old event says
  startDate: v.string(),
  endDate: v.string(),
  status: v.union("pending", "delivered", "failed"),
  attempts: v.number(),
  nextAttemptAt: v.number(),          // ms; also the lease while a delivery is in flight
  lastError: v.optional(v.string()),  // "HTTP 500", "wrong reply", "timeout", "network" or "gave up".
                                      // Never a body or a header.
}  // index by_status_next [status, nextAttemptAt]

reminders: {                          // one row per loan per day
  requestId: v.id("requests"),
  day: v.string(),                    // "YYYY-MM-DD"
  status: v.union("claimed", "sent", "failed"),
  runId: v.string(),                  // the n8n run that claimed it
}  // index by_request_day [requestId, day]

rateLimits: {                         // fixed-window counter, one row per user per action
  key: v.string(),                    // "<userId>:<action>"
  windowStart: v.number(),
  count: v.number(),
}  // index by_key [key]
```

No email address is stored anywhere. No Clerk identifier is sent to any browser.

### Rules that are not in the schema

- **One loan at a time.** A tool has at most one `approved` request. While it has one, the tool is
  unavailable, takes no new request, and no other request on it can be approved. So "available"
  and "can be requested" are the same thing, and neither depends on the clock.
- A tool with `removedAt` set is in no list and takes no new request. Removing a tool declines its
  pending requests in the same mutation. An approved loan on a removed tool stays visible to both
  sides and can still be marked returned.
- Dates are whole days in UTC, stored as `YYYY-MM-DD`, which sorts correctly as text. A date must be
  a real calendar day (`2027-02-30` is rejected; `2028-02-29` is accepted). Ranges are inclusive at
  both ends; the longest is 30 days counting both.
- A loan is **overdue** when `status = approved` and `endDate < today (UTC)`.
- Caps: 50 live tools per owner, 20 pending requests per borrower, 20 pending requests per tool.
  A person has at most one pending request per tool, so nobody can fill a tool's queue alone.
- Every list is paginated, 50 rows a page, with a "Load more" button. Nothing is silently cut off.

## Request state machine

```
pending ──approve (owner)──▶ approved ──markReturned (owner)──▶ returned
   ├──decline (owner, or system when the tool is removed)──▶ declined
   └──cancel (borrower)──▶ cancelled
```

One function, `transition(ctx, request, to, actor)`, holds the table of legal moves and who may make
each. `actor` is `owner`, `borrower` or `system`, and the caller of `transition` works it out from the
loaded rows, never from an argument. Every other move throws. `declined`, `cancelled` and `returned`
are final. Each successful transition writes one `outbox` row.

`system` exists for one case: `tools.remove` and `admin.removeTool` first authorize the removal, then
decline that tool's pending requests (at most 20, by the per-tool cap). An admin has no other way to
decline, approve or return someone else's request.

Creating a request is rejected when: the tool is removed or missing (`NOT_FOUND`), the caller owns
the tool, the tool has an approved loan, the caller already has a pending request on it
(`CONFLICT`), a date is not a real day, `endDate < startDate`,
`startDate < today (UTC)`, the range is longer than 30 days, or a cap or rate limit is hit.

Approving is rejected when the tool already has an approved loan (`CONFLICT`) or the request's
`endDate < today (UTC)` (`INVALID`: it has expired; the owner declines it or the borrower cancels it).
The check and the write are one transaction, so two requests on a tool can't both be approved.

## Functions and who may call them

Identity always comes from `ctx.auth.getUserIdentity()`. "Owner" and "borrower" are checked by loading
the row. A missing row and a row the caller may not touch give the same `NOT_FOUND` error.

Arguments are the whole list. Validators reject any extra key (Convex object validators do, docs), so
`role`, `ownerId`, `borrowerId`, `status`, `trustedLender` and `removedAt` cannot be passed where they
are not listed. The server sets them: `ownerId` and `borrowerId` from the caller and the loaded tool,
`status` to `pending`, `role` to `user`, `trustedLender` to `false`.

| Function | Kind | Caller | Arguments | Returns / does |
|---|---|---|---|---|
| `tools.listPublic` | query | anyone | page | available tools: `{ name, category }` only |
| `users.ensure` | mutation | signed in | none | creates the caller's row if missing; never changes an existing one |
| `users.me` | query | signed in | none | `{ id, displayName, role, trustedLender }` |
| `tools.list` | query | signed in | page, `category?` | `{ id, name, category, condition, description, ownerName, ownerTrusted, available, mine }` |
| `tools.listMine` | query | signed in | page | the caller's live tools |
| `tools.create` | mutation | signed in | `name, category, condition, description` | new tool owned by the caller |
| `tools.update` | mutation | owner | `toolId, name, category, condition, description` | edits those four fields |
| `tools.remove` | mutation | owner | `toolId` | soft delete; declines pending requests |
| `requests.create` | mutation | signed in, not the owner | `toolId, startDate, endDate` | new pending request |
| `requests.listMine` | query | signed in | page | the caller's requests as borrower, with `lastReminder` |
| `requests.listIncoming` | query | signed in | page | requests on the caller's tools, with `lastReminder` |
| `requests.approve` / `decline` | mutation | owner of the tool | `requestId` | state machine |
| `requests.cancel` | mutation | borrower | `requestId` | state machine |
| `requests.markReturned` | mutation | owner of the tool | `requestId` | state machine |
| `admin.listLoans` | query | admin | page, `status` (`approved` or `returned`) | loans with that status: `{ id, toolName, ownerName, borrowerName, startDate, endDate }` |
| `admin.removeTool` | mutation | admin | `toolId` | soft delete any tool; declines pending requests |
| `admin.setTrustedLender` | mutation | admin | `userId, trusted` | sets `trustedLender` |
| `admin.listUsers` | query | admin | page | `{ id, displayName, role, trustedLender }` |
| `admin.listFailedDeliveries` | query | admin | page | failed outbox rows: `{ id, type, toolName, attempts, lastError }` |
| `admin.grantAdmin` | internal mutation | CLI only | `userId` | sets role to `admin` |
| `outbox.*`, `reminders.*` | internal | scheduler, HTTP actions | | see the n8n sections |

Other people appear by display name only. Every query has a `returns` validator, so a function that
starts returning an extra field fails instead of leaking it.

Errors are `ConvexError({ code })` with one of `UNAUTHENTICATED`, `NOT_FOUND`, `INVALID`,
`CONFLICT`, `LIMIT`. The UI maps codes to sentences.

## Signing, both directions

- Algorithm: HMAC-SHA256, lowercase hex. Header: `X-LendLoop-Signature`.
- The signed bytes are the **raw request body**, nothing else. The body is JSON and always carries
  `sentAt` (Unix seconds), so the timestamp is covered by the signature. (SECURITY.md first planned
  the timestamp in a header and signed as `timestamp.body`; it now says this. The reason is n8n: its
  Crypto node can sign a binary property as it stands, with no string to assemble.)
- The receiver: reads the raw body, recomputes the HMAC over those exact bytes, compares in constant
  time, then parses the JSON and rejects `sentAt` more than 300 seconds from its own clock.
  Signature first, parsing second.
- Two secrets: `N8N_WEBHOOK_SECRET` signs Convex to n8n, `CONVEX_INBOUND_SECRET` signs n8n to Convex.
  Each lives in a Convex environment variable and in an n8n Crypto credential.
- What a replay inside the 300 seconds can do: repeat one mock notification; get the same page of
  overdue loans the original call got, and claim nothing new; repeat a write-back that changes
  nothing. It cannot read or change anything else. All of it needs a captured request, which on this
  setup means access to the machine's loopback traffic.
- Convex side: `crypto.subtle.sign` and `crypto.subtle.verify` (run: output matches
  `openssl dgst -sha256 -hmac`). A missing secret makes the endpoint answer 401, the same as a bad
  signature, and never "valid".
- One fixed test vector (key, body, expected hex, produced with `openssl`) is checked in the Convex
  tests. The n8n side was checked with the curl commands in `n8n/README.md`, which sign with
  `openssl` too but use a fresh `sentAt`, so the two sides share the method, not one vector.

## Workflow 1: request notifications (Convex to n8n)

Every transition, and the creation of a request, inserts one `outbox` row in the same transaction and
schedules `outbox.deliver` for it. Scheduling from a mutation is atomic with the mutation (docs), so
there is no change without an event and no event without a change.

Recipient by event: `created` and `cancelled` go to the owner; `approved`, `declined` and `returned`
go to the borrower.

Payload, the whole of it, built from the outbox row's snapshot:

```json
{ "eventId": "<outbox _id>", "type": "request.approved",
  "requestId": "<requests _id>", "occurredAt": 1797399990123, "sentAt": 1797400000,
  "recipient": { "userId": "<users _id>", "displayName": "Ada" },
  "toolName": "Cordless drill", "startDate": "2026-12-20", "endDate": "2026-12-22" }
```

The text fields make the notification: `To Ada (<userId>): your request for Cordless drill,
20 to 22 Dec, was approved. [event <eventId>]`. `userId` stands in for an address. `eventId` is
what a real mail provider would take as its idempotency key. `sentAt` is when this attempt was
sent, in seconds, and changes on a retry. `occurredAt` is when the change happened, in
milliseconds, and never changes.

Events for one request can arrive out of order after a retry. n8n uses `eventId` to skip an event
it has already handled, and `requestId` with `occurredAt` to skip one that arrives after newer news
about the same request.

Until `N8N_WEBHOOK_URL` and `N8N_WEBHOOK_SECRET` are both set, nothing is sent and no attempt is
used: events wait as `pending` and go out once they are. The same holds while the URL is not one
to send to: it must be `https`, or `http` to `127.0.0.1` or `localhost` for a local n8n.

Delivery (`outbox.deliver`, an internal action):

1. `outbox.claim` (internal mutation). If the row is not `pending` or `nextAttemptAt > now`: return
   nothing, the action stops. If `attempts` is already 5: mark the row `failed` with
   `lastError: "gave up"` and return nothing. Otherwise add one to `attempts`, push `nextAttemptAt`
   60 seconds out as a lease, and return the payload with the new `attempts` number.
2. POST to `N8N_WEBHOOK_URL` with a 10 second timeout. Redirects are not followed.
3. `outbox.settle` (internal mutation), given the `attempts` number from step 1. It does nothing
   unless the row is still `pending` and its `attempts` equals that number, so a slow old delivery
   can't overwrite a newer one. A 200 whose body is the event's ID marks it `delivered`; that is
   what the workflow answers, so a 200 from anything else doesn't count. Anything else stores `lastError` and sets
   `nextAttemptAt` by backoff: 30 s, 2 min, 10 min, 30 min. A failure on attempt 5 marks it `failed`.

A scheduled action runs at most once and is not retried by Convex (docs). So a cron job runs
`outbox.sweep` every minute: it takes up to 50 `pending` rows that are due, oldest first, and
schedules `deliver` for each. That covers the planned retries, an action that died mid-flight (its
lease runs out and the row is due again), and a backlog after an outage, 50 a minute.

Guarantee, in full: every event is delivered to n8n and acknowledged at least once, or ends as
`failed` where an admin sees it (`admin.listFailedDeliveries`). With n8n stopped, an event fails
after five attempts, between 43 and 50 minutes after it was created; tests use fake timers.

n8n workflow `request-notification.json`:
Webhook (POST, Raw Body, respond with a node) → Crypto (HMAC of binary `data`) → Code (constant-time
compare, `sentAt` check) → IF valid. Invalid → Respond 401. Valid → Code "Seen before?" → IF new.
New → Execute Workflow `send-notification.json` (the mock notification: the one line above) → Code
"Remember it" → Respond 200 with the event's ID. Not new → Respond 200 with the event's ID.

The 200 is sent only after the notification step has succeeded. If that step fails, the run errors,
the webhook answers 5xx, Convex retries, and the error workflow records the run. So a notification
is retried until it is sent.

Repeats are filtered in the workflow. "Remember it" runs after the notification and writes the
event's ID, and the newest `occurredAt` per request, to the workflow's static data, which n8n
stores between runs. "Seen before?" reads it. Entries older than two hours are dropped; with n8n
reachable, Convex's five attempts span about 43 minutes (a backlog or unset configuration can
stretch that past the two hours). n8n's Remove Duplicates node isn't used because it records an
event before the notification is sent, and would then swallow the retry of one that failed. What
is left: two copies of one event that arrive in the same instant can both pass, because n8n has
no lock around static data. Convex never sends two at once (the lease), so that takes a replayed
copy racing the original.

A workflow ID must be 21 characters or fewer. n8n silently doesn't save static data for a longer
one (source: `isWorkflowIdValid`; found by running it).

The notification is its own workflow so that the request workflow can keep no run data at all
(`saveDataSuccessExecution` and `saveDataErrorExecution` are `none`). Otherwise the run history
would hold, for every rejected request, the HMAC the Crypto node computed for a body the sender
chose: a signing service for anyone who can read the history. Checked in n8n's database after a
run of accepted, rejected and failing requests: no stored run holds the computed HMAC. A failure
is still recorded by the error workflow, and the notification workflow keeps its own failed runs.

Convex reads only the first few bytes of the answer, enough to compare with the event's ID.

## Workflow 2: overdue reminders (n8n to Convex)

Two Convex HTTP actions. Both: POST only, `Content-Type: application/json`, body at most 16 KiB
(the `Content-Length` header is checked before reading and the byte length after), signature
required. Wrong type 415, too large 413, bad or stale signature 401, bad body 400, in that order.
A method other than POST gets 404 from Convex's router, which only knows these two routes as POST,
before any of this code runs. With `CONVEX_INBOUND_SECRET` unset, every call gets 401.

The body is read as bytes, at most 16 KiB of them, and decoded strictly: a byte-order mark is kept
and bytes that aren't UTF-8 are refused (400). So the text that is checked against the signature
turns back into exactly the bytes that arrived.

**`POST /n8n/overdue-loans`**, body `{ "sentAt": 1797400000, "runId": "<uuid>", "cursor": null }`.

`runId` is made once per n8n run. `cursor` is `null` on the first call and then whatever the last
response returned. `sentAt` must fall on the server's current UTC day as well as inside the 300
seconds: a call signed just before midnight and replayed just after would otherwise claim the new
day's loans for a run that reminds nobody. The check is inside the mutation that claims, so the
day can't turn between the check and the claim.

`reminders.claimOverdue` (internal mutation) reads one page of 100 loans from the `by_status_end`
index (`approved`, `endDate < day`), starting at `cursor`. `day` is the server's UTC day; the caller
can't choose it. For each loan it looks up the `reminders` row for `day`:

- no row: insert one as `claimed` with this `runId`, and return the loan;
- a `claimed` row with this same `runId`: return the loan again, change nothing;
- any other row: skip the loan.

Response:

```json
{ "day": "2026-12-16", "cursor": "<opaque>", "hasMore": false,
  "loans": [ { "loanId": "<requests _id>", "borrowerId": "<users _id>", "borrowerName": "Ada",
               "toolName": "Cordless drill", "endDate": "2026-12-10" } ] }
```

What this buys:

- **No duplicate reminders.** A second run that day has a different `runId`, so it is handed only
  loans nobody has claimed. The read and the inserts are one serializable transaction (docs), so
  two runs at once can't both claim a loan.
- **A lost response loses nothing.** n8n's retry sends the same `runId` and `cursor` and gets the
  same page back.
- **A replayed request claims nothing new.** It carries the old `runId` and `cursor`, both signed.
- **Each call does bounded work**: 100 loans and 100 index lookups, however many are overdue. n8n
  calls again with the new `cursor` while `hasMore` is true, so 101 overdue loans are all handled.

Each field is used by the reminder text: `To Ada (<borrowerId>): Cordless drill was due back on
10 Dec.` `loanId` and `day` are for the write-back.

**`POST /n8n/reminders`**, body `{ "sentAt": ..., "runId": "...", "loanId": "...", "day": "2026-12-16", "status": "sent" | "failed" }`.

`reminders.record` (internal mutation) looks up `[loanId, day]` through the index. No row, or a row
claimed by another run: 400, since that reminder was never handed out to this run. Row is `claimed`: set the status, answer `{ "recorded": true }`.
Row is already `sent` or `failed`: change nothing, answer `{ "recorded": false }`. It never looks at
the loan's current state, so a tool returned between the fetch and the write-back changes nothing,
and a repeat gets the same 200.

Guarantee, in full: at most one reminder per loan per day. If n8n dies after the claim and before the
send, or the write-back fails all its tries, the row stays `claimed`, which the app shows as
"Reminder not confirmed" to the owner, the borrower and the admin. The next day's run reminds
again. This side was chosen because a repeated reminder is the failure the brief names.

n8n workflow `overdue-reminders.json`:
Schedule Trigger (daily 09:00 UTC) → Code "Start the run" (Convex's address, a random `runId`) →
Code (build the body string) → Crypto (HMAC of that string) → HTTP Request (Raw body, the same
string; Retry On Fail, 3 tries, 5 s). From there two branches, the first run to its end before the
second starts:

1. Code "Mock reminders" (one line per loan, and the write-back string with `sent`, or `failed`
   if building that loan's reminder threw) → Crypto → HTTP Request (same retry).
2. IF `hasMore` → Code "Next page" (same `runId`, the new `cursor`) → back to the body-building node.

The page check doesn't hang off the loans, so an empty page with more to come still moves on.

One loan's failed send is written back as `failed` and the rest carry on. A write-back that fails
all three tries stops the run, and the error workflow records it. The node retries as a whole, so
every write-back in the page is sent again; one that was already recorded is answered 200 and
changes nothing. Loans whose write-back never arrived stay `claimed`, which the app shows as
"Reminder not confirmed". Loans on later pages were never claimed and wait for the next day's run.
A failed fetch stops the run the same way.

Error handling in n8n: `error-handler.json` starts with an Error Trigger and writes one line naming
the workflow, the node and the execution. Both workflows name it as their error workflow. Failed
runs also show in n8n's Executions list. The Error Trigger does not fire on manual test runs (docs),
so the README shows how to see it with a published workflow.

Bonus: the three request lists return `lastReminder: { day, status } | null`, and the UI prints
"Reminder sent 2 days ago", "Reminder failed" or "Reminder not confirmed".

## n8n in Docker

`docker-compose.yml`: image `docker.io/n8nio/n8n:3.6.4`, port `127.0.0.1:5678:5678`, a named volume,
`GENERIC_TIMEZONE=UTC`, `TZ=UTC`, `NODE_FUNCTION_ALLOW_BUILTIN=crypto`,
`EXECUTIONS_DATA_MAX_AGE=72`, and `extra_hosts: host.docker.internal:host-gateway` for Linux.
n8n forces an owner sign-up on first visit (docs). Workflows are imported with `n8n import:workflow`
and published with `n8n publish:workflow --id`. The two Crypto credentials are created by hand in the
n8n UI; the README says where.

n8n keeps the data of the notification workflow's runs, which is where the mock notification is
read, for 72 hours instead of the default 14 days. For a run of the request workflow it keeps
only the request as it arrived, marked deleted, and removes that within about an hour (n8n's
default buffer). The payloads hold a display name, a user ID, a request ID, a
tool name and dates, and nothing else.

Exported JSON is committed without `pinData`, `staticData`, `shared` and `meta`. A script,
`scripts/check-workflows.mjs`, fails if any of those keys or anything that looks like a secret is
present; it runs in the test command.

## Next.js and Clerk

- next 16.5.1 (16.5.2 is a security release that pnpm's 24-hour release-age guard would not
  install on 16 Dec 2026; it goes in before hand-in), react 19.3, @clerk/nextjs 7.15.1, convex 1.51.2, Node >= 22.12. Exact versions are
  pinned in `package.json`.
- Scaffold without Tailwind and without Cache Components. One `globals.css`.
- `proxy.ts` (the Next.js 16 name for middleware) runs `clerkMiddleware` and sets a
  Content-Security-Policy built by `lib/csp.ts`: a per-request nonce, `script-src` with
  `'strict-dynamic'` and no `unsafe-inline`, `connect-src` limited to this site, the Convex URL (http
  and ws), the Clerk host read from the publishable key, and `*.protect.clerk.com` for Clerk's bot
  check. Clerk's own
  `contentSecurityPolicy: { strict: true }` option was not used: in 7.15.1 it leaves
  `'unsafe-inline'` in `script-src` (browsers ignore it next to a nonce, but the header says it) and
  allows hosts this app never calls (Stripe, Google Maps, telemetry). A nonce makes every page
  render dynamically. `style-src` keeps `'unsafe-inline'` because Clerk's components need it
  (docs). Dev adds `'unsafe-eval'`; production does not.
- `next.config.ts` `headers()`: `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and
  `Strict-Transport-Security` in production only. `frame-ancestors 'none'` goes in the CSP.
- Public page `/`: the name LendLoop, the tagline "Borrow what you need. Lend what you don't.", the
  list from `tools.listPublic`, and a "Sign in to lend or borrow" button that opens Clerk's sign-in.
- App pages: `/app` (all tools, category filter), `/app/listings`, `/app/requests`, `/app/incoming`,
  `/app/admin`. The `/app` layout calls `auth.protect()`, which is there for the redirect to sign-in.
  The access control is in Convex.
- Clerk and Convex are joined by Clerk's Convex integration; Convex reads `CLERK_JWT_ISSUER_DOMAIN`.
  The client uses `ConvexProviderWithClerk` and gates on `useConvexAuth()`. `users.ensure` runs once
  after sign-in.
- After sign-in the user lands on `/app` (`signInFallbackRedirectUrl`). Phase 7 tests a sign-in link
  with `redirect_url=https://example.org`: the pass result is landing on `/app` or another page of
  this site. Run 16 Dec 2026 with example.com: it did not go to the outside site, which is the
  point of the test, but it did not land on `/app` either. It stopped on a Clerk page that says it
  cannot redirect (SECURITY.md, "Browser pass").
- No Server Actions and no route handlers. The browser talks to Convex over its own connection with
  a bearer token, not a cookie.

## Environment variables

| Name | Where | Secret |
|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | no |
| `CLERK_SECRET_KEY` | `.env.local` | yes |
| `NEXT_PUBLIC_CONVEX_URL` | `.env.local`, written by `convex dev` | no |
| `CONVEX_DEPLOYMENT` | `.env.local`, written by `convex dev` | no |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env | no |
| `N8N_WEBHOOK_URL` | Convex env | no |
| `N8N_WEBHOOK_SECRET` | Convex env and n8n credential | yes |
| `CONVEX_INBOUND_SECRET` | Convex env and n8n credential | yes |

## Known limits

- The two HTTP endpoints have no rate limit. Convex gives an HTTP action no client address, and a
  shared counter would let anyone who can reach the port lock n8n out. The signature check runs
  before any database read, and the body is capped. In production this belongs at a gateway.
- A reminder can be lost for one day if n8n dies between claim and send (above).
- Someone who captured a signed fetch and replays it inside the 300 seconds, on the same day, gets
  that run's page again. If a loan on it came back in the meantime, the page reaches one loan
  further, and that loan is claimed for the same run, which still reminds it when it gets there.
  Nothing is lost and no reminder repeats; the replayer sees one more loan's five fields. Calls
  travel over the loopback interface here, and over TLS in production.
- Within one run a page is fetched once. Only the HTTP node's own retry repeats a fetch, and it
  does so before any reminder on that page is sent. So "sent, write-back failed, fetched again,
  sent again" can't happen inside a run.
- A duplicate mock notification is possible only when two copies of one event arrive in the same
  instant, or more than two hours apart. n8n's static data has no lock. A real sender would also
  pass `eventId` to its mail provider as the idempotency key.
- A write-back that fails all its tries stops that day's run. Loans on pages it hadn't reached get
  no reminder until the next day.
- Display names are not unique. Notifications carry the user ID as well for that reason.

## Acceptance criteria

Each is a test or a command with a pass or fail result. "Break-tested" means the check was removed,
the test was seen to fail, and the check was put back.

1. Every public function except `tools.listPublic` throws `UNAUTHENTICATED` with no identity.
2. Every public `admin.*` function succeeds as admin and throws `NOT_FOUND` as a user. Break-tested.
   `admin.grantAdmin` is not in the public API (`api.admin.grantAdmin` does not exist).
3. Passing `role`, `ownerId`, `borrowerId`, `status`, `trustedLender` or `removedAt` to any mutation
   that doesn't list it is rejected, and a new user is `user` and not trusted.
4. User A cannot update or remove user B's tool; the owner can. Break-tested.
5. `tools.listPublic` rows have exactly the keys `name` and `category`, and omit tools on loan or removed.
6. No query returns `tokenIdentifier`; each query has a `returns` validator.
7. Every illegal transition and every wrong-actor call on a request throws. Break-tested per actor rule.
8. Two requests on one tool cannot both be approved; approving an expired request is rejected.
9. An admin can remove another user's tool, its pending requests become `declined` with one event
   each, and the same admin cannot decline, approve or return a request directly.
10. Dates: `2027-02-30` rejected, `2028-02-29` accepted, a 30-day range accepted, 31 rejected,
    end before start rejected, start yesterday rejected.
11. Creating a request or changing its status inserts exactly one `outbox` row, with the right
    recipient and a snapshot that a later tool rename doesn't change.
12. `outbox`: a 200 that names the event marks delivered, any other reply doesn't; nothing is sent
    and no attempt is used until the URL and secret are set and the URL is https or local; failures back off and end `failed` after 5 attempts; a leased row
    is not sent twice; five deliveries that die without settling end `failed`; a late `settle` from
    an old attempt changes nothing.
13. A signed body verifies; an unsigned, a tampered and a stale one are rejected, on Convex (tests,
    including the fixed vector) and on n8n (commands in the README).
14. Both HTTP endpoints return 401 without a valid signature and 413, 415 as specified.
15. `/n8n/overdue-loans`: a second run (new `runId`) on the same day gets no loan the first run
    claimed. The same call repeated (same `runId` and `cursor`) returns the same loans and adds no
    row. With 101 overdue loans, following the cursor returns all 101 once. A loan due today or in
    the future is never returned.
16. A write-back for an unclaimed loan-day is 400. The same write-back twice leaves one row and
    answers 200 both times, also after the loan has been returned.
17. The overdue response rows have exactly the five listed fields.
18. Signed out, `/` shows the name, the tagline, the list and the sign-in button; `/app` redirects to sign-in.
19. `curl -sI` on `/` shows the CSP and the three static headers.
20. `scripts/check-workflows.mjs` passes on the committed exports and fails on a planted secret.
21. Against real n8n and real local Convex: a request made in the browser produces one mock
    notification; a loan made overdue produces one reminder and a `sent` row; running the reminder
    workflow again that day produces nothing; with the notification step made to fail, Convex
    retries and the error workflow records the run.
22. Lint, typecheck and tests pass on a fresh clone.

## Testing plan

| Layer | What | Tool |
|---|---|---|
| Unit | dates, state machine table, signing | vitest |
| Function | every Convex function, as each kind of caller | convex-test (mock backend, `withIdentity`, `t.fetch`, fake timers) |
| Integration | signed calls against real n8n and real local Convex (criteria 13, 21) | curl commands kept in the README |
| Browser | each flow as signed-out, user, admin | by hand in Phase 7 |

Two things the design assumes and Phase 6 checks first: that `.paginate()` can be used inside a
mutation, and that n8n can loop back on `hasMore`. If the first fails, the cursor becomes the last
loan's end date and ID. If the second fails, the schedule runs hourly instead and each run takes one page.

convex-test is a mock: it has no cron support and no size or time limits (docs). So the cron wiring,
the body cap and the n8n legs are proven by running them against the real local deployment.

## Dependencies

Runtime: `next`, `react`, `react-dom`, `@clerk/nextjs`, `convex`. Dev, from the Next.js scaffold:
`typescript`, `@types/*`, `eslint`, `eslint-config-next`. Dev, needs Sunny's yes: `vitest`,
`convex-test`, `@edge-runtime/vm`. Nothing else.

## Out of scope

Real email or Slack delivery, photos, messaging, a hosted demo, booking a tool for later while it is
out on loan, editing a request's dates, expiring stale pending requests automatically, rate limits
on the HTTP endpoints.

## Rollback

Each phase is one PR, squash-merged. Undo is reverting that PR. The local deployment holds no data
worth keeping.
