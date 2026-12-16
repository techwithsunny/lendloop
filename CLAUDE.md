# lendloop

A take-home assignment: a neighborhood tool-lending board. Sunny hands it in as a job application for a
security-minded full-stack role, and the next step is an interview that walks through this code. So the
bar is: correct, small, tested, and explainable line by line. This repo will be made public.

## Read first

- `BRIEF.md`: the assignment, copied from the posting. It decides scope. Don't add features it doesn't ask for.
- `PHASES.md`: the roadmap, current phase, and the open questions the spec must answer.
- `SECURITY.md`: the controls. Each one needs a test before it is claimed anywhere.
- `ARCHITECTURE.md`, `DATABASE.md`, `ERROR-HANDLING.md`: blank templates until the spec is written. Fill them then.

## Stack

Next.js (App Router), TypeScript strict, Clerk, Convex, n8n in Docker. pnpm. Fixed by the brief.
Ask before any dependency outside that list, including test tools, UI kits and Convex components.

## Rules that are specific to this project

- Check Convex, Clerk, n8n and Next.js behaviour against their current docs before writing code that
  depends on it. All four change often. Pin versions and write them down.
- Authorization lives in Convex functions. Hiding a button is never the control.
- Every access rule gets two tests: allowed for the right caller, rejected for the wrong one. Then
  break-test it: remove the check, watch the test fail, put it back.
- Every query returns picked fields. Never return a whole document to the client.
- No secret in code, in a workflow export, in a commit message or in a doc. `.env.example` has empty values.
- Other candidates' LendLoop repos are public on GitHub. Don't copy from them and don't open them while
  writing code.
- Nothing about the application itself (salary, email drafts, strategy) goes in this repo. That lives in
  the notes folder.
- The README is read by the people grading. Write it last, from tested facts, in plain words.

## Commands

- `pnpm convex`: start the local Convex backend and push functions (keep it running)
- `pnpm dev`: Next.js dev server
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`

- `pnpm n8n`: start n8n in Docker (`docker compose up -d`). Setup steps: `n8n/README.md`
- `node scripts/check-workflows.mjs`: check the workflow files for secrets (part of `pnpm test`)
