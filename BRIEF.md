# The brief

The take-home assignment for the Full-Stack Developer contract at Fluence International, Inc.
Copied from the Remotive posting on 16 Dec 2026 (posted 29 Nov 2026):
https://remotive.com/remote-jobs/software-development/full-stack-developer-2091165

This file is the source of truth for scope. If a plan, a note or a memory disagrees with it, this wins.
Every line below is a requirement unless it says bonus.

## What to build

"LendLoop": a neighborhood tool-lending board with automated workflows. Neighbors list tools they are
willing to lend, request to borrow from each other, and receive automated notifications and reminders
handled by n8n.

## Stack (fixed)

- Next.js (App Router)
- Clerk for authentication
- Convex for data and backend logic
- n8n (self-hosted via Docker, or n8n Cloud) for workflow automation
- TypeScript

## Public page

- The fictional company name is LendLoop.
- Short tagline, e.g. "Borrow what you need. Lend what you don't."
- A read-only list of **available** tools, **name and category only, no owner details**, pulled from Convex.
- A "Sign in to lend or borrow" button wired to Clerk.

## Authenticated experience

Only signed-in users can:

- List a tool with name, category (power tools, garden, kitchen, camping, etc.), condition, short description.
- Request to borrow a tool for a date range.
- Approve or decline requests on their own tools.
- Mark a loan as returned.

Show:

- All tools with availability status, filterable by category.
- "My listings", "My requests" and "Incoming requests" views.
- Nice, minimal layout.

## Roles and rules

- **admin**: can remove any listing, view all loans, and mark a lender as "Trusted Lender".
- **user**: can create, edit and delete only their own listings, and act only on requests involving their
  own tools or their own borrowing.
- Role-based access control with best practices, **enforced in Convex functions, not only in the UI**.

## Automation with n8n

At least two workflows:

1. **Request notification.** When a borrow request is created or changes status, Convex calls an n8n
   Webhook. The workflow notifies the relevant user (email, Slack, Discord, or a logged mock
   notification is fine) **using only the fields it needs**.
2. **Overdue reminders.** A scheduled workflow runs daily, fetches overdue loans from a Convex HTTP
   endpoint, sends a reminder to each borrower, and writes the reminder status back to Convex.

Secure the integration in both directions:

- Sign webhook payloads (e.g. HMAC with a shared secret) and verify signatures on the receiving side.
- Keep secrets in environment variables and n8n credentials, never in code or exported workflow JSON.
- Make write-backs idempotent so retries do not create duplicate records or reminders.
- Handle failures with retries and an error workflow (or equivalent) so failed runs are visible and
  never fail silently.
- (Bonus) Show recent automation activity on each loan in the app, e.g. "Reminder sent 2 days ago".

## Deliverables

- A GitHub repository with the app source code.
- Exported n8n workflow JSON files in the repository.
- A README covering local setup (including n8n, e.g. a docker-compose file), environment variables,
  architecture, and security and data-minimization decisions.
- A short note on what you would change to run this in production.

## How it is graded

- Code structure and clarity
- Security-minded thinking
- UX and practicality
- Integration design, reliability and error handling (n8n)
- Documentation and reasoning

LLMs are allowed for writing the code. Step 2 is a technical and product interview that walks through
this solution, so every choice in the repo has to be one Sunny can explain.
