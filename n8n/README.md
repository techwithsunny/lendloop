# n8n workflows

n8n 3.6.4 runs in Docker on `127.0.0.1:5678`. The workflow files in `workflows/` were written by hand
and checked by importing them into that version and sending real requests (results below).

| File | What it does |
|---|---|
| `request-notification.json` | Receives a signed event from Convex, checks it, skips a repeat, has the notification sent, answers. |
| `send-notification.json` | Writes the mock notification. Called by the workflow above. |
| `overdue-reminders.json` | Once a day, asks Convex for overdue loans, writes a mock reminder for each, tells Convex how it went. |
| `error-handler.json` | Runs when another workflow fails and writes one line about it. |

## Set up

1. Start n8n: `docker compose up -d`. Open http://localhost:5678 and create the owner account it asks for.
2. Import and publish the workflows. The folder is mounted in the container at `/workflows`.

   ```sh
   docker compose exec n8n n8n import:workflow --separate --input=/workflows
   docker compose exec n8n n8n publish:workflow --id=lendloopErrors
   docker compose exec n8n n8n publish:workflow --id=lendloopNotify
   docker compose exec n8n n8n publish:workflow --id=lendloopRequest
   docker compose exec n8n n8n publish:workflow --id=lendloopReminders
   ```

   n8n takes up to half a minute to start serving a newly published workflow. If the import says
   `/workflows` doesn't exist, run `docker compose restart n8n` and import again. Seen once on
   Docker Desktop for Mac.
3. Make one secret for this direction, for example with `openssl rand -hex 32`. It goes in two places
   and nowhere else:
   - In n8n: Credentials, new credential of type **Crypto**, name `LendLoop: Convex to n8n`, field
     **Hmac Secret**. Then open the request workflow's "HMAC of the raw body" node, pick that
     credential, save and publish.
   - In Convex: `npx convex env set N8N_WEBHOOK_SECRET` (it asks for the value, so it stays out of
     your shell history).
4. Tell Convex where n8n is: `npx convex env set N8N_WEBHOOK_URL http://127.0.0.1:5678/webhook/lendloop-request`

5. For the reminders, the other direction, make a second secret. It also goes in two places:
   - In n8n: a second **Crypto** credential, name `LendLoop: n8n to Convex`. Pick it in both
     "Sign" nodes of the reminders workflow, save and publish.
   - In Convex: `npx convex env set CONVEX_INBOUND_SECRET`
6. Tell the reminders workflow where Convex is. Open its "Start the run" node and set `CONVEX_URL`
   to the value of `NEXT_PUBLIC_CONVEX_SITE_URL` from `.env.local`, with `host.docker.internal` in
   place of `127.0.0.1`. An address is not a secret, so it lives in the workflow.

Two secrets, one per direction, so leaking one doesn't open the other. Convex refuses a reminder
call signed with the notification secret (tested).

Until both Convex variables are set, events wait in the outbox as `pending`. No attempt is used, and
they go out within a minute of the second one being set. The URL must be `https`, or `http` to
`127.0.0.1` or `localhost`.

## How a request is checked

The signature is HMAC-SHA256 over the exact bytes of the body, as lowercase hex, in the header
`X-LendLoop-Signature`. The body carries `sentAt` (Unix seconds), so the time is signed too.

1. The Webhook node keeps the raw body. The Crypto node computes its HMAC with the secret from the
   credential. The secret is never in the workflow file, only the credential's id and name.
2. A Code node compares the two with `crypto.timingSafeEqual` and rejects a `sentAt` more than
   300 seconds from now. Not valid: answer 401.
3. "Seen before?" skips an event whose `eventId` was already handled, and one that is older than the
   last event handled for the same request. A skipped event is still answered with 200.
4. Otherwise the notification workflow runs, then "Remember it" records the event, then the answer
   is 200 with the event's id as the body. Convex counts a delivery only when it gets that id back.

The 200 comes after the notification step. If that step fails the answer is 500, nothing is
remembered, Convex tries again later, and the error workflow records the failed run.

What has been handled is kept in the workflow's static data for two hours. With n8n reachable,
Convex's five attempts span about 43 minutes. One limit: n8n has no lock around static data, so two copies of one event
arriving in the same instant can both be notified.

Two things that are easy to break when editing:

- A workflow id must be 21 characters or fewer. n8n doesn't save static data for a longer one and
  says nothing, so repeats would stop being skipped.
- The request workflow keeps no run data, for runs that end normally or that fail
  (`saveDataSuccessExecution` and `saveDataErrorExecution` are `none`). With either on, the run
  history could hold the HMAC computed for a rejected body, which anyone who can read the history
  could use as a valid signature for a body of their choice.

## Check it yourself

With the workflows published and your secret in `KEY`:

```sh
U=http://127.0.0.1:5678/webhook/lendloop-request
BODY='{"eventId":"evt_demo","type":"request.approved","requestId":"req_demo","occurredAt":1000,"sentAt":'$(date +%s)',"recipient":{"userId":"user_demo","displayName":"Ada"},"toolName":"Cordless drill","startDate":"2026-12-20","endDate":"2026-12-22"}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$KEY" | awk '{print $NF}')

# Signed and fresh: 200, body evt_demo
curl -s -w ' [%{http_code}]\n' -X POST "$U" -H 'Content-Type: application/json' -H "X-LendLoop-Signature: $SIG" --data-binary "$BODY"
# The same request again: 200, and no second notification under Executions
curl -s -w ' [%{http_code}]\n' -X POST "$U" -H 'Content-Type: application/json' -H "X-LendLoop-Signature: $SIG" --data-binary "$BODY"
# No signature: 401
curl -s -w ' [%{http_code}]\n' -X POST "$U" -H 'Content-Type: application/json' --data-binary "$BODY"
# Body changed after signing: 401
curl -s -w ' [%{http_code}]\n' -X POST "$U" -H 'Content-Type: application/json' -H "X-LendLoop-Signature: $SIG" --data-binary "${BODY/Ada/Eve}"
```

To see a stale request refused, sign a body whose `sentAt` is 301 seconds old.

What these returned on 16 Dec 2026, against n8n 3.6.4 with a throwaway test key. The last column was
read from n8n's database after the run.

| Request | Answer | Notifications written |
|---|---|---|
| Signed, fresh | 200 with the event's id | 1 |
| The same event again | 200 with the event's id | 0 |
| A newer event for the same request | 200 with the event's id | 1 |
| An older event for that request, arriving late | 200 with the event's id | 0 |
| No signature | 401 | 0 |
| Body changed after signing | 401 | 0 |
| Correctly signed, `sentAt` 301 seconds old | 401 | 0 |
| Signed, unknown event type (the notification step throws) | 500, and the error workflow ran | 0 |
| That same event again with a valid type | 200 with the event's id | 1 |

After those nine requests no stored run held a computed HMAC. The failed one was still recorded by
the error handler. It wrote the error's message then. It no longer does, because an error's text
can quote the data it was handling. After that change the same failing request was sent again and
the handler wrote `Workflow "LendLoop: request notification" failed at node "Send notification"
(execution 66)`. n8n's own record of the handler's run still holds the error text, for 72 hours.

And from a real local Convex deployment to this n8n:

| Situation | Outbox row |
|---|---|
| n8n running | `delivered` after 1 attempt |
| n8n stopped | `pending`, 1 attempt, error `network`, next try in 30 seconds |
| n8n started again | `delivered` on attempt 2, picked up by the minute sweep |
| URL set to plain `http` on another host | `pending`, 0 attempts, nothing sent |

## The overdue reminders

Every day at 09:00 UTC the workflow makes a random run id and calls Convex:

1. `POST /n8n/overdue-loans` with `{ sentAt, runId, cursor }`. Convex answers with up to 100 loans
   that are out and past their end date, and in the same transaction marks each as claimed for
   today by this run.
2. For each loan it writes the mock reminder, then `POST /n8n/reminders` with
   `{ sentAt, runId, loanId, day, status }`. Convex takes it only from the run that was given the loan.
3. While Convex says there are more, it asks for the next page with the same run id.

Each body is built as text once, signed as that text by the Crypto node, and sent as that text, so
the bytes that are signed are the bytes that arrive.

Why a borrower gets one reminder a day, whatever n8n does:

- A second run that day has another run id and is given only loans nobody has claimed.
- A retry of the same call has the same run id and gets the same loans, with nothing new claimed.
- A call must be signed on the day it claims for. One signed before midnight and replayed after
  is refused.
- The write-back only changes a claimed row, once. A repeat is answered 200 and changes nothing.

The other side of that choice: if n8n dies between the claim and the reminder, or the write-back
keeps failing, that loan gets no second try that day. The app shows it as "Reminder not confirmed", and the next day's run tries again.

What a real run did on 16 Dec 2026, n8n 3.6.4 against a local Convex deployment, with throwaway
test keys and a copy of the workflow set to run every minute:

| Situation | Result |
|---|---|
| 3 loans overdue, 1 due today, 1 returned | 3 reminders, 3 rows `sent`, all from the first run |
| The same workflow ran again every minute for several minutes | No further reminder, still 3 rows |
| 101 loans overdue | 101 rows `sent` from one run, in two pages |
| Convex's secret removed, so it answers 401 | The run failed at "Fetch overdue loans" after its retries, no row was written, and the error handler recorded the failure |
| The write-back sent to an address that answers 404 | 3 reminders written, the run failed at "Record the reminder" after its retries, the error handler recorded it, 3 rows stayed `claimed`, and the next run reminded nobody again |

## Where to see things

- The mock notification is the output of the "Mock notification" node, in a run of
  "LendLoop: send notification" under Executions.
- A mock reminder is in the output of the "Mock reminders" node, in a run of
  "LendLoop: overdue reminders".
- A failure produces a run of "LendLoop: error handler", which names the workflow, the node and the
  run. It leaves out the error's text. A failed notification run is also in the list with its data. The error handler only
  fires for published workflows, not for manual test runs.
- n8n keeps run data for 72 hours (`EXECUTIONS_DATA_MAX_AGE` in `docker-compose.yml`). A notification
  run holds a display name, a user id, a request id, a tool name and two dates.

## Before committing a workflow

Export it from n8n, remove `pinData`, `staticData`, `shared` and `meta`, and run `pnpm test`.
`scripts/check-workflows.mjs` fails if one of those keys is left, if a credential carries more than
its id and name, or if anything looks like a secret. It can't recognise every secret. The rule that
does the work is that a secret only ever goes into an n8n credential.
