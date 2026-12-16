import { v } from "convex/values";
import { internal } from "./_generated/api";
import { env, internalAction, internalMutation } from "./_generated/server";
import { sign } from "./lib/signing";

const MAX_ATTEMPTS = 5;
const LEASE_MS = 60_000;
const TIMEOUT_MS = 10_000;
// How long to wait after the 1st, 2nd, 3rd and 4th failed attempt. The 5th failure is final.
const BACKOFF_MS = [30_000, 120_000, 600_000, 1_800_000];
const SWEEP_BATCH = 50;

// Step 1 of a delivery. Takes the event for one attempt, or returns null if there is nothing to do.
export const claim = internalMutation({
  args: { eventId: v.id("outbox") },
  returns: v.union(v.null(), v.object({ attempt: v.number(), body: v.string() })),
  handler: async (ctx, args) => {
    const event = await ctx.db.get("outbox", args.eventId);
    const now = Date.now();
    // Done already, or another attempt holds the lease, or the backoff hasn't run out.
    if (event === null || event.status !== "pending" || event.nextAttemptAt > now) return null;
    // Five attempts started and none reported back: they died mid-flight. Stop here.
    if (event.attempts >= MAX_ATTEMPTS) {
      await ctx.db.patch("outbox", event._id, { status: "failed", lastError: "gave up" });
      return null;
    }
    const attempt = event.attempts + 1;
    await ctx.db.patch("outbox", event._id, { attempts: attempt, nextAttemptAt: now + LEASE_MS });
    // The whole payload. n8n uses eventId to skip one it has handled, and requestId with
    // occurredAt to skip one that arrives after newer news about the same request. The rest is
    // the notification text. Nothing else is sent.
    const body = JSON.stringify({
      eventId: event._id,
      type: event.type,
      requestId: event.requestId,
      occurredAt: event._creationTime,
      sentAt: Math.floor(now / 1000),
      recipient: { userId: event.recipientId, displayName: event.recipientName },
      toolName: event.toolName,
      startDate: event.startDate,
      endDate: event.endDate,
    });
    return { attempt, body };
  },
});

// Step 3. Records how attempt number `attempt` went. A report from an older attempt, or for an
// event that is already finished, changes nothing.
export const settle = internalMutation({
  args: { eventId: v.id("outbox"), attempt: v.number(), error: v.union(v.null(), v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const event = await ctx.db.get("outbox", args.eventId);
    if (event === null || event.status !== "pending" || event.attempts !== args.attempt) return null;
    if (args.error === null) {
      await ctx.db.patch("outbox", event._id, { status: "delivered", lastError: undefined });
    } else if (args.attempt >= MAX_ATTEMPTS) {
      await ctx.db.patch("outbox", event._id, { status: "failed", lastError: args.error });
    } else {
      await ctx.db.patch("outbox", event._id, {
        lastError: args.error,
        nextAttemptAt: Date.now() + BACKOFF_MS[args.attempt - 1],
      });
    }
    return null;
  },
});

// Where events go and what signs them. Null while either setting is missing, or the address
// isn't one to send personal data to: https anywhere, plain http only to this machine, which is
// where a local n8n runs.
function destination(): { url: string; secret: string } | null {
  const secret = env.N8N_WEBHOOK_SECRET;
  let url: URL;
  try {
    url = new URL(env.N8N_WEBHOOK_URL ?? "");
  } catch {
    return null;
  }
  const local = url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
  if (!secret || (url.protocol !== "https:" && !local)) return null;
  return { url: url.href, secret };
}

// The first part of a response body, a little past `length` characters at most. The answer
// should be a short id, and whatever sends something else doesn't get to fill memory with it.
async function startOf(response: Response, length: number): Promise<string> {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (reader && text.length <= length) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  await reader?.cancel();
  return text;
}

// Step 2 sits between them: send the signed body to n8n. Returns null when n8n confirmed this
// event, otherwise a short reason. The reason never contains the response body or any header.
async function post(
  { url, secret }: { url: string; secret: string },
  eventId: string,
  body: string,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-LendLoop-Signature": await sign(secret, body) },
      body,
      signal: controller.signal,
      // A redirect would carry the signed body somewhere this app didn't choose.
      redirect: "error",
    });
    if (response.status !== 200) return `HTTP ${response.status}`;
    // The workflow answers with the id of the event it handled. Some other 200, from a proxy or
    // a wrong address, is not a delivery.
    return (await startOf(response, eventId.length)) === eventId ? null : "wrong reply";
  } catch {
    return controller.signal.aborted ? "timeout" : "network";
  } finally {
    clearTimeout(timer);
  }
}

export const deliver = internalAction({
  args: { eventId: v.id("outbox") },
  returns: v.null(),
  handler: async (ctx, args) => {
    // Not set up yet: leave the event untouched. It costs no attempt and goes out once it is.
    const to = destination();
    if (to === null) return null;
    const claimed = await ctx.runMutation(internal.outbox.claim, args);
    if (claimed === null) return null;
    const error = await post(to, args.eventId, claimed.body);
    await ctx.runMutation(internal.outbox.settle, {
      eventId: args.eventId,
      attempt: claimed.attempt,
      error,
    });
    return null;
  },
});

// Runs every minute (crons.ts). Convex runs a scheduled action at most once and never retries
// it, so this is what makes retries happen: it starts a delivery for every event that is due.
// That covers a planned retry, an attempt that died (its lease ran out) and a backlog.
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (destination() === null) return null;
    const due = await ctx.db
      .query("outbox")
      .withIndex("by_status_next", (q) => q.eq("status", "pending").lte("nextAttemptAt", Date.now()))
      .take(SWEEP_BATCH);
    for (const event of due) {
      await ctx.scheduler.runAfter(0, internal.outbox.deliver, { eventId: event._id });
    }
    return null;
  },
});
