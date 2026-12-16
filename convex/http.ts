import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import { readCapped } from "./lib/body";
import { isRealDay, today } from "./lib/dates";
import { isFresh, verify } from "./lib/signing";

// The two endpoints n8n calls. Nobody is signed in here: the signature is the only thing that
// says who is calling, so it is checked before anything is read from the database.

const MAX_BODY_BYTES = 16 * 1024;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refuse = (status: number, error: string) => reply(status, { error });

// Returns the request's JSON object once it has passed every check, or the refusal to send.
async function readSigned(
  request: Request,
): Promise<(Record<string, unknown> & { sentAt: number }) | Response> {
  const type = (request.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return refuse(415, "send application/json");
  // The header is checked first so an honest oversized request is refused unread. The read is
  // capped as well, because the header can be missing or wrong.
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) return refuse(413, "too large");
  let body: string | null;
  try {
    body = await readCapped(request.body, MAX_BODY_BYTES);
  } catch {
    // Not UTF-8 text.
    return refuse(400, "bad body");
  }
  if (body === null) return refuse(413, "too large");
  

  // The secret for this direction only. Unset means nothing verifies, never that anything does.
  const signature = request.headers.get("X-LendLoop-Signature") ?? "";
  if (!(await verify(env.CONVEX_INBOUND_SECRET ?? "", body, signature))) {
    return refuse(401, "invalid signature");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return refuse(400, "bad body");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return refuse(400, "bad body");
  const fields = parsed as Record<string, unknown>;
  // Signed but old: a replay. Same answer as a bad signature.
  if (!isFresh(fields.sentAt)) return refuse(401, "invalid signature");
  return fields as typeof fields & { sentAt: number };
}

const isRunId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value);

const http = httpRouter();

http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await readSigned(request);
    if (body instanceof Response) return body;
    const { runId, cursor } = body;
    if (!isRunId(runId)) return refuse(400, "bad body");
    if (cursor !== null && (typeof cursor !== "string" || cursor.length > 2000)) return refuse(400, "bad body");
    // The day the request was signed on. The mutation claims nothing unless that is still today.
    const signedOn = today(body.sentAt * 1000);
    const page = await ctx.runMutation(internal.reminders.claimOverdue, { runId, cursor, signedOn });
    return page === null ? refuse(401, "invalid signature") : reply(200, page);
  }),
});

http.route({
  path: "/n8n/reminders",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await readSigned(request);
    if (body instanceof Response) return body;
    const { runId, loanId, day, status } = body;
    if (!isRunId(runId)) return refuse(400, "bad body");
    if (typeof loanId !== "string" || loanId.length > 64) return refuse(400, "bad body");
    if (typeof day !== "string" || !isRealDay(day)) return refuse(400, "bad body");
    if (status !== "sent" && status !== "failed") return refuse(400, "bad body");
    const recorded = await ctx.runMutation(internal.reminders.record, { runId, loanId, day, status });
    // Never handed out, so there is nothing to record.
    if (recorded === null) return refuse(400, "unknown reminder");
    return reply(200, { recorded });
  }),
});

export default http;
