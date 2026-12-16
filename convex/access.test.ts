import { getFunctionName } from "convex/server";
import type { FunctionReference } from "convex/server";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { expectCode, newTest } from "./test.helpers";
import { modules } from "./test.setup";

const page = { paginationOpts: { numItems: 50, cursor: null } };

// Every public function that needs a signed-in caller, with arguments that pass its validator.
// A new public function must be added here or to OPEN, or the last test fails.
const QUERIES: [FunctionReference<"query", "public">, Record<string, unknown>][] = [
  [api.users.me, {}],
  [api.admin.listUsers, page],
];
const MUTATIONS: [FunctionReference<"mutation", "public">, Record<string, unknown>][] = [
  [api.users.ensure, {}],
];

// Public functions anyone may call, signed in or not.
const OPEN: FunctionReference<"query", "public">[] = [];

for (const [fn, args] of QUERIES) {
  test(`${getFunctionName(fn)} is refused with no identity`, async () => {
    await expectCode(newTest().query(fn, args), "UNAUTHENTICATED");
  });
}
for (const [fn, args] of MUTATIONS) {
  test(`${getFunctionName(fn)} is refused with no identity`, async () => {
    await expectCode(newTest().mutation(fn, args), "UNAUTHENTICATED");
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
