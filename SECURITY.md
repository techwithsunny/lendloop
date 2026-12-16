# Security

Status: **built**, 16 Dec 2026. Each control below names where it lives and what backs it:

- **test**: an automated test in this repo, run by `pnpm test`. The test's name is quoted.
- **run**: done by hand against the real thing (n8n 3.6.4 in Docker, a local Convex deployment) and
  written up in [n8n/README.md](n8n/README.md). Not repeated by `pnpm test`.
- **docs**: read in the vendor's documentation or source for the pinned version. Not tested here.

Anything with no test and no run is under [Not tested](#not-tested), not here.

Pinned versions: next 16.5.2, @clerk/nextjs 7.15.1, convex 1.51.2, n8n 3.6.4. The reasoning behind
each choice is in [docs/SPEC.md](docs/SPEC.md).

## Threat model in one paragraph

Three kinds of caller: an anonymous visitor, a signed-in neighbor, and whoever can reach the two webhook
surfaces (n8n's webhook URL and Convex's HTTP endpoints). The signed-in neighbor is the main adversary:
they have a valid token and will call Convex functions directly, with arguments the UI would never send.
The UI is therefore not a security boundary at all.

## Authentication and authorization (Convex)

- Identity comes only from `ctx.auth.getUserIdentity()`. No function takes a user ID, role or owner
  to decide who the caller is. `convex/lib/auth.ts`.
  test: "ensure refuses a role argument", "create: refuses status, borrower or owner as arguments",
  "create: refuses an owner, a removal date or an unknown category or condition from the caller".
- Every client-callable function refuses a caller with no identity, except a short named list of
  open ones. The caller is looked up by `requireUser` or `requireAdmin`, directly or through a
  helper that loads the row and checks the caller against it. (`users.ensure` reads the identity
  itself: it is what creates the user.) A new function fails the suite until it is on one list or
  the other. HTTP routes are not in that inventory; there are two, both in `convex/http.ts`.
  test (`convex/access.test.ts`): "<function> is refused with no identity" for each one,
  "every public function is in PROTECTED or OPEN".
- Ownership is checked by loading the row and comparing its owner to the caller, inside the mutation
  that changes it. `convex/tools.ts`, `convex/requests.ts`.
  test: "update and remove: allowed for the owner", "update and remove: refused for anyone but the
  owner, and nothing changes".
- Role lives in the `users` table. No caller can choose or raise a role: a new user is always
  written as `user`, and the only function that sets `admin` is internal, run from a terminal. `convex/admin.ts`.
  test: "grantAdmin makes an admin, and only the internal API has it", "ensure creates a plain user:
  role user, not trusted".
- Admin functions: allowed for an admin, refused for everyone else. `convex/admin.ts`.
  test: "listUsers: allowed for an admin…" / "listUsers: refused for a normal user…", the same
  pair for `removeTool`, `setTrustedLender` and `listLoans`, and one test covering both sides for
  `listFailedDeliveries`.
- Being an admin doesn't make someone a party to a loan.
  test: "an admin can't approve, decline, cancel or return someone else's request".
- Request status changes go through one function, `transition` in `convex/lib/requests.ts`, so an
  illegal move is refused in one place. It has a `system` actor for exactly one case: declining a
  removed tool's pending requests.
  test: "the legal moves, each by the right person", "every other move from every status is refused,
  and nothing changes" (tried as the person who could make that move from the right status), "the
  wrong person is refused for every move: the other party and a stranger" (from the status where
  the move is legal).
- Every function declares its arguments and its return value. Object validators reject extra keys
  (docs), so a caller can't slip `role` or `ownerId` into a mutation.
  test: "every function declares what it takes and what it returns". It covers queries, mutations
  and actions, public and internal. The two HTTP routes check their fields by hand (below).
- Strings have length limits; category and condition are fixed lists; dates must be real days.
  test: "create and update: empty or over-long text is INVALID", "create: date rules",
  "only real calendar days pass".
- Missing and forbidden give the caller the same error, `NOT_FOUND`, so IDs can't be probed.
  test: "listUsers: refused for a normal user, as NOT_FOUND, even when an admin exists".
- Functions only n8n or the scheduler should reach are `internal*`. n8n reaches them through two
  HTTP endpoints that check a signature first (below).

## Data minimization

- The public query builds its rows on the server with name and category only. `convex/tools.ts`.
  test: "listPublic: works signed out, rows have exactly name and category".
- Every query returns picked fields and has a `returns` validator, so an extra field fails instead
  of leaking. test: the exact field lists in `tools.test.ts`, `requests.test.ts`, `admin.test.ts`
  and `reminders.test.ts`, for example "the overdue list gives exactly five fields per loan…".
- What one user sees of another: a display name, and on the board whether the lender is marked
  trusted. An admin also sees each user's role and trusted flag. No email is stored at all. The
  Clerk identifier never leaves Convex.
  test: "me returns four fields and never the token identifier", "list: shows availability, the
  owner by name only…", "listUsers: allowed for an admin, with picked fields only".
- A user's lists hold only their own rows.
  test: "lists: the borrower sees their requests, the owner sees incoming, a stranger sees neither",
  "listMine: only the caller's tools".
- A notification payload carries an event ID, the event type, a request ID, two timestamps, the
  recipient's user ID and display name, the tool's name and the two dates. `convex/outbox.ts`.
- The mock notification prints the recipient's name and user ID, the tool, the dates and the event
  ID. The mock reminder prints the borrower's name and user ID, the tool and the end date. That is
  the notification itself. Neither prints a secret or a signature.
- What n8n keeps (run, read from n8n's database): notification and reminder runs for 72 hours
  instead of the default 14 days. For the request workflow, which handles the signature, only the
  request as it arrived, marked deleted, removed by n8n within about an hour. No stored run held
  the HMAC computed for a rejected body.
- An error stored with a failed delivery is a short reason (`timeout`, `network`, `HTTP 500`).
  test: "the stored error is a short reason, never n8n's response".
- The n8n error handler writes the workflow, the node and the run number, not the error's text.
  test: "the n8n error handler says where a run failed and never repeats the error's text"; run.
  Limit: n8n itself stores what it passed to the handler, error text included, for the same 72 hours.

## Webhooks, both directions

- HMAC-SHA256 over the raw request body, hex, in `X-LendLoop-Signature`. The body carries `sentAt`,
  so the time is signed. `convex/lib/signing.ts`.
  test: "sign matches openssl for the fixed example", "verify accepts the right signature and
  nothing else", "a timestamp is fresh within 300 seconds either way".
- Convex verifies with `crypto.subtle.verify` over the bytes it received. That the comparison is
  constant-time is the platform's property, not something tested here. `convex/http.ts`.
  test: "both endpoints refuse a call that isn't signed, fresh, JSON and small", "the signature is
  over the bytes received: a byte-order mark or bad UTF-8 in front is refused".
- n8n verifies with the Crypto node (secret in a credential) and `crypto.timingSafeEqual` in a Code
  node. run: unsigned, changed after signing, and 301 seconds old were each answered 401.
- One secret per direction, so leaking one does not open the other. A missing secret means refused.
  test: "with no inbound secret set, a call signed with an empty secret is refused" (on the
  overdue endpoint; both endpoints share the check).
- The Convex endpoints take only POST with JSON, capped at 16 KiB, and check each field they use
  by hand, because an HTTP action has no auth and no validators of its own (docs). A field they
  don't use is ignored. The body is read, up to the cap, before the signature can be checked; the
  signature is checked before any database read.
  test: as above, plus "a bad runId or cursor is refused before anything is claimed".
- Convex sends only to an `https` URL, or `http` on this machine, doesn't follow redirects, and
  counts a delivery only on a 200 whose body is the event's ID.
  test: "the address must be https, or http on this machine", "a 200 that doesn't name the event is
  not a delivery", "an answer that never ends is cut off, not read to the end".

### Delivering a notification

What this gives is: an event can't be missed at the moment of the change, delivery is tried up to
five times, and a failure is visible. It is not a guarantee that every notification arrives.

- The event row is written in the same transaction as the status change. test: "each status change
  writes exactly one event, to the person who didn't make it", "a refused move writes no event".
- A scheduled action runs at most once and Convex does not retry it (docs), so a cron re-schedules
  what is due. Rows are leased while in flight and back off: 30 seconds, 2, 10 and 30 minutes.
  After the fifth attempt a row is marked failed and shown to an admin. Nothing retries it after
  that.
  test: "a failure is retried with backoff and ends as failed after five attempts", "deliveries
  that die without reporting back end as failed", "an event in flight is not sent a second time",
  "a late report from an old attempt changes nothing". run: n8n stopped and started again.

### Avoiding a repeat

Convex can send an event again after n8n already handled it (the answer was lost, or the attempt
timed out), so the receiving side removes repeats where it can.

- The request workflow remembers the event IDs it has handled, after the notification went out,
  and skips a repeat. run: a repeat was answered 200 with no second notification.
  A repeat still gets through in three cases: n8n stops between sending the notification and
  remembering it; two copies arrive in the same instant (n8n has no lock around that memory); or
  the copy arrives more than two hours later. With n8n reachable the five attempts span about 43
  minutes, but a backlog (the sweep takes 50 rows a minute) or unset configuration can stretch that.
- It also skips an event older than the last one handled for the same request. run: a late older
  event was answered 200 with no notification. This is by request, not by recipient, so a late
  "new request" notice to the owner is dropped once a later event for that request has gone to
  the borrower. That later event only exists because the owner approved or declined the request, or
  the tool was removed, so the notice is out of date either way. Convex records the skipped event
  as delivered.
- Reminders: a loan is claimed for a day by one n8n run, inside one Convex mutation. Another run
  that day gets only unclaimed loans. A repeat of the same call by the same run gets that run's
  loans again, so a retry works. The write-back only changes a row that run was given. `convex/reminders.ts`.
  test: "a second run on the same day gets nothing, and a repeat of the first call gets the same
  loans", "101 overdue loans come in two pages and each is claimed once", "posting the same
  write-back twice leaves one reminder record", "a write-back is refused for a reminder that was
  never handed out", "a fetch signed before midnight and replayed after it claims nothing for the
  new day". run: one reminder per loan across repeated runs.
  Limits: a repeat returns the overdue list as it is now, so if a loan on it came back in between,
  the page reaches one loan further and that loan is claimed for the same run. And one reminder a
  day rests on n8n fetching each page once per run, which the workflow does: only the HTTP node's
  own retry repeats a fetch, before any reminder on that page is written.
- n8n tries each of its two calls to Convex three times, five seconds apart, and a failed run
  starts the error workflow. run: both failure cases in `n8n/README.md`.

## Secrets

- Next.js: only `NEXT_PUBLIC_*` values reach the browser, and none of them is a secret.
- Convex secrets are Convex environment variables, set with `npx convex env set NAME`, which
  prompts, so the value stays out of shell history (docs). n8n secrets are Crypto credentials,
  never a node's field, because fields are exported and credentials are exported by id and name only.
- The workflow files are checked on every `pnpm test` for leftover run data and for anything that
  looks like a secret. `scripts/check-workflows.mjs`.
  test: "the committed workflows are clean", "a planted secret or leftover export data is caught".
  It can't recognise every secret; the rule that does the work is the line above.
- `.env.example` has names and empty values. `.env*` is gitignored.
- Not enforced by this repo: a pre-push secret scan runs from a git hook on the author's machine.
  A fresh clone doesn't get it, and there is no CI.
- The git history was scanned with gitleaks on 16 Dec 2026 (run: 18 commits, no leaks found). The
  three long random-looking strings in it are test values: a fixed HMAC example, the HMAC of a
  fixed body with an empty key, and a planted fake secret the workflow checker must catch.

## Browser

- **XSS:** React's escaping. The UI doesn't step round it: no `dangerouslySetInnerHTML`, and no
  `href`, `src` or `style` built from data.
  test: "the UI never writes HTML itself, and every link, source and style is fixed text". It is
  a text search of `app/` and `components/` for the usual spellings, not a proof.
- **Content-Security-Policy:** a per-request nonce and `strict-dynamic` for scripts, no
  `unsafe-inline` for scripts, connections only to this site, Convex and Clerk. `lib/csp.ts`, set
  in `proxy.ts`. test (`lib/csp.test.ts`): five tests of the policy text, including "only the origin
  of the Convex URL is used, so a bad setting can't inject a directive".
  **Styles keep `'unsafe-inline'`**, because Clerk's components need it (docs). Development adds
  `'unsafe-eval'`; production does not.
- **Other headers:** `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production
  (`next.config.ts`), and `frame-ancestors 'none'` in the policy.
  test: "the fixed security headers are set, and HSTS only in production", "framing, plugins, base
  and form targets are locked down".
- **CSRF:** the browser sends its token to Convex inside the WebSocket and as an `Authorization`
  header, not as a cookie (read in the convex 1.51.2 client source). A cross-site form can't make
  a Convex call. Clerk's own session is a cookie, so the app has no route handler and no Server
  Action that could act on it.
- Route protection is `auth.protect()` in the `/app` layout. It is for UX. The real check is in Convex.

## Abuse and limits

- Creating listings, editing a listing and creating requests: each 10 a minute per user, counted in fixed one-minute
  windows. `convex/lib/rateLimit.ts`.
  test: "create: the 11th in a minute is LIMIT, for that user only", "update: the 11th in a minute
  is LIMIT, for that user only", "create: the 11th request in a
  minute is LIMIT".
- Caps: 50 live listings per owner, 20 pending requests per borrower and per tool.
  test: "create: the 51st live tool is LIMIT, and removing one frees a place", and the two
  "20 pending requests" tests.
- Every list is paged. A caller can ask for at most 50 rows a page. A page can still come back
  longer when the caller names where it ends; one with more than 100 rows is refused. The overdue
  endpoint gives n8n 100 loans a page. `convex/lib/page.ts`.
  test: "a page is at most 50 rows whatever the caller asks for", "a page that names a far-away end
  is refused instead of read in full".

## Dependencies

- The brief fixes the stack. Three test tools were added with the author's agreement: vitest,
  convex-test and @edge-runtime/vm. Nothing else.
- Lockfile committed, runtime dependencies at exact versions. pnpm's 24-hour release-age rule is
  on; `pnpm-workspace.yaml` lists the exact versions let through early (Clerk at the start, and
  next 16.5.2, a security release installed about 22 hours after it came out). n8n's image is pinned to 3.6.4 by digest and bound to `127.0.0.1`.

## Browser pass (run, 16 Dec 2026)

A production build (`pnpm build`, `pnpm start`) on localhost, a real Clerk development instance with
its Convex integration on, the local Convex deployment, and four Clerk test users. Nothing here is
an automated test; it is what happened on that day.

- **Headers as they arrive:** `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS and the
  policy are on the response, and there is no `X-Powered-By`. Two requests got two different
  nonces, and all 16 script tags on the home page carried their request's nonce. The browser
  console showed no policy violation on any page.
- **Signed out:** `/app` and `/app/admin` redirect to Clerk's sign-in. After sign-out,
  `/app/listings` does too.
- **User flows:** list a tool, request it from a second account, approve, mark returned. A tool
  named `<img src=x onerror=…>` with a `<script>` description: the name showed as text on the
  board, the listings, both request lists and the admin loan list, the description on the board
  and the listings. No script ran and no element was added.
- **Reminder line:** with a reminder row added by hand to the local database, the owner's, the
  borrower's and the admin's list each showed "Reminder sent today" on that loan.
- **Admin:** a user who opens `/app/admin` sees the not-found page (the HTTP status is 200; the
  page reads the caller's role and shows not-found, and the admin functions refuse on their own,
  below). After `admin:grantAdmin` from the CLI the
  same account sees the page, and its trusted-lender switch and loan filter work.
- **Calling Convex directly**, over HTTP, without the UI:
  - no token, valid arguments: `tools:list`, `tools:listMine`, `tools:create`, `requests:create`
    and `admin:listUsers` answer `UNAUTHENTICATED`; `tools:listPublic` answers with `name` and
    `category` only.
  - the borrower's token: `tools:update` and `tools:remove` on the owner's tool, and
    `requests:approve` and `requests:markReturned` on the borrower's own request, answer
    `NOT_FOUND`. All five public admin functions answer `NOT_FOUND`. `admin:grantAdmin`,
    `outbox:claim` and `reminders:claimOverdue` answer "Could not find public function".
  - the owner's token: `requests:approve` on a loan already returned answers `CONFLICT`.
  - bad input with the borrower's token: a second pending request for the same tool (`CONFLICT`);
    end before start, past dates, 30 February, a year-long loan and a 2,000-character name
    (`INVALID`); an extra `ownerId` or `role` field is refused by the argument validator.
  - broken tokens: a changed signature, `alg: none`, the subject swapped to another user with the
    old signature, and a token 75 seconds old are all refused by Convex.
  - afterwards the roles and tools in the database were unchanged.
- **The two n8n endpoints:** no signature and a wrong signature get 401; GET gets 404.
- **Redirect after sign-in:** signing in at Clerk with `redirect_url=https://example.com/…` did
  not go to example.com. It stopped on a Clerk page saying "You are signed in, but Clerk cannot
  redirect to your application". A sign-in that starts from `/app` comes back to `/app`.
- **The token:** in this instance a session token had `aud: "convex"`, the instance's issuer, 60
  seconds between issue and expiry, and no name or email claim. Three users created then are
  "Neighbor". After the optional `given_name` claim from the README was added, a new user with a
  first name got it as display name. Rows that exist are never changed.
- **Error text:** the local Convex deployment sends a stack trace with file names in an error
  response. Convex's error-handling docs say a production deployment redacts a server error to
  the function name and a generic "Server Error", with no stack trace, and still sends a
  `ConvexError`'s data, which here is the error code. Not run here, because there is no production
  deployment.
- **Clerk's session cookie** (`__session`) can be read by script on the page. That is how Clerk
  works. React's escaping keeps injected text from becoming script, and the script policy is the
  second layer. A script that does run on the page could read it.

## Not tested

These are written down so nobody reads them as claims.

- **Social sign-in.** The Clerk instance tested has email and password only; Google is switched
  off. The policy has not been tried against any provider's redirect.
- **Browsers.** The browser pass used one Chromium. No other browser was tried.
- **A production Clerk instance.** Everything ran against a development instance on localhost.
  Production uses different cookies and domains.

## Known gaps that are decisions

- No rate limit on the two HTTP endpoints. An HTTP action gets no client address, and a shared
  counter would let anyone who can reach the port lock n8n out. The signature check runs before any
  database read, and the body is capped. In production this belongs at a gateway.
- Reads are not rate limited, and neither are approve, decline, cancel and mark-returned (each
  can happen once per request, and creating requests is limited). Page sizes are capped. A flood
  of traffic is a job for the host and a gateway, not for this code.
- Nothing is deleted on a schedule. Delivered notifications, reminder rows, removed tools and old
  requests stay in the database. They hold a display name, a user id, a tool name and dates.
- A reminder can be lost for one day if n8n dies between claiming and sending. If the write-back
  keeps failing, the reminder went out but stays unconfirmed. Either way nothing is sent again that
  day: chosen over the opposite failure, a repeated reminder. The app shows both as "Reminder not
  confirmed".
- Styles are allowed inline by the CSP, because of Clerk.
- A paged query reads the over-long range before it refuses it. Convex's own per-query read limits
  bound that.
- Display names are not unique. Notifications carry the user ID as well. With Clerk's default
  token in the instance tested, every user was "Neighbor" (see the browser pass).
- The overdue endpoint checks a cursor's type and length, not that it is one Convex issued. A
  correctly signed call with a made-up cursor is answered 500 by Convex ("Failed to parse cursor")
  and claims nothing (run, 16 Dec 2026). n8n only sends back the cursor Convex gave it. The same
  is true of a made-up cursor on any paged query from a signed-in browser.
