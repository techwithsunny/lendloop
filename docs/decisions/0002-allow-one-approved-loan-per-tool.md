# Allow one approved loan per tool at a time

## Status

Accepted. Decided 2026-12-16, recorded 2026-12-16. Not implemented yet; see PHASES.md.

## Context and Problem Statement

The brief asks for a public list of "available" tools and for borrowing "for a date range". The first design let a tool hold several approved, non-overlapping bookings, and called a tool available when it had none. A review found the two rules disagreed: a tool booked for next month vanished from the available list today, while one overdue and not returned could be booked again.

## Decision Drivers

- One rule a person can state in a sentence
- No query whose answer depends on the clock (a Convex query result is cached until its data changes, so it would go stale at midnight)

## Considered Options

1. **One approved loan per tool.** Approved and not yet returned means unavailable and not requestable.
2. **Bookings by date**, with availability computed for today.
3. **Bookings by date**, with availability meaning "no approved loan at all".

## Decision Outcome

Chose option 1. "Available" and "can be requested" become the same test, and it reads only data.

### Why the others lost

Option 2 was rejected because availability would depend on today's date inside a query, and because an overdue loan needs special handling to keep its tool unavailable.

Option 3 was rejected because it is the inconsistent design the review caught.

## Consequences

**Good:**
- The public list, the request rule and the approve rule share one index read.
- Two approvals on one tool conflict in the database transaction, with no date arithmetic.

**Bad / accepted costs:**
- A tool can't be reserved for later while it is out. For a real lending board that is a missing feature.
- Dates on a request now matter only for the overdue rule and for what the two people agreed.

## Related

- [docs/SPEC.md](../SPEC.md)
