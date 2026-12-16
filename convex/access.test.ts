import { getFunctionName } from "convex/server";
import type { FunctionReference } from "convex/server";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { expectCode, newTest } from "./test.helpers";
import { modules } from "./test.setup";

const page = { paginationOpts: { numItems: 50, cursor: null } };
const tool = { name: "Drill", category: "other", condition: "good", description: "" } as const;

// Every public function that needs a signed-in caller, with arguments that pass its validator.
// A new public function must be added here or to OPEN, or the last test fails.
const QUERIES: [FunctionReference<"query", "public">, Record<string, unknown>][] = [
  [api.users.me, {}],
  [api.admin.listUsers, page],
  [api.admin.listLoans, { ...page, status: "approved" }],
  [api.admin.listFailedDeliveries, page],
  [api.tools.list, page],
  [api.tools.listMine, page],
  [api.requests.listMine, page],
  [api.requests.listIncoming, page],
];
type Args = Record<string, unknown>;
type Seed = { toolId: Id<"tools">; requestId: Id<"requests">; ownerId: Id<"users"> };
// Arguments are built from real ids, so the call gets past the validator and reaches the check.
const MUTATIONS: [FunctionReference<"mutation", "public">, (seed: Seed) => Args][] = [
  [api.users.ensure, () => ({})],
  [api.tools.create, () => tool],
  [api.tools.update, ({ toolId }) => ({ toolId, ...tool })],
  [api.tools.remove, ({ toolId }) => ({ toolId })],
  [api.requests.create, ({ toolId }) => ({ toolId, startDate: "2999-01-01", endDate: "2999-01-02" })],
  [api.requests.approve, ({ requestId }) => ({ requestId })],
  [api.requests.decline, ({ requestId }) => ({ requestId })],
  [api.requests.cancel, ({ requestId }) => ({ requestId })],
  [api.requests.markReturned, ({ requestId }) => ({ requestId })],
  [api.admin.removeTool, ({ toolId }) => ({ toolId })],
  [api.admin.setTrustedLender, ({ ownerId }) => ({ userId: ownerId, trusted: true })],
];

async function seed(t: ReturnType<typeof newTest>): Promise<Seed> {
  return await t.run(async (ctx) => {
    const person = { role: "user", trustedLender: false } as const;
    const ownerId = await ctx.db.insert("users", {
      ...person,
      tokenIdentifier: "https://test|owner",
      displayName: "Owner",
    });
    const borrowerId = await ctx.db.insert("users", {
      ...person,
      tokenIdentifier: "https://test|borrower",
      displayName: "Borrower",
    });
    const toolId = await ctx.db.insert("tools", { ownerId, ...tool });
    const requestId = await ctx.db.insert("requests", {
      toolId,
      ownerId,
      borrowerId,
      startDate: "2999-01-01",
      endDate: "2999-01-02",
      status: "pending",
    });
    return { toolId, requestId, ownerId };
  });
}

// Public functions anyone may call, signed in or not.
const OPEN: FunctionReference<"query", "public">[] = [api.tools.listPublic];

for (const [fn, args] of QUERIES) {
  test(`${getFunctionName(fn)} is refused with no identity`, async () => {
    await expectCode(newTest().query(fn, args), "UNAUTHENTICATED");
  });
}
for (const [fn, args] of MUTATIONS) {
  test(`${getFunctionName(fn)} is refused with no identity`, async () => {
    const t = newTest();
    await expectCode(t.mutation(fn, args(await seed(t))), "UNAUTHENTICATED");
  });
}

test("every public function is in PROTECTED or OPEN", async () => {
  const listed = [...QUERIES.map(([fn]) => fn), ...MUTATIONS.map(([fn]) => fn), ...OPEN]
    .map(getFunctionName)
    .sort();
  const found: string[] = [];
  for (const [path, load] of Object.entries(modules)) {
    if (path.includes("_generated")) continue;
    const moduleName = path.replace(/^\.\//, "").replace(/\.ts$/, "");
    for (const [name, value] of Object.entries((await load()) as object)) {
      if (typeof value === "function" && (value as { isPublic?: boolean }).isPublic) {
        found.push(`${moduleName}:${name}`);
      }
    }
  }
  expect(found.sort()).toEqual(listed);
});

// A function without `args` takes anything, and one without `returns` can send back a field
// nobody meant to send. Both are stated for every function, public or internal.
test("every function declares what it takes and what it returns", async () => {
  type Registered = { isQuery?: boolean; isMutation?: boolean; isAction?: boolean; exportArgs(): string; exportReturns(): string };
  const missing: string[] = [];
  let checked = 0;
  for (const [path, load] of Object.entries(modules)) {
    if (path.includes("_generated")) continue;
    for (const [name, value] of Object.entries((await load()) as object)) {
      const fn = value as Registered;
      if (typeof value !== "function" || !(fn.isQuery || fn.isMutation || fn.isAction)) continue;
      checked += 1;
      if (JSON.parse(fn.exportArgs()).type === "any") missing.push(`${path}:${name} has no args`);
      const returns = JSON.parse(fn.exportReturns());
      if (returns === null || returns.type === "any") missing.push(`${path}:${name} has no returns`);
    }
  }
  expect(missing).toEqual([]);
  expect(checked).toBeGreaterThan(20);
});
