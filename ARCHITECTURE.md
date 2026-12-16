# Architecture

LendLoop is a tool-lending board: a Next.js front end, Clerk for sign-in, Convex for data and every
rule, and n8n for two automations. Most of it is plain CRUD. The two parts that aren't are the
authorization, which lives entirely in Convex functions because a signed-in user can call them
directly with any arguments, and the n8n integration, where signed messages cross a boundary in both
directions and must survive retries without losing or repeating work.

The reasoning behind each choice is in [docs/SPEC.md](docs/SPEC.md).
This covers what is unlikely to change; the filesystem covers the rest.

## Where it runs

Everything runs on one machine. The setting with the largest consequences is that Convex is a
**local deployment**: a cloud deployment cannot call `localhost`, so it could not reach n8n in Docker.

```
browser ──HTTP──▶ Next.js  :3000        pages and security headers only, no data access
browser ──WebSocket + bearer token──▶ Convex  :3210     queries and mutations
Convex  ──signed POST──▶ n8n  127.0.0.1:5678            request notifications
n8n     ──signed POST──▶ Convex HTTP actions  :3211*    overdue list, reminder write-back
browser ──▶ Clerk (hosted)                               sign-in; issues the token Convex verifies
```

\* 3210 and 3211 are Convex's defaults. If they are taken it picks others; the real ones are in
`.env.local` as `NEXT_PUBLIC_CONVEX_URL` and `NEXT_PUBLIC_CONVEX_SITE_URL`.

## Code map

| Where | What lives there |
|---|---|
| `app/` | Pages. `/` is public; everything under `/app` needs a session. No Server Actions, no route handlers. |
| `proxy.ts` | Clerk middleware and the Content-Security-Policy. Next.js 16's name for `middleware.ts`. |
| `convex/schema.ts` | The six tables. The source of truth for data shape. |
| `convex/lib/` | Shared rules: `auth.ts` (`requireUser`, `requireAdmin`), `requests.ts` (request state machine), `dates.ts`, `signing.ts`, `rateLimit.ts`. |
| `convex/*.ts` | One file per area: `users`, `tools`, `requests`, `admin`, `outbox`, `reminders`, `http`, `crons`. |
| `n8n/` | Workflow JSON, four files, and the setup guide. |
| `docker-compose.yml` | n8n, pinned, bound to localhost. |
| `scripts/` | `check-workflows.mjs`: fails if an export holds a secret or run data. |

`convex/_generated/` is written by `convex dev`. Don't edit it.

## Authorization

```
public function
  └─ requireUser(ctx) or requireAdmin(ctx)     convex/lib/auth.ts
       └─ load the row, compare its owner or borrower to the caller
            └─ transition(...) for any request status change     convex/lib/requests.ts
```

Identity comes only from the verified token. No function accepts a user ID or role to say who is
calling. The UI hides what a user can't do, but that is presentation; removing every check in the UI
changes nothing about what a caller can do.

## Convex and n8n

Outbound, an outbox: the mutation that changes a request writes an event row in the same
transaction. An action delivers it; a cron sweep re-schedules anything due, because Convex runs a
scheduled action at most once and does not retry it. Rows are leased while in flight and marked
failed after five attempts.

Inbound, claim on fetch: when n8n asks for overdue loans, Convex records a claim for each loan and
day in the same transaction that returns them, tagged with that n8n run's ID. A second run that day
gets nothing; a retried call gets the same page back. The write-back only updates a claimed row.

Both directions sign the raw request body with HMAC-SHA256, with the timestamp inside the body, and
use a separate secret per direction.

## Testing

Convex functions are tested with convex-test, a mock backend in JavaScript, called as each kind of
user. It has no cron support and enforces no size limits, so the cron wiring, the HTTP body cap and
both n8n legs are proven by running them for real; those commands are kept in the README. Every
access rule has an allowed test and a rejected test, and each was break-tested once: check removed,
test seen to fail, check restored.

## CI and branching

No CI. Lint, typecheck and tests run locally before each commit. Nothing is committed to `main`
directly: one branch and one squash-merged PR per phase.

## Invariants

**Every public Convex function starts with `requireUser` or `requireAdmin`, except `tools.listPublic`.**
Nothing in the type system enforces this. A test calls each public function with no identity and
expects `UNAUTHENTICATED`; a new function that is missing from that test is the way it breaks.

**No query returns a whole document.** Each has a `returns` validator, so an added field fails at
runtime instead of reaching a browser.

**A tool has at most one approved request.** Enforced in `requests.approve` by reading the
`by_tool_status` index inside the mutation. Convex has no unique constraint; the transaction is the guard.

**A request's status changes only through `transition`.** Enforced by review and by grep: no other
code patches `status`.

**No secret is in the repository, including the n8n exports.** Enforced by `check-workflows.mjs` in
the test command and the pre-push secret scan.
