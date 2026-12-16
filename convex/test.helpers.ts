import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { expect } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ErrorCode } from "./lib/errors";
import schema from "./schema";
import { modules } from "./test.setup";

export function newTest() {
  return convexTest(schema, modules);
}
type T = ReturnType<typeof newTest>;

// Signs in as `name` (creating the user row on first use) and returns a client that calls as them.
// `subject` is what identifies the person; two people may share a display name.
export async function signIn(t: T, name: string, subject = name) {
  const as = t.withIdentity({ name, subject, issuer: "https://test" });
  await as.mutation(api.users.ensure, {});
  const { id } = await as.query(api.users.me, {});
  return { as, id };
}

export async function makeAdmin(t: T, userId: Id<"users">) {
  await t.run((ctx) => ctx.db.patch("users", userId, { role: "admin" }));
}

// The call must be refused with exactly this code.
export async function expectCode(call: Promise<unknown>, code: ErrorCode) {
  const error = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, `expected ${code}, but the call succeeded`).not.toBeNull();
  expect(error).toBeInstanceOf(ConvexError);
  expect((error as ConvexError<{ code: ErrorCode }>).data.code).toBe(code);
}
