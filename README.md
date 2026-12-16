# LendLoop

A neighborhood tool-lending board. Neighbors list tools, ask to borrow them, and the owner approves
or declines. n8n sends a notification when a request changes and a reminder when a loan is overdue.

Next.js 16 (App Router), TypeScript strict, Clerk, Convex, n8n in Docker. The assignment is in
[BRIEF.md](BRIEF.md).

> **How it was checked:** the access rules in Convex by automated tests (117 tests in the repo), both
> automations (four workflow files) against a real n8n and a real local Convex, install, lint,
> typecheck, tests and build on a fresh clone, and the main flows in a browser against a real Clerk
> development instance as a signed-out visitor, a user and an admin. [SECURITY.md](SECURITY.md)
> lists each control with its test, and what was not tested.

## What runs where

```
browser ──▶ Next.js  :3000                      pages and security headers, no data access
browser ──WebSocket + bearer token──▶ Convex    every query, mutation and access rule
Convex  ──signed POST──▶ n8n  127.0.0.1:5678    request notifications
n8n     ──signed POST──▶ Convex HTTP actions    overdue list, reminder write-back
browser ──▶ Clerk (hosted)                      sign-in; issues the token Convex verifies
```

Everything except Clerk runs on your machine. Convex runs as a local deployment and needs no Convex
account. It has to be local: a cloud Convex deployment can't call n8n on `localhost`.

More in [ARCHITECTURE.md](ARCHITECTURE.md), [DATABASE.md](DATABASE.md) and
[ERROR-HANDLING.md](ERROR-HANDLING.md). The reasoning behind each choice is in
[docs/SPEC.md](docs/SPEC.md).

## Set up

You need Node 24 (22.13 or newer satisfies each tool's stated range; 24 is what this was built
and tested on), pnpm, Docker, and a free Clerk application.

1. Install.

   ```sh
   pnpm install
   cp .env.example .env.local && chmod 600 .env.local
   ```

2. Clerk. Create an application in the Clerk dashboard. Put its two API keys in `.env.local` as
   `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`. Then turn on Clerk's Convex
   integration (for the development instance) and copy the Frontend API URL it shows. You need it
   in step 4.

   Optional, for first names: in the Clerk dashboard under Sessions, customize the session token
   with `{ "given_name": "{{user.first_name}}" }`. In the development instance tested, users
   otherwise appeared as "Neighbor". The app uses the token's `name`, then `given_name`, and
   stores it when it first creates the user's row. Existing users are unchanged.

3. Convex. Start it and leave it running. The first time it asks whether to log in: choose
   "Start without an account (run Convex locally)".

   ```sh
   pnpm convex
   ```

   It writes `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` and `NEXT_PUBLIC_CONVEX_SITE_URL` to
   `.env.local`. Then it stops with "Environment variable CLERK_JWT_ISSUER_DOMAIN is used in auth
   config file but its value was not set". That is expected.

4. In a second terminal, give Convex the Frontend API URL from step 2. An address is not a secret.

   ```sh
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
   ```

5. Start the app and open http://localhost:3000.

   ```sh
   pnpm dev
   ```

6. Make yourself an admin. Sign in once so your user exists, find its id, and grant the role. There
   is no other way to become an admin: the function is not part of the public API.

   ```sh
   npx convex data users
   npx convex run admin:grantAdmin '{"userId":"<the _id from the line above>"}'
   ```

7. n8n. `pnpm n8n` starts it in Docker on `127.0.0.1:5678`. Importing the workflows and setting the
   two signing secrets takes six short steps, in [n8n/README.md](n8n/README.md). Until Convex has
   n8n's address and the first secret, the app works and notifications wait in a queue.

## Environment variables

| Name | Where it lives | Secret |
|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | no |
| `CLERK_SECRET_KEY` | `.env.local` | **yes** |
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | `.env.local`, written by Convex | no |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex (`npx convex env set`) | no |
| `N8N_WEBHOOK_URL` | Convex | no |
| `N8N_WEBHOOK_SECRET` | Convex, and an n8n credential | **yes** |
| `CONVEX_INBOUND_SECRET` | Convex, and an n8n credential | **yes** |

Set a secret with `npx convex env set NAME` and no value. It asks for the value, so it stays out of
your shell history. Secrets are kept out of this repo by where they live: `.env.local` is
gitignored, and an n8n workflow file refers to a credential by id and name only.

## Commands

| Command | What it does |
|---|---|
| `pnpm convex` | Local Convex backend; pushes functions on every save |
| `pnpm dev` | Next.js dev server |
| `pnpm n8n` | n8n in Docker |
| `pnpm test` | 117 tests, then a check of the workflow files for anything that looks like a secret |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | As named. `build` needs step 3 done first |

## Who can do what

| | Signed out | Neighbor | Admin |
|---|---|---|---|
| See the names and categories of available tools | yes | yes | yes |
| See the full board, list tools, ask to borrow | | yes | yes |
| Edit or remove a listing | | their own | their own; remove anyone's |
| Approve, decline or mark returned | | the tool's owner | only as an owner |
| Cancel a request | | the borrower | only as a borrower |
| See all users and all loans, mark a lender trusted, see failed notifications | | | yes |

## Security decisions

The full list, with the test behind each line, is [SECURITY.md](SECURITY.md). The ones that shaped
the code:

- **The UI is not a control.** A signed-in neighbor can call any public Convex function with any
  arguments its validators accept. So each one works out who is calling from the verified token
  only, and where a row belongs to someone, checks that against the row in the database. No function accepts a user id or a role to say who the caller is.
  Each rule has a test for the right caller and one for the wrong caller.
- **A new function can't be left open by accident.** A test lists every public function and fails
  until a new one is either marked open or shown to refuse a caller with no identity.
- **Status changes go through one function.** `pending → approved → returned` and the other legal
  moves are in one table in `convex/lib/requests.ts`. Tests try every other move from every
  status, and every legal move as the wrong person.
- **Webhooks are signed in both directions**, HMAC-SHA256 over the raw body, with the time inside
  the signed body and a five-minute window. Each direction has its own secret.
- **A notification is queued with the change, tried a fixed number of times, and a failure is
  visible.** Convex writes the event in the same transaction as the change and tries delivery up
  to five times with backoff. After that it is marked failed and an admin sees it. An attempt can
  succeed without Convex hearing so, so n8n skips an event it has already handled.
- **A reminder is claimed before it is sent.** Convex records, per loan and per day, which n8n run
  was given it, so a second run or a replayed call can't remind the same person again.
- **Browser:** a Content-Security-Policy with a per-request nonce and `strict-dynamic` and no
  `unsafe-inline` for scripts, so a script needs the nonce or has to be loaded by one that has it.
  No user text is placed in a link, a source or a style.

## Data minimization

- A signed-out visitor gets a tool's name and category, built on the server. Nothing else leaves.
- Every query returns a picked list of fields and declares it, so an added database field can't
  reach a browser by accident.
- Neighbors see each other's display name and whether a lender is marked trusted, nothing more.
  No email address is stored.
- A notification carries the recipient's display name and user id, the request and event ids, the
  tool's name and two dates.
- n8n keeps run data for 72 hours instead of its default 14 days. For the workflow that checks
  incoming signatures it keeps only the request as it arrived, for about an hour.

## Known limits

- The two HTTP endpoints n8n calls have no rate limit. The body is capped at 16 KiB and the
  signature is checked before any database read.
- If n8n dies between claiming a reminder and sending it, that loan gets no reminder that day. The
  app shows "Reminder not confirmed" and the next day's run tries again. The other choice was a
  possible double reminder.
- A notification that fails five times is not retried again. It stays on the admin page.
- A notification can repeat if n8n stops between sending it and recording it, or if two copies of
  one event arrive in the same instant.
- The CSP allows inline styles, because Clerk's components need them.

## In production

This setup is for one laptop. Before real neighbors used it:

- Convex in the cloud and n8n on a public HTTPS address, with the two endpoints behind a gateway
  that rate limits by address.
- The site behind a CDN or gateway that absorbs floods of traffic. The limits in this repo are per
  signed-in user and per request; nothing in application code stops a network-level flood.
- Sign-up abuse limited in Clerk (bot protection), since every account gets its own allowance.
- A real mail provider in place of the mock notification, with the event id as its idempotency key.
  That closes the duplicate case above.
- The two signing secrets rotated on a schedule. Each side would accept the old and the new one
  during a change.
- Workflow failures and failed deliveries sent to a person. Today a workflow failure is a run in
  n8n and a failed delivery is a row on the admin page.
- A secret scan and the test suite in CI. Today the scan is a git hook on the author's machine.
- Deleting a user and their data on request. There is no delete-account flow.
