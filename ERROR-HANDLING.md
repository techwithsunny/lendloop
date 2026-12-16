# Error Handling

The plan from [docs/SPEC.md](docs/SPEC.md). Updated as each phase lands.

## Taxonomy

| Class | Means | Caller does | User sees |
|---|---|---|---|
| **Expected** | A rule said no: not signed in, not yours, invalid input, tool already on loan, a cap | Nothing to retry | A sentence for that code |
| **Transient** | n8n or the network didn't answer | Retry per the table below | Nothing; an admin sees it if it gives up |
| **Programmer** | A bug: a missing env var, a row that should exist and doesn't | Fail loudly, don't catch | "Something went wrong" |

Expected errors are `ConvexError({ code })`, thrown from Convex functions. The codes, all of them:

| Code | Means |
|---|---|
| `UNAUTHENTICATED` | No valid session. |
| `NOT_FOUND` | The row doesn't exist **or** the caller may not touch it. One code for both on purpose, so an ID can't be probed. |
| `INVALID` | An argument breaks a rule the validator can't express: a length, a date, an expired request. |
| `CONFLICT` | The move isn't legal now: the tool already has a loan, the request isn't pending. |
| `LIMIT` | A cap or the rate limit. |

Anything else thrown inside a function is a programmer error. Convex hides its message from the
client outside development, which is the behaviour wanted.

The two HTTP endpoints answer with status codes instead: 400 bad body, 401 bad or stale signature,
413 too large, 415 not JSON. A missing secret also gives 401: nothing verifies. A 401 never says
which check failed.

## What never to do

- **Never swallow an error silently.** The one deliberate catch is around the POST to n8n in
  `outbox.deliver`, and it records the failure on the row.
- **Never catch a programmer error to keep going.**
- **Never show a raw error to a user**, and never store one: `outbox.lastError` is one of
  `HTTP <status>`, `wrong reply`, `timeout`, `network`, `gave up`. Not a response body, not a header.
- **Never treat a missing secret as "signature valid".**

## Retry and timeout policy

| Operation | Timeout | Retries | Backoff | Idempotent? |
|---|---|---|---|---|
| Query or mutation from the browser | Convex client default | Convex client | Convex client | Mutations: the client sends each once |
| Mutation hitting a write conflict | — | Convex retries it | — | Yes, by design: it is re-run from the start |
| `outbox.deliver` to n8n | 10 s | 5 attempts, then `failed` | 30 s, 2 min, 10 min, 30 min | Yes, on `eventId`: n8n skips an event it has handled. Limit: two copies in the same instant |
| n8n to `/n8n/overdue-loans` | n8n node default | 3 tries | fixed 5 s | Yes: the same run ID and cursor get the same page |
| n8n to `/n8n/reminders` | n8n node default | 3 tries | fixed 5 s | Yes: only a claimed row changes, once |

- Only transient failures are retried. A 4xx from n8n is still retried, because for the outbox it
  most likely means n8n isn't set up yet; it ends as `failed` like the rest.
- No jitter: there is one sender. Total time is capped by the attempt count, 43 to 50 minutes.
- No circuit breaker.
- Convex does not retry a scheduled action. The cron sweep is the retry.

## Logging

| Level | Use for | Goes to |
|---|---|---|
| `error` | A delivery that gave up; a missing secret | Convex logs (`npx convex logs`, the local dashboard) |
| `info` | The mock notification and reminder lines | n8n execution data |

- **Never log:** secrets, signatures, full payloads, tokens. No email exists to log.
- **Always include:** the outbox row ID or the loan ID and day, which is enough to find the rest.
- n8n keeps execution data, payloads included, for 72 hours (set in docker-compose; the default is 14 days).

## User-facing errors

One function in the front end maps a `ConvexError` code to a sentence. The default, for anything
without a code, is "Something went wrong. Please try again." Forms show the sentence next to the
button that caused it.

## Reporting and alerting

- **Crash reporting:** none.
- **What pages a human:** nothing. Failed deliveries are listed on the admin page; failed n8n runs
  are in n8n's Executions list and are recorded by the error workflow.
- For production: an alert on any `failed` outbox row and on the error workflow firing.

## Boundaries

- **Front end:** `app/error.tsx` shows the default message and a retry button.
- **Convex HTTP actions:** each handler checks method, type, size and signature in that order and
  returns a status code; nothing thrown reaches n8n as a stack trace.
- **`outbox.deliver`:** catches the failed POST and settles the row.
- **n8n:** the error workflow, set on the two workflows a trigger starts. The notification
  workflow is called by the request workflow, and its failure is reported through that one.
