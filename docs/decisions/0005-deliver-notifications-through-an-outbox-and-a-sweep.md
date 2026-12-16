# Deliver notifications through an outbox row and a cron sweep

## Status

Accepted. Decided 2026-12-16, recorded 2026-12-16. Not implemented yet; see PHASES.md.

## Context and Problem Statement

Convex must call an n8n webhook when a request is created or changes status. A mutation can't make an HTTP call; an action can, but Convex runs a scheduled action at most once and does not retry it (docs: "actions will be executed at most once, and permanently fail if there are transient errors").

## Decision Drivers

- No status change without an event, and no event without a change
- A failed delivery must be retried and, if it gives up, visible

## Considered Options

1. **Outbox row in the same mutation, an action to deliver, a cron sweep to retry.**
2. **Schedule the action from the mutation and nothing else.**
3. **The `@convex-dev/action-retrier` or `workpool` component.**

## Decision Outcome

Chose option 1. Scheduling from a mutation is atomic with it (docs), which gives the first driver. The row carries attempts, a lease and a status, which gives the second.

### Why the others lost

Option 2 was rejected because one n8n outage or one crashed action would lose the notification with no record.

Option 3 was rejected because it adds a dependency outside the fixed stack for about sixty lines, and the retry logic is exactly what the interview will ask about.

## Consequences

**Good:**
- Every event ends as `delivered` or `failed`, and failed ones are listed for the admin.
- A slow old delivery can't overwrite a newer one: `settle` checks the attempt number.

**Bad / accepted costs:**
- At least once, not exactly once: a lost 2xx means n8n is called again and the mock notification repeats.
- The sweep runs every minute whether or not anything is due.
- convex-test has no cron support, so the sweep's schedule is proven by running it, not by a unit test.

## Related

- [docs/SPEC.md](../SPEC.md)
