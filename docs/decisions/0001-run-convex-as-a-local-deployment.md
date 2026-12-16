# Run Convex as a local deployment so it can reach n8n on localhost

## Status

Accepted. Decided 2026-12-16, recorded 2026-12-16. Not implemented yet; see PHASES.md.

## Context and Problem Statement

The brief wants n8n self-hosted in Docker and Convex calling its webhook. A reviewer should be able to run everything on one laptop. A cloud Convex deployment refuses requests to non-public addresses (convex-backend source, `fetch.rs`: "SSRF mitigated -- our proxy blocked this request because it was directed at a non-public IP range"), so it cannot call `localhost:5678`.

## Decision Drivers

- Fewest setup steps for a reviewer
- No secrets or accounts beyond what the brief forces

## Considered Options

1. **Local Convex deployment.** `npx convex dev` runs the backend as a local process, no account.
2. **Cloud Convex plus a tunnel** to the local n8n.
3. **Cloud Convex plus n8n Cloud.**

## Decision Outcome

Chose option 1. Run on 16 Dec 2026 with convex 1.51.2: an anonymous local deployment started with no login, and an action fetched `http://127.0.0.1:5999` and `http://localhost:5999` with status 200.

### Why the others lost

Option 2 was rejected because a tunnel is one more tool to install and exposes the reviewer's n8n to the internet for the length of the test.

Option 3 was rejected because it needs two more accounts and puts real secrets in two hosted services for a take-home.

## Consequences

**Good:**
- One `docker compose up`, one `npx convex dev`, one `pnpm dev`. No Convex account.
- Nothing is reachable from outside the machine.

**Bad / accepted costs:**
- Local deployments are a beta feature of Convex (docs). The ports (3210, 3211) move if they are busy.
- There is no public URL, so there is no hosted demo without changing this.
- n8n reaches Convex through `host.docker.internal`, which needs an `extra_hosts` line on Linux. This leg has not been run yet.
- The reviewer still needs a free Clerk application.

## Related

- [docs/SPEC.md](../SPEC.md)
