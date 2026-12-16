import { expect, test } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { expectCode, newTest, signIn } from "./test.helpers";

const page = { paginationOpts: { numItems: 50, cursor: null } };
const drill = {
  name: "Cordless drill",
  category: "power-tools",
  condition: "good",
  description: "18V, two batteries",
} as const;

type T = ReturnType<typeof newTest>;
// Puts a tool out on loan by writing the approved request directly.
async function lend(t: T, toolId: Id<"tools">, ownerId: Id<"users">, borrowerId: Id<"users">) {
  await t.run((ctx) =>
    ctx.db.insert("requests", {
      toolId,
      ownerId,
      borrowerId,
      startDate: "2027-01-01",
      endDate: "2027-01-03",
      status: "approved",
    }),
  );
}

test("create: the caller becomes the owner and text is trimmed", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const id = await ada.as.mutation(api.tools.create, { ...drill, name: "  Cordless drill  " });
  const row = await t.run((ctx) => ctx.db.get("tools", id));
  expect(row).toMatchObject({ ownerId: ada.id, name: "Cordless drill" });
  expect(row?.removedAt).toBeUndefined();
});

test("create: refuses an owner, a removal date or an unknown category or condition from the caller", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const extras = [{ ownerId: bob.id }, { removedAt: 1 }, { category: "weapons" }, { condition: "mint" }];
  for (const extra of extras) {
    await expect(
      // @ts-expect-error not arguments of tools.create
      ada.as.mutation(api.tools.create, { ...drill, ...extra }),
    ).rejects.toThrow(/Validator error/);
  }
  expect(await t.run((ctx) => ctx.db.query("tools").collect())).toHaveLength(0);
});

test("create and update: empty or over-long text is INVALID", async () => {
  const t = newTest();
  const { as } = await signIn(t, "Ada");
  const toolId = await as.mutation(api.tools.create, drill);
  const bad = [{ name: "   " }, { name: "n".repeat(81) }, { description: "d".repeat(501) }];
  for (const fields of bad) {
    await expectCode(as.mutation(api.tools.create, { ...drill, ...fields }), "INVALID");
    await expectCode(as.mutation(api.tools.update, { toolId, ...drill, ...fields }), "INVALID");
  }
  await as.mutation(api.tools.create, { ...drill, name: "n".repeat(80), description: "" });
});

test("update and remove: allowed for the owner", async () => {
  const t = newTest();
  const { as } = await signIn(t, "Ada");
  const toolId = await as.mutation(api.tools.create, drill);
  await as.mutation(api.tools.update, { toolId, ...drill, name: "Hammer drill", condition: "worn" });
  expect((await as.query(api.tools.listMine, page)).page).toMatchObject([
    { id: toolId, name: "Hammer drill", condition: "worn", available: true },
  ]);
  await as.mutation(api.tools.remove, { toolId });
  expect((await as.query(api.tools.listMine, page)).page).toEqual([]);
});

test("update and remove: refused for anyone but the owner, and nothing changes", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const toolId = await ada.as.mutation(api.tools.create, drill);
  await expectCode(
    bob.as.mutation(api.tools.update, { toolId, ...drill, name: "Mine now" }),
    "NOT_FOUND",
  );
  await expectCode(bob.as.mutation(api.tools.remove, { toolId }), "NOT_FOUND");
  const row = await t.run((ctx) => ctx.db.get("tools", toolId));
  expect(row).toMatchObject({ name: drill.name, ownerId: ada.id });
  expect(row?.removedAt).toBeUndefined();
});

test("a removed tool can't be edited or removed again", async () => {
  const t = newTest();
  const { as } = await signIn(t, "Ada");
  const toolId = await as.mutation(api.tools.create, drill);
  await as.mutation(api.tools.remove, { toolId });
  await expectCode(as.mutation(api.tools.update, { toolId, ...drill }), "NOT_FOUND");
  await expectCode(as.mutation(api.tools.remove, { toolId }), "NOT_FOUND");
});

test("listPublic: works signed out, rows have exactly name and category", async () => {
  const t = newTest();
  const { as } = await signIn(t, "Ada");
  await as.mutation(api.tools.create, drill);
  const { page: rows } = await t.query(api.tools.listPublic, page);
  expect(rows).toEqual([{ name: "Cordless drill", category: "power-tools" }]);
  expect(Object.keys(rows[0]).sort()).toEqual(["category", "name"]);
});

test("listPublic: leaves out tools that are on loan or removed", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const lent = await ada.as.mutation(api.tools.create, { ...drill, name: "Lent" });
  const gone = await ada.as.mutation(api.tools.create, { ...drill, name: "Gone" });
  await ada.as.mutation(api.tools.create, { ...drill, name: "Here" });
  await lend(t, lent, ada.id, bob.id);
  await ada.as.mutation(api.tools.remove, { toolId: gone });
  const { page: rows } = await t.query(api.tools.listPublic, page);
  expect(rows.map((row) => row.name)).toEqual(["Here"]);
});

test("list: shows availability, the owner by name only, and filters by category", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const lent = await ada.as.mutation(api.tools.create, drill);
  await ada.as.mutation(api.tools.create, { ...drill, name: "Tent", category: "camping" });
  const gone = await ada.as.mutation(api.tools.create, { ...drill, name: "Gone", category: "camping" });
  await ada.as.mutation(api.tools.remove, { toolId: gone });
  await lend(t, lent, ada.id, bob.id);

  const { page: all } = await bob.as.query(api.tools.list, page);
  expect(all).toHaveLength(2);
  expect(Object.keys(all[0]).sort()).toEqual(
    ["available", "category", "condition", "description", "id", "mine", "name", "ownerName", "ownerTrusted"],
  );
  expect(all[0]).toMatchObject({ name: "Cordless drill", ownerName: "Ada", available: false, mine: false });
  expect((await ada.as.query(api.tools.list, page)).page[0].mine).toBe(true);

  const { page: camping } = await bob.as.query(api.tools.list, { ...page, category: "camping" });
  expect(camping.map((row) => row.name)).toEqual(["Tent"]);
});

test("listMine: only the caller's tools", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  await ada.as.mutation(api.tools.create, drill);
  await bob.as.mutation(api.tools.create, { ...drill, name: "Bob's saw" });
  const { page: rows } = await bob.as.query(api.tools.listMine, page);
  expect(rows.map((row) => row.name)).toEqual(["Bob's saw"]);
});

test("create: the 11th in a minute is LIMIT, for that user only", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  for (let i = 0; i < 10; i++) await ada.as.mutation(api.tools.create, drill);
  await expectCode(ada.as.mutation(api.tools.create, drill), "LIMIT");
  await bob.as.mutation(api.tools.create, drill);
  // A minute later the window has passed.
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("rateLimits").collect()) {
      await ctx.db.patch("rateLimits", row._id, { windowStart: row.windowStart - 60_000 });
    }
  });
  await ada.as.mutation(api.tools.create, drill);
});

test("update: the 11th in a minute is LIMIT, for that user only", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const toolId = await ada.as.mutation(api.tools.create, drill);
  const bobsId = await bob.as.mutation(api.tools.create, drill);
  for (let i = 0; i < 10; i++) await ada.as.mutation(api.tools.update, { toolId, ...drill });
  await expectCode(ada.as.mutation(api.tools.update, { toolId, ...drill }), "LIMIT");
  await bob.as.mutation(api.tools.update, { toolId: bobsId, ...drill });
});

test("create: the 51st live tool is LIMIT, and removing one frees a place", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const ids = await t.run(async (ctx) => {
    const made = [];
    for (let i = 0; i < 50; i++) made.push(await ctx.db.insert("tools", { ownerId: ada.id, ...drill }));
    return made;
  });
  await expectCode(ada.as.mutation(api.tools.create, drill), "LIMIT");
  // The cap is per owner.
  await (await signIn(t, "Bob")).as.mutation(api.tools.create, drill);
  await ada.as.mutation(api.tools.remove, { toolId: ids[0] });
  await ada.as.mutation(api.tools.create, drill);
});

test("a page is at most 50 rows whatever the caller asks for", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  await t.run(async (ctx) => {
    for (let i = 0; i < 60; i++) await ctx.db.insert("tools", { ownerId: ada.id, ...drill });
  });
  const greedy = { paginationOpts: { numItems: 1000, cursor: null } };
  const first = await t.query(api.tools.listPublic, greedy);
  expect(first.page).toHaveLength(50);
  expect(first.isDone).toBe(false);
  expect((await ada.as.query(api.tools.list, greedy)).page).toHaveLength(50);
  expect((await ada.as.query(api.tools.listMine, greedy)).page).toHaveLength(50);
});

test("a page that names a far-away end is refused instead of read in full", async () => {
  const t = newTest();
  const ada = await signIn(t, "Ada");
  const endCursor = await t.run(async (ctx) => {
    for (let i = 0; i < 150; i++) await ctx.db.insert("tools", { ownerId: ada.id, ...drill });
    const all = await ctx.db
      .query("tools")
      .withIndex("by_removed", (q) => q.eq("removedAt", undefined))
      .paginate({ numItems: 150, cursor: null });
    return all.continueCursor;
  });
  const far = { paginationOpts: { numItems: 50, cursor: null, endCursor } };
  await expectCode(t.query(api.tools.listPublic, far), "LIMIT");
  await expectCode(ada.as.query(api.tools.list, far), "LIMIT");
  await expectCode(ada.as.query(api.tools.listMine, far), "LIMIT");
});
