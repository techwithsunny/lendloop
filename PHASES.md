# Build phases

**Current phase:** 0 — Spec
**Last updated:** 2026-12-16

Scope comes from [BRIEF.md](BRIEF.md). Security controls come from [SECURITY.md](SECURITY.md).
Each phase ends with a PR. Nothing is "done" without the test named in its "Done when".

## Phase 0 — Spec and accounts

**Status:** [x] Done 16 Dec 2026.

**Goal:** A written spec that answers every open question below, and a working Clerk application.

**Scope:**
- Write the spec (data model, function list with who may call each, request state machine, webhook
  contract, n8n workflow outlines). Get it reviewed before any code. It is [docs/SPEC.md](docs/SPEC.md).
- Answer the open questions at the bottom of this file by reading the current Convex, Clerk and n8n docs.
- Sunny creates the Clerk application (a browser step) and fills `.env.local`. No Convex login is
  needed: the app runs on a local Convex deployment, which needs no account.

**Done when:**
- [x] Spec reviewed twice (6 high and 10 medium, then 2 high and 3 medium), every one fixed in docs/SPEC.md
- [x] ARCHITECTURE.md, DATABASE.md and ERROR-HANDLING.md filled in from the spec
- [x] `.env.example` lists every variable with an empty value; `.env.local` exists, mode 600, gitignored
- [x] Clerk application created, its Convex integration activated, keys in `.env.local` (16 Dec 2026)

## Phase 1 — Skeleton and auth

**Status:** [x] Done 16 Dec 2026.

**Goal:** A visitor can sign in with Clerk and Convex knows who they are.

**Scope:**
- Next.js App Router project, TypeScript strict, lint, typecheck, test runner.
- Clerk wired to Convex through Clerk's Convex integration. A `users` row created on first sign-in, with `role` and `trustedLender`.
- Scaffold without Tailwind and without Cache Components (it conflicts with a nonce CSP). Turn off
  Convex's AI files first: `convex dev` otherwise writes its own `CLAUDE.md` and `AGENTS.md`.
- One place for auth: `requireUser(ctx)` and `requireAdmin(ctx)`. Every public function starts with one of them or is explicitly marked public.
- Security headers and CSP in place from the first page, not added at the end.

**Done when:**
- [x] A test calls a protected function with no identity and it throws (`convex/access.test.ts`, which also fails if a new public function isn't listed)
- [x] A test calls an admin function as a normal user and it throws (`convex/admin.test.ts`)
- [x] Response headers on `/` show the CSP and the other headers listed in SECURITY.md (unit tested in `lib/csp.test.ts`; seen on a running server 16 Dec 2026)

## Phase 2 — Listings and the public page

**Status:** [x] Done. Seen in a browser 16 Dec 2026 (SECURITY.md, "Browser pass").

**Depends on:** Phase 1 (ownership needs identity).

**Goal:** Users manage their own tools, and the public page shows available tools with name and category only.

**Scope:**
- Create, edit, delete own listing. Validated fields, length limits, category and condition from fixed lists.
- Public query that returns name and category and nothing else, built server-side.
- All tools with availability and a category filter. "My listings".

**Done when:**
- [x] A test proves user A cannot edit or delete user B's listing (`convex/tools.test.ts`)
- [x] A test proves the public query's result has exactly two fields per tool (same file; the `returns` validator also rejects a third)
- [x] The public page works signed out; the app pages redirect to sign-in (`tools.listPublic` is tested with no identity; the redirect seen in a browser 16 Dec 2026)

## Phase 3 — Borrow requests and loans

**Status:** [x] Done. Seen in a browser 16 Dec 2026 (SECURITY.md, "Browser pass").

**Depends on:** Phase 2.

**Goal:** The full loop works: request, approve or decline, mark returned.

**Scope:**
- Request a date range. Rules: not your own tool, end on or after start, not in the past, at most 30 days,
  and the tool has no approved loan. One loan per tool at a time.
- State machine: pending → approved | declined | cancelled; approved → returned. Every other move is rejected.
- Only the tool's owner approves, declines or marks returned. Only the borrower cancels.
- "My requests" and "Incoming requests".

**Done when:**
- [x] A test for every illegal transition and every wrong-actor call (`convex/requests.test.ts`: all 20 status and move pairs, and each move tried by the other party and by a stranger)
- [x] A test that two requests on one tool cannot both be approved (same file)

## Phase 4 — Admin

**Status:** [x] Done. Seen in a browser 16 Dec 2026 (SECURITY.md, "Browser pass").

**Depends on:** Phase 3.

**Goal:** An admin can remove any listing, see all loans and mark a Trusted Lender.

**Done when:**
- [x] Each admin function has a test as admin (allowed) and as user (rejected) (`convex/admin.test.ts`)
- [x] There is no way to become admin from the client: the test tries passing a role as an argument (to `users.ensure` and to `admin.setTrustedLender`; `admin.grantAdmin` is not in the public API)

## Phase 5 — n8n: notifications

**Status:** [x] Done, 16 Dec 2026. Run against real n8n 3.6.4 and a real local Convex deployment.

**Depends on:** Phase 3.

**Goal:** Every request creation and status change reaches n8n once, signed, and a failure is visible.

**Scope:**
- Outbox: the mutation that changes a request also records the event, in the same transaction. A separate action delivers it with retries and backoff.
- HMAC signature over the raw body, which carries the timestamp. n8n verifies it and rejects anything unsigned, stale or tampered.
- Payload carries only what the notification needs.
- `docker-compose.yml` for n8n with a pinned version. Workflow JSON exported with no secrets in it.
- Error workflow that records failed runs.

**Done when:**
- [x] A signed request is accepted, an unsigned one, a tampered one and a replayed old one are rejected (commands and results in `n8n/README.md`)
- [x] With n8n stopped, the event is retried and then marked failed where someone can see it (`convex/outbox.test.ts` with a fake clock for all five attempts; the first retry was also seen for real, `n8n/README.md`; failed events are in `admin.listFailedDeliveries`)
- [x] `grep` over the exported JSON finds no secret (`scripts/check-workflows.mjs`, run by `pnpm test`, with a test that plants secrets)

## Phase 6 — n8n: overdue reminders

**Status:** [x] Done 16 Dec 2026. Run against real n8n 3.6.4 and a real local Convex deployment.

**Depends on:** Phase 5 (same signing code, other direction).

**Goal:** A daily run reminds each overdue borrower once per day, however many times it retries.

**Scope:**
- Convex HTTP endpoint that lists overdue loans and claims each one for the day, so a second run gets
  nothing. Signed request required. Minimum fields.
- Convex HTTP endpoint for the write-back. Signed. It only updates a claimed loan-and-day row.
- Bonus: "Reminder sent 2 days ago" on each loan.

**Done when:**
- [x] Posting the same write-back twice leaves one reminder record (test)
- [x] Fetching the overdue list twice in one day returns each loan once (test; also seen for real: the workflow ran once a minute for several minutes and reminded each loan once)
- [x] Both endpoints reject an unsigned call (test; also seen for real with the secret removed: the run failed at the fetch and the error workflow recorded it)
- [x] A loan shows its last reminder in the app (the three lists return it and the text is tested; seen in a browser 16 Dec 2026 with a reminder row added by hand to the local database)

## Phase 7 — Hardening, docs, hand-in

**Status:** [~] Review, security pass, README, fresh-clone test and browser pass done. The Next.js
security update is left. One browser result differs from the spec: an off-site `redirect_url` was
not followed, but the visitor ended on a Clerk page, not on `/app`.

**Depends on:** all of the above.

**Goal:** A stranger can clone the repo, follow the README and have it running, and a reviewer who tries to break it can't.

**Scope:**
- Adversarial review of the whole diff by a second model, then a security pass against SECURITY.md line by line.
- Click through every flow in a real browser as three people: signed out, user, admin.
- README: setup, docker-compose, environment variables, architecture, security and data-minimization decisions, and the production note.
- Fresh-clone test: follow the README from an empty folder.

**Done when:**
- [x] Lint, typecheck and all tests pass on a fresh clone (16 Dec 2026; `pnpm build` too, once
      `pnpm convex` has written the Convex address)
- [x] Every "Done when" above still passes: tests, and the browser pass of 16 Dec 2026 (SECURITY.md)
- [x] Every claim in the README was checked against the code on the day it was written, the Clerk
      steps and the pages included (16 Dec 2026)
- [x] Repo history scanned for secrets (gitleaks, 16 Dec 2026: 18 commits, no leaks). Scan again
      on the day it is made public.
- [ ] next and eslint-config-next moved to 16.5.2, checks run again

## Sequencing rationale

Auth comes before any data because every later rule depends on knowing who is calling. Loans come before
n8n because the workflows only carry events the app already produces. Notifications come before reminders
because the reminder endpoints reuse the signing code. Hardening is a phase of its own for the final
review, but the controls themselves go in with each feature: a rule added later is a rule that was
missing for a while.

## Open questions, answered 16 Dec 2026

Short answers. The reasoning and the sources are in [docs/SPEC.md](docs/SPEC.md).

1. **Can a reviewer run everything on one laptop?** Yes: a local Convex deployment (no account) and
   n8n in Docker on localhost. A cloud Convex deployment can't call localhost. Run and confirmed for
   Convex to localhost; n8n to Convex is proven in Phase 6. A free Clerk application is still needed.
2. **How does n8n verify an HMAC?** Webhook node with Raw Body, the Crypto node with its secret in a
   credential, then a Code node for the constant-time compare. The export holds no secret.
3. **How is the first admin made?** An internal Convex mutation run from the CLI.
4. **Borrower's email?** Not stored. The mock notification uses the user ID and display name.
5. **Rate limiting.** Convex has none built in. A small counter on creating tools and requests, plus
   caps. The HTTP endpoints are not rate limited; the reason is in SECURITY.md.
6. **Dates.** UTC whole days as `YYYY-MM-DD`. Overdue is end date before today (UTC).
7. **Who may mark a loan returned?** The tool's owner.
8. **Hosted demo?** Sunny's call. Not planned: it needs cloud Convex, a public n8n and real secrets.

## Deferred

| Item | Why deferred | Revisit when |
|---|---|---|
| Real email or Slack delivery | A logged mock is accepted by the brief and needs no third-party secret | Sunny wants it for the demo |
| Photos of tools | Not in the brief; file upload is a large new attack surface | Never for this hand-in |
| Messaging between neighbors | Not in the brief | Never for this hand-in |
| Booking a tool for later while it is out | One loan at a time keeps "available" and "can be requested" the same rule | If the brief's owner asks |
| Rate limit on the HTTP endpoints | No client address in a Convex HTTP action; belongs at a gateway | Production |
