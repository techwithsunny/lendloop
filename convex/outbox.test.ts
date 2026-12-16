import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sign } from "./lib/signing";
import { expectCode, makeAdmin, newTest, signIn } from "./test.helpers";

const URL = "https://n8n.test/webhook/lendloop-request";
const SECRET = "test-key-not-a-secret";
const drill = { name: "Drill", category: "power-tools", condition: "good", description: "" } as const;
const firstPage = { paginationOpts: { numItems: 50, cursor: null } };

type Call = { url: string; body: string; signature: string | null; contentType: string | null };
let calls: Call[];
// What the fake n8n answers: a status code, "down" for a refused connection, or "stranger" for
// a 200 from something that isn't the workflow.
let answer: number | "down" | "stranger";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-10T12:00:00Z"));
  vi.stubEnv("N8N_WEBHOOK_URL", URL);
  vi.stubEnv("N8N_WEBHOOK_SECRET", SECRET);
  calls = [];
  answer = 200;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push({
      url,
      body: String(init.body),
      signature: headers.get("X-LendLoop-Signature"),
      contentType: headers.get("Content-Type"),
    });
    if (answer === "down") throw new TypeError("fetch failed");
    if (answer === "stranger") return new Response("<html>welcome</html>", { status: 200 });
    // Like the workflow: the handled event's id on success, some text otherwise.
    const body = answer === 200 ? JSON.parse(String(init.body)).eventId : "never stored";
    return new Response(body, { status: answer });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type T = ReturnType<typeof newTest>;
const events = (t: T) => t.run((ctx) => ctx.db.query("outbox").collect());
// Runs whatever has been scheduled for now. The fake clock has to move for a timer to fire,
// so it moves by one millisecond.
const runScheduled = async (t: T) => {
  await vi.advanceTimersByTimeAsync(1);
  await t.finishInProgressScheduledFunctions();
};
// Moves the clock forward and lets the minute sweep pick up what has come due.
async function later(t: T, ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await t.mutation(internal.outbox.sweep, {});
  await runScheduled(t);
}

// An event with no delivery scheduled, for tests that drive claim and settle by hand.
async function bareEvent() {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const toolId = await ada.as.mutation(api.tools.create, drill);
  const eventId = await t.run(async (ctx) =>
    ctx.db.insert("outbox", {
      type: "request.created",
      requestId: await ctx.db.insert("requests", {
        toolId,
        ownerId: ada.id,
        borrowerId: ada.id,
        startDate: "2027-01-12",
        endDate: "2027-01-14",
        status: "cancelled",
      }),
      recipientId: ada.id,
      recipientName: "Ada",
      toolName: "Drill",
      startDate: "2027-01-12",
      endDate: "2027-01-14",
      status: "pending",
      attempts: 0,
      nextAttemptAt: Date.now(),
    }),
  );
  return { t, eventId };
}

// Ada owns a drill and Bob has just asked for it: one event, not yet sent.
async function setup() {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const toolId = await ada.as.mutation(api.tools.create, drill);
  const requestId = await bob.as.mutation(api.requests.create, {
    toolId,
    startDate: "2027-01-12",
    endDate: "2027-01-14",
  });
  return { t, ada, bob, toolId, requestId };
}

test("creating a request writes one event for the owner, and it is delivered signed", async () => {
  const { t, ada, requestId } = await setup();
  const [event] = await events(t);
  expect(event).toMatchObject({ type: "request.created", recipientId: ada.id, status: "pending" });
  await runScheduled(t);

  expect(calls).toHaveLength(1);
  const [call] = calls;
  expect(call.url).toBe(URL);
  expect(call.contentType).toBe("application/json");
  // The signature is over the exact bytes that were sent.
  expect(call.signature).toBe(await sign(SECRET, call.body));
  // The payload is exactly this, and nothing else.
  expect(JSON.parse(call.body)).toEqual({
    eventId: event._id,
    type: "request.created",
    requestId,
    occurredAt: event._creationTime,
    sentAt: Date.parse("2027-01-10T12:00:00Z") / 1000,
    recipient: { userId: ada.id, displayName: "Ada" },
    toolName: "Drill",
    startDate: "2027-01-12",
    endDate: "2027-01-14",
  });
  expect((await events(t))[0]).toMatchObject({ status: "delivered", attempts: 1 });
});

test("each status change writes exactly one event, to the person who didn't make it", async () => {
  const { t, ada, bob, toolId, requestId } = await setup();
  const ask = { toolId, startDate: "2027-01-12", endDate: "2027-01-14" };
  await ada.as.mutation(api.requests.approve, { requestId });
  await ada.as.mutation(api.requests.markReturned, { requestId });
  const second = await bob.as.mutation(api.requests.create, ask);
  await ada.as.mutation(api.requests.decline, { requestId: second });
  const third = await bob.as.mutation(api.requests.create, ask);
  await bob.as.mutation(api.requests.cancel, { requestId: third });
  expect((await events(t)).map((event) => [event.type, event.recipientId])).toEqual([
    ["request.created", ada.id],
    ["request.approved", bob.id],
    ["request.returned", bob.id],
    ["request.created", ada.id],
    ["request.declined", bob.id],
    ["request.created", ada.id],
    ["request.cancelled", ada.id],
  ]);
});

test("a refused move writes no event", async () => {
  const { t, bob, requestId } = await setup();
  await expectCode(bob.as.mutation(api.requests.approve, { requestId }), "NOT_FOUND");
  expect(await events(t)).toHaveLength(1);
});

test("removing a tool writes one declined event per pending request", async () => {
  const { t, ada, bob } = await setup();
  const toolId = (await t.run((ctx) => ctx.db.query("tools").first()))!._id;
  await ada.as.mutation(api.tools.remove, { toolId });
  const declined = (await events(t)).filter((event) => event.type === "request.declined");
  expect(declined.map((event) => event.recipientId)).toEqual([bob.id]);
});

test("the event keeps the names as they were, whatever is renamed later", async () => {
  const { t, ada, toolId } = await setup();
  await ada.as.mutation(api.tools.update, { toolId, ...drill, name: "Renamed" });
  await t.run((ctx) => ctx.db.patch("users", ada.id, { displayName: "Someone Else" }));
  await runScheduled(t);
  expect(JSON.parse(calls[0].body)).toMatchObject({
    toolName: "Drill",
    recipient: { displayName: "Ada" },
  });
});

test("a failure is retried with backoff and ends as failed after five attempts", async () => {
  const { t } = await setup();
  answer = 500;
  await runScheduled(t);
  expect((await events(t))[0]).toMatchObject({ status: "pending", attempts: 1, lastError: "HTTP 500" });

  // Not yet due: the sweep leaves it alone.
  await later(t, 29_000);
  expect(calls).toHaveLength(1);
  // Each wait below is the backoff plus a second, so the test doesn't hang on a millisecond.
  await later(t, 2_000); // 31 s after the first failure
  expect(calls).toHaveLength(2);
  await later(t, 121_000);
  await later(t, 601_000);
  expect((await events(t))[0]).toMatchObject({ status: "pending", attempts: 4 });
  await later(t, 1_801_000);
  expect(calls).toHaveLength(5);
  expect((await events(t))[0]).toMatchObject({ status: "failed", attempts: 5, lastError: "HTTP 500" });

  // Failed is final. Nothing is sent again.
  await later(t, 3_600_000);
  expect(calls).toHaveLength(5);
});

test("a retry that works marks the event delivered and clears the error", async () => {
  const { t } = await setup();
  answer = "down";
  await runScheduled(t);
  expect((await events(t))[0]).toMatchObject({ status: "pending", lastError: "network" });
  answer = 200;
  await later(t, 31_000);
  const [event] = await events(t);
  expect(event).toMatchObject({ status: "delivered", attempts: 2 });
  expect(event.lastError).toBeUndefined();
});

test("an event in flight is not sent a second time", async () => {
  const { t, eventId } = await bareEvent();
  const first = await t.mutation(internal.outbox.claim, { eventId });
  expect(first?.attempt).toBe(1);
  // While the lease holds, a second delivery and the sweep both get nothing.
  expect(await t.mutation(internal.outbox.claim, { eventId })).toBeNull();
  await t.mutation(internal.outbox.sweep, {});
  await runScheduled(t);
  expect(calls).toHaveLength(0);
});

test("deliveries that die without reporting back end as failed", async () => {
  const { t, eventId } = await bareEvent();
  for (let attempt = 1; attempt <= 5; attempt++) {
    expect((await t.mutation(internal.outbox.claim, { eventId }))?.attempt).toBe(attempt);
    await vi.advanceTimersByTimeAsync(61_000); // the lease runs out, nothing was settled
  }
  expect(await t.mutation(internal.outbox.claim, { eventId })).toBeNull();
  expect((await events(t))[0]).toMatchObject({ status: "failed", attempts: 5, lastError: "gave up" });
});

test("a late report from an old attempt changes nothing", async () => {
  const { t, eventId } = await bareEvent();
  await t.mutation(internal.outbox.claim, { eventId }); // attempt 1, never reports in time
  await vi.advanceTimersByTimeAsync(61_000);
  await t.mutation(internal.outbox.claim, { eventId }); // attempt 2 is now in flight
  const before = (await events(t))[0];
  await t.mutation(internal.outbox.settle, { eventId, attempt: 1, error: "HTTP 500" });
  await t.mutation(internal.outbox.settle, { eventId, attempt: 1, error: null });
  expect((await events(t))[0]).toEqual(before);
  // The current attempt's report does count, once.
  await t.mutation(internal.outbox.settle, { eventId, attempt: 2, error: null });
  await t.mutation(internal.outbox.settle, { eventId, attempt: 2, error: "HTTP 500" });
  expect((await events(t))[0]).toMatchObject({ status: "delivered" });
});

test("until the URL and the secret are set nothing is sent, no attempt is used, and then it goes", async () => {
  vi.stubEnv("N8N_WEBHOOK_SECRET", "");
  const { t } = await setup();
  await runScheduled(t);
  await later(t, 3_600_000);
  expect(calls).toHaveLength(0);
  expect((await events(t))[0]).toMatchObject({ status: "pending", attempts: 0 });

  vi.stubEnv("N8N_WEBHOOK_SECRET", SECRET);
  await later(t, 60_000);
  expect((await events(t))[0]).toMatchObject({ status: "delivered", attempts: 1 });
});

test("the address must be https, or http on this machine", async () => {
  for (const [url, sent] of [
    ["http://n8n.example/webhook/x", 0],
    ["ftp://127.0.0.1/x", 0],
    ["not a url", 0],
    ["http://127.0.0.1:5678/webhook/x", 1],
    ["http://localhost:5678/webhook/x", 1],
  ] as const) {
    vi.stubEnv("N8N_WEBHOOK_URL", url);
    calls = [];
    const { t } = await setup();
    await runScheduled(t);
    expect(calls, url).toHaveLength(sent);
  }
});

test("a 200 that doesn't name the event is not a delivery", async () => {
  const { t } = await setup();
  answer = "stranger";
  await runScheduled(t);
  expect((await events(t))[0]).toMatchObject({ status: "pending", attempts: 1, lastError: "wrong reply" });
});

test("an answer that never ends is cut off, not read to the end", async () => {
  const { t } = await setup();
  const endless = new ReadableStream({ pull: (controller) => controller.enqueue(new TextEncoder().encode("x".repeat(1024))) });
  vi.stubGlobal("fetch", async () => new Response(endless, { status: 200 }));
  await runScheduled(t);
  expect((await events(t))[0]).toMatchObject({ status: "pending", attempts: 1, lastError: "wrong reply" });
});

test("the stored error is a short reason, never n8n's response", async () => {
  const { t } = await setup();
  answer = 502;
  await runScheduled(t);
  expect((await events(t))[0].lastError).toBe("HTTP 502");
});

test("listFailedDeliveries: an admin sees failed events with five fields; a user is refused", async () => {
  const { t, ada } = await setup();
  const root = await signIn(t, "Root");
  await makeAdmin(t, root.id);
  const eventId: Id<"outbox"> = (await events(t))[0]._id;
  expect((await root.as.query(api.admin.listFailedDeliveries, firstPage)).page).toEqual([]);
  await t.run((ctx) => ctx.db.patch("outbox", eventId, { status: "failed", attempts: 5, lastError: "timeout" }));
  expect((await root.as.query(api.admin.listFailedDeliveries, firstPage)).page).toEqual([
    { id: eventId, type: "request.created", toolName: "Drill", attempts: 5, lastError: "timeout" },
  ]);
  await expectCode(ada.as.query(api.admin.listFailedDeliveries, firstPage), "NOT_FOUND");
});
