import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { sign } from "./lib/signing";
import { makeAdmin, newTest, signIn } from "./test.helpers";

const SECRET = "test-key-not-a-secret";
const OTHER_SECRET = "the-other-direction-test-key";
const drill = { name: "Drill", category: "power-tools", condition: "good", description: "" } as const;
const firstPage = { paginationOpts: { numItems: 50, cursor: null } };
const RUN_1 = "run-00000001";
const RUN_2 = "run-00000002";
const LOANS = "/n8n/overdue-loans";
const REMINDERS = "/n8n/reminders";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-10T12:00:00Z"));
  vi.stubEnv("CONVEX_INBOUND_SECRET", SECRET);
  vi.stubEnv("N8N_WEBHOOK_SECRET", OTHER_SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type T = ReturnType<typeof newTest>;
const now = () => Math.floor(Date.now() / 1000);
const reminders = (t: T) => t.run((ctx) => ctx.db.query("reminders").collect());

// A request the way n8n sends it: the body as text, signed with the inbound secret.
async function post(t: T, path: string, fields: object, change: { secret?: string; headers?: Record<string, string>; body?: string } = {}) {
  const body = change.body ?? JSON.stringify({ sentAt: now(), ...fields });
  return t.fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-LendLoop-Signature": await sign(change.secret ?? SECRET, body),
      ...change.headers,
    },
    body,
  });
}

// Ada lends her drill to Bob for 12 to 14 January. Then it is 20 January and the drill isn't back.
async function overdue() {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const toolId = await ada.as.mutation(api.tools.create, drill);
  const loanId = await bob.as.mutation(api.requests.create, {
    toolId,
    startDate: "2027-01-12",
    endDate: "2027-01-14",
  });
  await ada.as.mutation(api.requests.approve, { requestId: loanId });
  vi.setSystemTime(new Date("2027-01-20T09:00:00Z"));
  return { t, ada, bob, toolId, loanId };
}

test("both endpoints refuse a call that isn't signed, fresh, JSON and small", async () => {
  const { t, loanId } = await overdue();
  const bodies: Record<string, object> = {
    [LOANS]: { runId: RUN_1, cursor: null },
    [REMINDERS]: { runId: RUN_1, loanId, day: "2027-01-20", status: "sent" },
  };
  for (const [path, fields] of Object.entries(bodies)) {
    const body = JSON.stringify({ sentAt: now(), ...fields });
    const json = { "Content-Type": "application/json" };
    // No signature, a wrong one, and one made with the secret for the other direction.
    expect((await t.fetch(path, { method: "POST", headers: json, body })).status, path).toBe(401);
    expect((await post(t, path, fields, { headers: { "X-LendLoop-Signature": "0".repeat(64) } })).status).toBe(401);
    expect((await post(t, path, fields, { secret: OTHER_SECRET })).status).toBe(401);
    // Signed for a different body.
    expect((await post(t, path, fields, { headers: { "X-LendLoop-Signature": await sign(SECRET, body + " ") } })).status).toBe(401);
    // Correctly signed, but sent 301 seconds ago, or with no time at all.
    expect((await post(t, path, { ...fields, sentAt: now() - 301 })).status).toBe(401);
    expect((await post(t, path, {}, { body: JSON.stringify(fields) })).status).toBe(401);
    // Correctly signed, wrong shape.
    expect((await post(t, path, fields, { headers: { "Content-Type": "text/plain" } })).status).toBe(415);
    expect((await post(t, path, { ...fields, pad: "x".repeat(17_000) })).status).toBe(413);
    expect((await post(t, path, {}, { body: "[1]" })).status).toBe(400);
    expect((await post(t, path, {}, { body: "not json" })).status).toBe(400);
    expect((await t.fetch(path, { method: "GET" })).status).toBe(404);
  }
  expect(await reminders(t)).toEqual([]);

  // The same two calls, signed and fresh, are accepted. So it was the checks that refused.
  expect((await post(t, LOANS, bodies[LOANS])).status).toBe(200);
  expect((await post(t, REMINDERS, bodies[REMINDERS])).status).toBe(200);
});

test("with no inbound secret set, a call signed with an empty secret is refused", async () => {
  const { t } = await overdue();
  vi.stubEnv("CONVEX_INBOUND_SECRET", "");
  const body = JSON.stringify({ sentAt: now(), runId: RUN_1, cursor: null });
  expect(body).toBe('{"sentAt":1800435600,"runId":"run-00000001","cursor":null}');
  // The real HMAC of that body with an empty key, from `openssl dgst -sha256 -hmac ""`. WebCrypto
  // refuses to load an empty key, so the signer here can't produce it.
  const response = await t.fetch(LOANS, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-LendLoop-Signature": "8819c1f92119b3256cb643995bb479d6f372e9463c8db61751ef1a416ff09f2b" },
    body,
  });
  expect(response.status).toBe(401);
  expect(await reminders(t)).toEqual([]);
});

test("the overdue list gives exactly five fields per loan, and only loans that are out and late", async () => {
  const { t, ada, bob, toolId, loanId } = await overdue();
  // Due today, returned, and still pending: none of these is overdue.
  const insert = (status: "approved" | "returned" | "pending", endDate: string) =>
    t.run((ctx) =>
      ctx.db.insert("requests", { toolId, ownerId: ada.id, borrowerId: bob.id, startDate: "2027-01-12", endDate, status }),
    );
  await insert("approved", "2027-01-20");
  await insert("returned", "2027-01-14");
  await insert("pending", "2027-01-14");

  const response = await post(t, LOANS, { runId: RUN_1, cursor: null });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toEqual({
    day: "2027-01-20",
    cursor: expect.any(String),
    hasMore: false,
    loans: [{ loanId, borrowerId: bob.id, borrowerName: "Bob", toolName: "Drill", endDate: "2027-01-14" }],
  });
  expect(await reminders(t)).toMatchObject([{ requestId: loanId, day: "2027-01-20", status: "claimed", runId: RUN_1 }]);
});

test("a second run on the same day gets nothing, and a repeat of the first call gets the same loans", async () => {
  const { t, loanId } = await overdue();
  const first = await (await post(t, LOANS, { runId: RUN_1, cursor: null })).json();
  expect(first.loans).toHaveLength(1);

  const second = await (await post(t, LOANS, { runId: RUN_2, cursor: null })).json();
  expect(second.loans).toEqual([]);

  // n8n didn't get the first answer and asks again: same run, same loans, nothing new claimed.
  const again = await (await post(t, LOANS, { runId: RUN_1, cursor: null })).json();
  expect(again.loans).toEqual(first.loans);
  expect(await reminders(t)).toHaveLength(1);

  // Once the reminder is recorded, even the run that claimed it doesn't get the loan again.
  await post(t, REMINDERS, { runId: RUN_1, loanId, day: "2027-01-20", status: "sent" });
  expect((await (await post(t, LOANS, { runId: RUN_1, cursor: null })).json()).loans).toEqual([]);
});

test("the day comes from the server, and the next day the loan is handed out again", async () => {
  const { t, loanId } = await overdue();
  // A day in the body is ignored.
  const first = await (await post(t, LOANS, { runId: RUN_1, cursor: null, day: "2027-02-01" })).json();
  expect(first.day).toBe("2027-01-20");
  vi.setSystemTime(new Date("2027-01-21T09:00:00Z"));
  const next = await (await post(t, LOANS, { runId: RUN_2, cursor: null })).json();
  expect(next.loans).toHaveLength(1);
  expect((await reminders(t)).map((row) => [row.requestId, row.day])).toEqual([
    [loanId, "2027-01-20"],
    [loanId, "2027-01-21"],
  ]);
});

test("101 overdue loans come in two pages and each is claimed once", async () => {
  const { t, ada, bob, toolId } = await overdue();
  await t.run(async (ctx) => {
    for (let i = 0; i < 100; i++) {
      await ctx.db.insert("requests", {
        toolId,
        ownerId: ada.id,
        borrowerId: bob.id,
        startDate: "2027-01-01",
        endDate: "2027-01-05",
        status: "approved",
      });
    }
  });
  const page1 = await (await post(t, LOANS, { runId: RUN_1, cursor: null })).json();
  expect(page1.loans).toHaveLength(100);
  expect(page1.hasMore).toBe(true);
  const page2 = await (await post(t, LOANS, { runId: RUN_1, cursor: page1.cursor })).json();
  expect(page2.loans).toHaveLength(1);
  expect(page2.hasMore).toBe(false);

  const ids = [...page1.loans, ...page2.loans].map((loan: { loanId: string }) => loan.loanId);
  expect(new Set(ids).size).toBe(101);
  expect(await reminders(t)).toHaveLength(101);
});

test("posting the same write-back twice leaves one reminder record", async () => {
  const { t, loanId } = await overdue();
  await post(t, LOANS, { runId: RUN_1, cursor: null });
  const sent = { runId: RUN_1, loanId, day: "2027-01-20", status: "sent" };

  const first = await post(t, REMINDERS, sent);
  expect([first.status, await first.json()]).toEqual([200, { recorded: true }]);
  const second = await post(t, REMINDERS, sent);
  expect([second.status, await second.json()]).toEqual([200, { recorded: false }]);
  // A later "failed" for the same reminder doesn't overwrite what was recorded.
  const third = await post(t, REMINDERS, { ...sent, status: "failed" });
  expect(await third.json()).toEqual({ recorded: false });

  expect(await reminders(t)).toMatchObject([{ requestId: loanId, day: "2027-01-20", status: "sent" }]);
});

test("a write-back is refused for a reminder that was never handed out", async () => {
  const { t, loanId, toolId } = await overdue();
  const tries: object[] = [
    { runId: RUN_1, loanId, day: "2027-01-20", status: "sent" }, // real loan, nothing claimed yet
    { runId: RUN_1, loanId: toolId, day: "2027-01-20", status: "sent" }, // an id from another table
    { runId: RUN_1, loanId: "not-an-id", day: "2027-01-20", status: "sent" },
    { runId: RUN_1, loanId, day: "2027-02-30", status: "sent" },
    { runId: RUN_1, loanId, day: "2027-01-20", status: "claimed" },
    { runId: RUN_1, loanId, day: "2027-01-20" },
    { loanId, day: "2027-01-20", status: "sent" },
  ];
  for (const fields of tries) expect((await post(t, REMINDERS, fields)).status, JSON.stringify(fields)).toBe(400);
  expect(await reminders(t)).toEqual([]);

  await post(t, LOANS, { runId: RUN_1, cursor: null });
  // Claimed for the 20th by run 1. The 19th was never handed out, and run 2 wasn't given it.
  expect((await post(t, REMINDERS, { runId: RUN_1, loanId, day: "2027-01-19", status: "sent" })).status).toBe(400);
  expect((await post(t, REMINDERS, { runId: RUN_2, loanId, day: "2027-01-20", status: "sent" })).status).toBe(400);
  expect(await reminders(t)).toMatchObject([{ status: "claimed" }]);
});

test("a fetch signed before midnight and replayed after it claims nothing for the new day", async () => {
  const { t } = await overdue();
  vi.setSystemTime(new Date("2027-01-20T23:59:50Z"));
  const body = JSON.stringify({ sentAt: now(), runId: RUN_1, cursor: null });
  // Twenty seconds later: still fresh, but it is the 21st now.
  vi.setSystemTime(new Date("2027-01-21T00:00:10Z"));
  expect((await post(t, LOANS, {}, { body })).status).toBe(401);
  expect(await reminders(t)).toEqual([]);
  // The day's own run is given the loan.
  expect((await (await post(t, LOANS, { runId: RUN_2, cursor: null })).json()).loans).toHaveLength(1);
});

test("the signature is over the bytes received: a byte-order mark or bad UTF-8 in front is refused", async () => {
  const { t } = await overdue();
  const text = JSON.stringify({ sentAt: now(), runId: RUN_1, cursor: null });
  const signature = await sign(SECRET, text);
  const send = (prefix: number[]) =>
    t.fetch(LOANS, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-LendLoop-Signature": signature },
      body: new Uint8Array([...prefix, ...new TextEncoder().encode(text)]),
    });
  expect((await send([0xef, 0xbb, 0xbf])).status).toBe(401);
  expect((await send([0xff])).status).toBe(400);
  expect(await reminders(t)).toEqual([]);
  expect((await send([])).status).toBe(200);
});

test("a bad runId or cursor is refused before anything is claimed", async () => {
  const { t } = await overdue();
  for (const fields of [{ cursor: null }, { runId: "short", cursor: null }, { runId: 7, cursor: null }, { runId: RUN_1 }, { runId: RUN_1, cursor: 5 }]) {
    expect((await post(t, LOANS, fields)).status, JSON.stringify(fields)).toBe(400);
  }
  expect(await reminders(t)).toEqual([]);
});

test("a write-back still counts when the tool came back in between", async () => {
  const { t, ada, loanId } = await overdue();
  await post(t, LOANS, { runId: RUN_1, cursor: null });
  await ada.as.mutation(api.requests.markReturned, { requestId: loanId });
  expect(await (await post(t, REMINDERS, { runId: RUN_1, loanId, day: "2027-01-20", status: "sent" })).json()).toEqual({ recorded: true });
});

test("the lists show a loan's last reminder to the owner, the borrower and an admin", async () => {
  const { t, ada, bob, loanId } = await overdue();
  const seen = async () => {
    const admin = await signIn(t, "Root", "root");
    await makeAdmin(t, admin.id);
    return [
      (await bob.as.query(api.requests.listMine, firstPage)).page[0].lastReminder,
      (await ada.as.query(api.requests.listIncoming, firstPage)).page[0].lastReminder,
      (await admin.as.query(api.admin.listLoans, { ...firstPage, status: "approved" })).page[0].lastReminder,
    ];
  };
  expect(await seen()).toEqual([null, null, null]);

  await post(t, LOANS, { runId: RUN_1, cursor: null });
  const claimed = { day: "2027-01-20", status: "claimed" };
  expect(await seen()).toEqual([claimed, claimed, claimed]);

  await post(t, REMINDERS, { runId: RUN_1, loanId, day: "2027-01-20", status: "sent" });
  const sent = { day: "2027-01-20", status: "sent" };
  expect(await seen()).toEqual([sent, sent, sent]);

  // The newest one wins, and it has exactly two fields: no run id.
  vi.setSystemTime(new Date("2027-01-21T09:00:00Z"));
  await post(t, LOANS, { runId: RUN_2, cursor: null });
  await post(t, REMINDERS, { runId: RUN_2, loanId, day: "2027-01-21", status: "failed" });
  const failed = { day: "2027-01-21", status: "failed" };
  expect(await seen()).toEqual([failed, failed, failed]);
});
