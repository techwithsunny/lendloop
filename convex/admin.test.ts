import { expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import { expectCode, makeAdmin, newTest, signIn } from "./test.helpers";

const firstPage = { paginationOpts: { numItems: 50, cursor: null } };

test("listUsers: allowed for an admin, with picked fields only", async () => {
  const t = newTest();
  const admin = await signIn(t, "Root");
  await signIn(t, "Ada");
  await makeAdmin(t, admin.id);
  const { page } = await admin.as.query(api.admin.listUsers, firstPage);
  expect(page).toHaveLength(2);
  expect(Object.keys(page[0]).sort()).toEqual(["displayName", "id", "role", "trustedLender"]);
});

test("listUsers: refused for a normal user, as NOT_FOUND, even when an admin exists", async () => {
  const t = newTest();
  const admin = await signIn(t, "Root");
  await makeAdmin(t, admin.id);
  const { as } = await signIn(t, "Ada");
  await expectCode(as.query(api.admin.listUsers, firstPage), "NOT_FOUND");
});

test("grantAdmin makes an admin, and only the internal API has it", async () => {
  const t = newTest();
  const { as, id } = await signIn(t, "Ada");
  await t.mutation(internal.admin.grantAdmin, { userId: id });
  expect((await as.query(api.users.me, {})).role).toBe("admin");
  // @ts-expect-error grantAdmin is internal, so it is not in the public API a browser can call
  void api.admin.grantAdmin;
});
