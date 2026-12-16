# Claim overdue reminders at the moment n8n fetches them

## Status

Accepted. Decided 2026-12-16, recorded 2026-12-16. Not implemented yet; see PHASES.md.

## Context and Problem Statement

The brief says write-backs must be idempotent "so retries do not create duplicate records or reminders". The first design made only the write-back idempotent. A review showed that two workflow runs could both fetch the same loan, both send, and both write back, leaving one row and two reminders.

## Decision Drivers

- No duplicate reminder, whatever n8n retries
- A lost HTTP response must not lose work silently

## Considered Options

1. **Claim on fetch.** The endpoint inserts a `claimed` row per loan and day, tagged with the n8n run's ID, in the transaction that returns the loans.
2. **Idempotent write-back only.**
3. **De-duplicate in n8n** with its Remove Duplicates node.

## Decision Outcome

Chose option 1. A second run gets only unclaimed loans. A retry with the same run ID and cursor gets the same page again. The write-back updates a claimed row and nothing else.

### Why the others lost

Option 2 was rejected because it prevents duplicate rows, not duplicate reminders.

Option 3 was rejected because that node's history is bounded and local to the n8n instance, and it records an item before the send has happened.

## Consequences

**Good:**
- At most one reminder per loan per day, enforced in a serializable transaction.
- The write-back never depends on the loan's current state, so a tool returned mid-run changes nothing.

**Bad / accepted costs:**
- If n8n dies between the claim and the send, that day's reminder is lost. The row stays `claimed` and the app shows "Reminder not confirmed". At-most-once was chosen over at-least-once on purpose.
- A fetch is a POST with a side effect, which is unusual for something called "list".

## Related

- [docs/SPEC.md](../SPEC.md)
