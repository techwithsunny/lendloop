# Sign the raw request body, with the timestamp inside it

## Status

Accepted. Decided 2026-12-16, recorded 2026-12-16. Not implemented yet; see PHASES.md.

## Context and Problem Statement

Both directions between Convex and n8n are signed with HMAC-SHA256 and must reject stale requests. The first plan signed `timestamp + "." + body` and sent the timestamp in a header. n8n's Crypto node (v2, n8n 3.6.4) can HMAC a binary property as it stands and takes its secret from a credential, but assembling `timestamp.body` from a header and raw bytes would need a Code node, and a Code node cannot read a credential.

## Decision Drivers

- The secret must never be in exported workflow JSON
- The bytes that are signed must be the bytes that are sent

## Considered Options

1. **Sign the raw body; put `sentAt` in the JSON body.**
2. **Sign `timestamp.body`, timestamp in a header.**

## Decision Outcome

Chose option 1. The Crypto node signs or checks the body with no string handling, the secret stays in a credential, and the timestamp is still covered by the signature.

### Why the others lost

Option 2 was rejected because the only ways to build the signed string in n8n put the secret in an environment variable read through `$env` (blocked by default since n8n 2.0) or in a node field (exported).

## Consequences

**Good:**
- No secret in any export, and no n8n setting loosened to get there.
- One rule for both directions.

**Bad / accepted costs:**
- Every signed request must be JSON with a `sentAt` field, including one that would otherwise have an empty body.
- The receiver must check the signature before parsing, then read the timestamp from what it parsed. Getting that order wrong is the mistake to look for.
- Unlike the header scheme, the timestamp can't be read without parsing the body.

## Related

- [docs/SPEC.md](../SPEC.md)
