import { expect, test } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { today } from "./lib/dates";
import { expectCode, newTest, signIn } from "./test.helpers";

const page = { paginationOpts: { numItems: 50, cursor: null } };
const drill = { name: "Drill", category: "power-tools", condition: "good", description: "" } as const;
const MOVES = ["approve", "decline", "cancel", "markReturned"] as const;
const STATUSES = ["pending", "approved", "declined", "cancelled", "returned"] as const;
type Status = (typeof STATUSES)[number];

// A day `offset` days from today (UTC).
const day = (offset: number) => today(Date.now() + offset * 86_400_000);

// Ada owns a drill, Bob wants it, Eve is a third person.
async function setup() {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const eve = await signIn(t, "Eve");
  const toolId = await ada.as.mutation(api.tools.create, drill);
  const insert = (status: Status, startDate = day(1), endDate = day(3), borrowerId = bob.id) =>
    t.run((ctx) =>
      ctx.db.insert("requests", {
        toolId,
        ownerId: ada.id,
        borrowerId,
        startDate,
        endDate,
        status,
      }),
    );
  const statusOf = async (requestId: Id<"requests">) =>
    (await t.run((ctx) => ctx.db.get("requests", requestId)))?.status;
  return { t, ada, bob, eve, toolId, insert, statusOf };
}

test("create: makes a pending request with owner and borrower set by the server", async () => {
  const { t, ada, bob, toolId } = await setup();
  const requestId = await bob.as.mutation(api.requests.create, {
    toolId,
    startDate: day(0),
    endDate: day(2),
  });
  expect(await t.run((ctx) => ctx.db.get("requests", requestId))).toMatchObject({
    toolId,
    ownerId: ada.id,
    borrowerId: bob.id,
    status: "pending",
  });
});

test("create: refuses status, borrower or owner as arguments", async () => {
  const { t, ada, bob, toolId } = await setup();
  const base = { toolId, startDate: day(1), endDate: day(2) };
  for (const extra of [{ status: "approved" }, { borrowerId: ada.id }, { ownerId: bob.id }]) {
    // The cast is the point: a browser can send anything, whatever the types say.
    const call = bob.as.mutation(api.requests.create, { ...base, ...extra } as typeof base);
    await expect(call).rejects.toThrow(/Validator error/);
  }
  expect(await t.run((ctx) => ctx.db.query("requests").collect())).toHaveLength(0);
});

test("create: date rules", async () => {
  const { bob, toolId } = await setup();
  const ask = (startDate: string, endDate: string) =>
    bob.as.mutation(api.requests.create, { toolId, startDate, endDate });
  await expectCode(ask("2999-02-30", "2999-03-01"), "INVALID"); // not a real day
  await expectCode(ask(day(1), "soon"), "INVALID");
  await expectCode(ask(day(3), day(2)), "INVALID"); // ends before it starts
  await expectCode(ask(day(-1), day(2)), "INVALID"); // starts yesterday
  await expectCode(ask(day(1), day(31)), "INVALID"); // 31 days
  // The ones that pass. Each is withdrawn again, since one person gets one open request per tool.
  const accepted = [
    [day(1), day(30)], // 30 days
    [day(0), day(0)], // today, one day
    ["2996-02-29", "2996-02-29"], // a real leap day
  ];
  for (const [startDate, endDate] of accepted) {
    const requestId = await ask(startDate, endDate);
    await bob.as.mutation(api.requests.cancel, { requestId });
  }
});

test("create: not on your own tool, not on a removed or missing tool, not while it is on loan", async () => {
  const { t, ada, bob, eve, toolId, insert } = await setup();
  const dates = { startDate: day(1), endDate: day(2) };
  await expectCode(ada.as.mutation(api.requests.create, { toolId, ...dates }), "INVALID");

  await insert("approved");
  await expectCode(eve.as.mutation(api.requests.create, { toolId, ...dates }), "CONFLICT");

  const other = await ada.as.mutation(api.tools.create, drill);
  await ada.as.mutation(api.tools.remove, { toolId: other });
  await expectCode(bob.as.mutation(api.requests.create, { toolId: other, ...dates }), "NOT_FOUND");
  await t.run((ctx) => ctx.db.delete("tools", other));
  await expectCode(bob.as.mutation(api.requests.create, { toolId: other, ...dates }), "NOT_FOUND");
});

test("create: one open request per person per tool", async () => {
  const { ada, bob, eve, toolId } = await setup();
  const ask = { toolId, startDate: day(1), endDate: day(2) };
  const first = await bob.as.mutation(api.requests.create, ask);
  await expectCode(bob.as.mutation(api.requests.create, { ...ask, endDate: day(5) }), "CONFLICT");
  await eve.as.mutation(api.requests.create, ask); // someone else still can
  await ada.as.mutation(api.requests.decline, { requestId: first });
  await bob.as.mutation(api.requests.create, ask); // and Bob can ask again once the first is closed
});

test("the legal moves, each by the right person", async () => {
  const { ada, bob, insert, statusOf } = await setup();
  const legal = [
    ["pending", ada, "approve", "approved"],
    ["pending", ada, "decline", "declined"],
    ["pending", bob, "cancel", "cancelled"],
    ["approved", ada, "markReturned", "returned"],
  ] as const;
  for (const [from, who, move, to] of legal) {
    const requestId = await insert(from);
    await who.as.mutation(api.requests[move], { requestId });
    expect(await statusOf(requestId), `${from} -> ${move}`).toBe(to);
    // Clear the loan so the next approval isn't blocked by this one.
    if (to === "approved") await ada.as.mutation(api.requests.markReturned, { requestId });
  }
});

test("every other move from every status is refused, and nothing changes", async () => {
  const { t, ada, bob, insert, statusOf } = await setup();
  const legal = new Set(["pending:approve", "pending:decline", "pending:cancel", "approved:markReturned"]);
  for (const from of STATUSES) {
    for (const move of MOVES) {
      if (legal.has(`${from}:${move}`)) continue;
      const requestId = await insert(from);
      // By the one person who could make this move if the status allowed it.
      const who = move === "cancel" ? bob : ada;
      await expectCode(who.as.mutation(api.requests[move], { requestId }), "CONFLICT");
      expect(await statusOf(requestId), `${from} -> ${move}`).toBe(from);
      // Take the row out so an approved one can't be the reason a later round is refused.
      await t.run((ctx) => ctx.db.delete("requests", requestId));
    }
  }
});

test("the wrong person is refused for every move: the other party and a stranger", async () => {
  const { ada, bob, eve, insert, statusOf } = await setup();
  const rightFrom = { approve: "pending", decline: "pending", cancel: "pending", markReturned: "approved" } as const;
  for (const move of MOVES) {
    const from = rightFrom[move];
    const requestId = await insert(from);
    const otherParty = move === "cancel" ? ada : bob;
    await expectCode(otherParty.as.mutation(api.requests[move], { requestId }), "NOT_FOUND");
    await expectCode(eve.as.mutation(api.requests[move], { requestId }), "NOT_FOUND");
    expect(await statusOf(requestId), move).toBe(from);
  }
  // The answer is NOT_FOUND even when the status is wrong too, so it says nothing about the state.
  const closed = await insert("declined");
  await expectCode(bob.as.mutation(api.requests.approve, { requestId: closed }), "NOT_FOUND");
  await expectCode(ada.as.mutation(api.requests.cancel, { requestId: closed }), "NOT_FOUND");
});

test("a pending request left on a removed tool can't be approved", async () => {
  const { t, ada, toolId, insert } = await setup();
  const requestId = await insert("pending");
  await t.run((ctx) => ctx.db.patch("tools", toolId, { removedAt: Date.now() }));
  await expectCode(ada.as.mutation(api.requests.approve, { requestId }), "CONFLICT");
});

test("two requests on one tool cannot both be approved", async () => {
  const { ada, insert, statusOf } = await setup();
  const first = await insert("pending");
  const second = await insert("pending");
  await ada.as.mutation(api.requests.approve, { requestId: first });
  await expectCode(ada.as.mutation(api.requests.approve, { requestId: second }), "CONFLICT");
  expect(await statusOf(second)).toBe("pending");
  // Once the tool is back, the second can go ahead.
  await ada.as.mutation(api.requests.markReturned, { requestId: first });
  await ada.as.mutation(api.requests.approve, { requestId: second });
});

test("an expired request can't be approved, but can be declined or cancelled", async () => {
  const { ada, bob, insert, statusOf } = await setup();
  const expired = await insert("pending", day(-5), day(-1));
  await expectCode(ada.as.mutation(api.requests.approve, { requestId: expired }), "INVALID");
  expect(await statusOf(expired)).toBe("pending");
  await ada.as.mutation(api.requests.decline, { requestId: expired });
  const another = await insert("pending", day(-5), day(-1));
  await bob.as.mutation(api.requests.cancel, { requestId: another });
  // A request that ends today has not expired.
  const endsToday = await insert("pending", day(-2), day(0));
  await ada.as.mutation(api.requests.approve, { requestId: endsToday });
});

test("removing a tool declines its pending requests and leaves an approved loan returnable", async () => {
  const { ada, toolId, insert, statusOf } = await setup();
  const loan = await insert("approved");
  const waiting = [await insert("pending"), await insert("pending")];
  const old = await insert("cancelled");
  await ada.as.mutation(api.tools.remove, { toolId });
  for (const requestId of waiting) expect(await statusOf(requestId)).toBe("declined");
  expect(await statusOf(old)).toBe("cancelled");
  expect(await statusOf(loan)).toBe("approved");
  await ada.as.mutation(api.requests.markReturned, { requestId: loan });
});

test("lists: the borrower sees their requests, the owner sees incoming, a stranger sees neither", async () => {
  const { ada, bob, eve, insert } = await setup();
  await insert("pending");
  await insert("approved", day(-9), day(-2));
  const keys = ["endDate", "id", "lastReminder", "otherName", "startDate", "status", "toolName"];
  const mine = (await bob.as.query(api.requests.listMine, page)).page;
  const incoming = (await ada.as.query(api.requests.listIncoming, page)).page;
  for (const row of [...mine, ...incoming]) expect(Object.keys(row).sort()).toEqual(keys);
  // Newest first, and the other person by display name.
  expect(mine.map((row) => [row.status, row.otherName])).toEqual([["approved", "Ada"], ["pending", "Ada"]]);
  expect(incoming.map((row) => row.otherName)).toEqual(["Bob", "Bob"]);

  expect((await ada.as.query(api.requests.listMine, page)).page).toEqual([]);
  expect((await bob.as.query(api.requests.listIncoming, page)).page).toEqual([]);
  expect((await eve.as.query(api.requests.listMine, page)).page).toEqual([]);
  expect((await eve.as.query(api.requests.listIncoming, page)).page).toEqual([]);
});

test("create: 20 pending requests per borrower; closed ones don't count", async () => {
  const { t, ada, bob } = await setup();
  const firstId = await t.run(async (ctx) => {
    const ids = [];
    for (const status of [...Array(19).fill("pending"), "declined", "cancelled", "returned"]) {
      const toolId = await ctx.db.insert("tools", { ownerId: ada.id, ...drill });
      ids.push(
        await ctx.db.insert("requests", {
          toolId,
          ownerId: ada.id,
          borrowerId: bob.id,
          startDate: day(1),
          endDate: day(2),
          status,
        }),
      );
    }
    return ids[0];
  });
  const ask = async () => ({
    toolId: await ada.as.mutation(api.tools.create, drill),
    startDate: day(1),
    endDate: day(2),
  });
  await bob.as.mutation(api.requests.create, await ask()); // the 20th
  await expectCode(bob.as.mutation(api.requests.create, await ask()), "LIMIT");
  await bob.as.mutation(api.requests.cancel, { requestId: firstId });
  await bob.as.mutation(api.requests.create, await ask());
});

test("create: 20 pending requests per tool; closed ones don't count", async () => {
  const { t, eve, toolId, insert } = await setup();
  const others = await t.run(async (ctx) => {
    const ids = [];
    for (let i = 0; i < 20; i++) {
      ids.push(
        await ctx.db.insert("users", {
          tokenIdentifier: `https://test|crowd-${i}`,
          displayName: `Crowd ${i}`,
          role: "user",
          trustedLender: false,
        }),
      );
    }
    return ids;
  });
  for (const id of others.slice(0, 19)) await insert("pending", day(1), day(3), id);
  await insert("declined", day(1), day(3), others[19]);
  const ask = { toolId, startDate: day(1), endDate: day(2) };
  await insert("pending", day(1), day(3), others[19]); // the 20th
  await expectCode(eve.as.mutation(api.requests.create, ask), "LIMIT");
});

test("create: the 11th request in a minute is LIMIT", async () => {
  const { t, ada, eve } = await setup();
  const toolIds = await t.run(async (ctx) => {
    const made = [];
    for (let i = 0; i < 11; i++) made.push(await ctx.db.insert("tools", { ownerId: ada.id, ...drill }));
    return made;
  });
  const dates = { startDate: day(1), endDate: day(2) };
  for (const toolId of toolIds.slice(0, 10)) await eve.as.mutation(api.requests.create, { toolId, ...dates });
  await expectCode(eve.as.mutation(api.requests.create, { toolId: toolIds[10], ...dates }), "LIMIT");
});
