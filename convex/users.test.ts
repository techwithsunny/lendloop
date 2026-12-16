import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { expectCode, newTest, signIn } from "./test.helpers";

test("ensure creates a plain user: role user, not trusted", async () => {
  const t = newTest();
  const { as } = await signIn(t, "Ada");
  expect(await as.query(api.users.me, {})).toMatchObject({
    displayName: "Ada",
    role: "user",
    trustedLender: false,
  });
});

test("ensure twice keeps one row and does not reset it", async () => {
  const t = newTest();
  const { as, id } = await signIn(t, "Ada");
  await t.run((ctx) => ctx.db.patch("users", id, { trustedLender: true }));
  await as.mutation(api.users.ensure, {});
  const rows = await t.run((ctx) => ctx.db.query("users").collect());
  expect(rows).toHaveLength(1);
  expect(rows[0].trustedLender).toBe(true);
});

test("ensure refuses a role argument", async () => {
  const t = newTest();
  const as = t.withIdentity({ name: "Mallory", subject: "m", issuer: "https://test" });
  // @ts-expect-error ensure takes no arguments
  await expect(as.mutation(api.users.ensure, { role: "admin" })).rejects.toThrow(
    /Validator error/,
  );
  expect(await t.run((ctx) => ctx.db.query("users").collect())).toHaveLength(0);
});

test("a missing or over-long name is replaced or cut", async () => {
  const t = newTest();
  const anon = t.withIdentity({ subject: "x", issuer: "https://test" });
  await anon.mutation(api.users.ensure, {});
  expect((await anon.query(api.users.me, {})).displayName).toBe("Neighbor");
  const { as } = await signIn(t, "n".repeat(200));
  expect((await as.query(api.users.me, {})).displayName).toHaveLength(80);
});

test("me returns four fields and never the token identifier", async () => {
  const t = newTest();
  const { as } = await signIn(t, "Ada");
  const me = await as.query(api.users.me, {});
  expect(Object.keys(me).sort()).toEqual(["displayName", "id", "role", "trustedLender"]);
});

test("me is refused when signed in but ensure has not run", async () => {
  const t = newTest();
  const as = t.withIdentity({ name: "New", subject: "new", issuer: "https://test" });
  await expectCode(as.query(api.users.me, {}), "UNAUTHENTICATED");
});

test("two people with the same name are two users, and each sees only themselves", async () => {
  const t = newTest();
  const first = await signIn(t, "Sam", "subject-1");
  const second = await signIn(t, "Sam", "subject-2");
  expect(first.id).not.toBe(second.id);
  await t.run((ctx) => ctx.db.patch("users", first.id, { role: "admin" }));
  expect((await first.as.query(api.users.me, {})).role).toBe("admin");
  expect(await second.as.query(api.users.me, {})).toMatchObject({ id: second.id, role: "user" });
});
