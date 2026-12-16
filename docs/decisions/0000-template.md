# [Decision stated as an action, not a topic]

<!-- Title the outcome, not the question. "Narrow on 'dark' rather than indexing"
     beats "Theme resolution approach" — a reader scanning filenames should learn
     what was decided without opening the file. -->

## Status

Accepted. Decided [YYYY-MM-DD], recorded [YYYY-MM-DD]. Implemented in [PR # / commit].

<!-- Decided = when the call was made. Recorded = when this was written up. They
     differ for retroactive ADRs, and saying so is more honest than backdating.
     Other statuses: Proposed, Superseded by NNNN, Deprecated. -->

## Context and Problem Statement

[What forced a decision. Include the evidence: error output, file:line, version
numbers, measurements. An ADR whose context is "we needed to pick a library" is
not worth the file — the reader needs to know what made the obvious answer wrong.]

[If a type system, tool, or documented contract was actively misleading, say so
and cite it. That is usually the most valuable sentence in the document.]

## Decision Drivers

<!-- What you were optimising for. Two to four. If a driver would not change the
     outcome, it is not a driver. -->

- [Driver — the property that mattered]
- [Driver]

## Considered Options

<!-- Only options genuinely on the table. Inventing a strawman to make the choice
     look inevitable wastes the reader's time and yours. -->

1. **[Option].** [One line on what it is.]
2. **[Option].** [One line.]
3. **[Option].** [One line — often "do nothing", which is frequently a real
   candidate and should be judged rather than skipped.]

## Decision Outcome

Chose option [N].

```
[The actual change, if it is small enough to show. A three-line diff explains
more than three paragraphs.]
```

[Why it won, in terms of the drivers.]

### Why the others lost

<!-- REQUIRED. This is half the value of an ADR. Six months on, someone will
     propose a rejected option again; without this they re-run the whole
     analysis, or worse, ship it. Give the reason, not the verdict. -->

Option [N] was rejected because [specific reason — a measured result, a concrete
failure mode, or a cost that was judged too high]. [If it was tried and failed,
say so and include the evidence; a measured failure is the strongest possible
record.]

Option [N] was rejected because [reason].

## Consequences

<!-- REQUIRED: include the bad ones. An ADR listing only benefits reads as
     advocacy and gets discounted. The negative consequences are what a future
     reader is actually looking for when things go wrong. -->

**Good:**
- [What this buys, stated concretely.]

**Bad / accepted costs:**
- [What this costs, what it makes harder, what it rules out.]
- [Any way this can still fail. If the guarantee is partial or local rather than
  global, say exactly where it does not hold and link the tracking issue.]
- [What would make this decision wrong later, and the signal to watch for.]

## Related

- [ADR NNNN — the decision this builds on or supersedes]
- [Issue / PR #]
