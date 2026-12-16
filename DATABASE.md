# Database

**Engine:** Convex (document database, local deployment)
**Migration tool:** none; Convex checks the data against the schema on every push
**Schema source of truth:** `convex/schema.ts`. Until that file exists, the "Data model" section of
[docs/SPEC.md](docs/SPEC.md). If this file and the schema disagree, the schema wins.

## Schema

Six tables. The field list with types is in the spec and then in `convex/schema.ts`; what follows is
what one row means.

| Table | One row is |
|---|---|
| `users` | A person who has signed in at least once. Holds the role and the Trusted Lender flag. No email. |
| `tools` | A listing. `removedAt` set means it was deleted by its owner or removed by an admin. |
| `requests` | A borrow request. The same row becomes the loan when approved, and its history when returned. |
| `outbox` | One notification event owed to n8n, with a snapshot of the text fields taken when it happened. |
| `reminders` | One overdue reminder for one loan on one day: claimed by an n8n run, then sent or failed. |
| `rateLimits` | A per-user counter for one action in the current minute. |

## Relationships

```
users 1---N tools        ownerId: who lends it
users 1---N requests     borrowerId: who asked
tools 1---N requests     toolId; requests.ownerId is copied from the tool at creation
requests 1---N reminders requestId, one per day
users 1---N outbox       recipientId: who the notification is for
requests 1---N outbox    requestId: which request the news is about
```

Nothing cascades and nothing is hard-deleted. Removing a tool sets `removedAt` and declines its
pending requests in the same mutation; an approved loan on it stays and can still be returned.
`requests.ownerId` can't go stale because a tool's owner never changes.

## Indexes

| Index | Table | Why it exists |
|---|---|---|
| `by_token` | `users` | Find the caller's row from the token on every authenticated call. |
| `by_removed` | `tools` | All live tools, for the public list and the board. |
| `by_owner` | `tools` | "My listings", and counting an owner's live tools for the cap. Ends in `removedAt`. |
| `by_category` | `tools` | The category filter. Ends in `removedAt`. |
| `by_borrower` | `requests` | "My requests", newest first. |
| `by_borrower_status` | `requests` | Counting a borrower's pending requests for the cap. |
| `by_owner` | `requests` | "Incoming requests". |
| `by_tool_status` | `requests` | Does this tool have an approved loan? Which requests are pending on it? |
| `by_status_end` | `requests` | Overdue loans: approved, end date before today. |
| `by_status_next` | `outbox` | Rows due for delivery; failed rows for the admin view. |
| `by_request_day` | `reminders` | Has this loan a reminder for this day? The last reminder for a loan. |
| `by_key` | `rateLimits` | The caller's counter for an action. |

## Migration policy

- **Reversible?** Not applicable. There is no deployed data. A schema change that the existing local
  data doesn't fit is fixed by clearing the local deployment.
- **Zero-downtime?** Not applicable.
- **Data migrations:** none.
- **Applied by:** `npx convex dev` pushes the schema on save.

For production this would change: Convex rejects a schema the stored data doesn't match, so changes
go in two steps (add as optional, backfill, then tighten).

## Invariants

All are enforced in application code inside a mutation. Convex has no unique or foreign-key
constraints, but a mutation is a serializable transaction, so a read-then-write check inside one
mutation can't be raced. Someone editing data in the Convex dashboard bypasses all of them.

**One `users` row per `tokenIdentifier`.** `users.ensure` reads `by_token` and inserts only if empty.

**At most one `approved` request per tool.** `requests.approve` reads `by_tool_status` first.

**At most one `reminders` row per loan per day.** `reminders.claimOverdue` reads `by_request_day`
before inserting, and `reminders.record` only updates.

**A request's `status` only moves along the state machine.** Every change goes through `transition`.

**`role` is written in two places only:** `users.ensure` (always `user`) and the internal `admin.grantAdmin`.

**Dates are valid `YYYY-MM-DD` calendar days.** Checked when a request is created; the validator
only knows they are strings.

## Access patterns

- Public list: tools without `removedAt` and without an approved request, a page at a time.
- A user's own tools, own requests, and requests on their tools: each one index read.
- Approve: one read of `by_tool_status` for the tool, one write.
- Overdue: `by_status_end` with status `approved` and end date below today, minus loans that have a
  reminder row for today.
- Outbox sweep: `by_status_next` with status `pending` and time up to now, oldest first, 50 at most.

## Backup and recovery

None. The local deployment's data lives in `.convex/` in the project folder and is disposable. A
restore has never been tested because there is nothing to restore. In production: Convex's scheduled
backups, and a restore rehearsed before launch.
