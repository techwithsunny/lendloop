import { expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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

const drill = { name: "Drill", category: "power-tools", condition: "good", description: "" } as const;

// Root is the admin. Ada owns a drill. Bob has asked for it.
async function setup() {
  const t = newTest();
  const root = await signIn(t, "Root");
  await makeAdmin(t, root.id);
  const ada = await signIn(t, "Ada");
  const bob = await signIn(t, "Bob");
  const toolId = await ada.as.mutation(api.tools.create, drill);
  const insert = (status: "pending" | "approved" | "returned" | "declined") =>
    t.run((ctx) =>
      ctx.db.insert("requests", {
        toolId,
        ownerId: ada.id,
        borrowerId: bob.id,
        startDate: "2999-01-01",
        endDate: "2999-01-03",
        status,
      }),
    );
  const statusOf = async (requestId: Id<"requests">) =>
    (await t.run((ctx) => ctx.db.get("requests", requestId)))?.status;
  return { t, root, ada, bob, toolId, insert, statusOf };
}

test("removeTool: an admin removes someone else's listing and its pending requests are declined", async () => {
  const { t, root, ada, bob, toolId, insert, statusOf } = await setup();
  const waiting = await insert("pending");
  const loan = await insert("approved");
  // A second listing with its own pending request, which must not be touched.
  const otherTool = await ada.as.mutation(api.tools.create, { ...drill, name: "Saw" });
  const otherRequest = await bob.as.mutation(api.requests.create, {
    toolId: otherTool,
    startDate: "2999-01-01",
    endDate: "2999-01-02",
  });

  await root.as.mutation(api.admin.removeTool, { toolId });
  expect((await t.run((ctx) => ctx.db.get("tools", toolId)))?.removedAt).toBeTypeOf("number");
  expect(await statusOf(waiting)).toBe("declined");
  expect(await statusOf(otherRequest)).toBe("pending");
  // The loan is untouched, and its owner can still close it.
  expect(await statusOf(loan)).toBe("approved");
  await ada.as.mutation(api.requests.markReturned, { requestId: loan });
  // With the loan back, only removal keeps the drill off the public list.
  expect((await t.query(api.tools.listPublic, firstPage)).page.map((row) => row.name)).toEqual(["Saw"]);
  await expectCode(root.as.mutation(api.admin.removeTool, { toolId }), "NOT_FOUND"); // already gone
});

test("removeTool: refused for a normal user, and the tool stays", async () => {
  const { t, bob, toolId } = await setup();
  await expectCode(bob.as.mutation(api.admin.removeTool, { toolId }), "NOT_FOUND");
  expect((await t.run((ctx) => ctx.db.get("tools", toolId)))?.removedAt).toBeUndefined();
});

test("an admin can't approve, decline, cancel or return someone else's request", async () => {
  const { root, insert, statusOf } = await setup();
  const pending = await insert("pending");
  for (const move of ["approve", "decline", "cancel"] as const) {
    await expectCode(root.as.mutation(api.requests[move], { requestId: pending }), "NOT_FOUND");
  }
  expect(await statusOf(pending)).toBe("pending");
  const loan = await insert("approved");
  await expectCode(root.as.mutation(api.requests.markReturned, { requestId: loan }), "NOT_FOUND");
  expect(await statusOf(loan)).toBe("approved");
});

test("setTrustedLender: an admin sets and clears it, and the board shows it", async () => {
  const { root, ada, bob } = await setup();
  await root.as.mutation(api.admin.setTrustedLender, { userId: ada.id, trusted: true });
  expect((await ada.as.query(api.users.me, {})).trustedLender).toBe(true);
  expect((await bob.as.query(api.tools.list, firstPage)).page[0].ownerTrusted).toBe(true);
  expect((await bob.as.query(api.users.me, {})).trustedLender).toBe(false);
  await root.as.mutation(api.admin.setTrustedLender, { userId: ada.id, trusted: false });
  expect((await ada.as.query(api.users.me, {})).trustedLender).toBe(false);
});

test("setTrustedLender: refused for a normal user, even on themselves, and takes no role", async () => {
  const { root, ada, bob } = await setup();
  for (const userId of [ada.id, bob.id]) {
    await expectCode(bob.as.mutation(api.admin.setTrustedLender, { userId, trusted: true }), "NOT_FOUND");
  }
  expect((await bob.as.query(api.users.me, {})).trustedLender).toBe(false);
  // Not even an admin can pass a role here: the function has no such argument.
  const withRole = { userId: bob.id, trusted: true, role: "admin" } as { userId: Id<"users">; trusted: boolean };
  await expect(root.as.mutation(api.admin.setTrustedLender, withRole)).rejects.toThrow(/Validator error/);
  expect(await bob.as.query(api.users.me, {})).toMatchObject({ role: "user", trustedLender: false });
});

test("listLoans: an admin sees loans out and loans back, never pending or declined requests", async () => {
  const { root, insert } = await setup();
  await insert("pending");
  await insert("declined");
  const outId = await insert("approved");
  const backIds = [await insert("returned"), await insert("returned")];
  const out = (await root.as.query(api.admin.listLoans, { ...firstPage, status: "approved" })).page;
  expect(out.map((row) => row.id)).toEqual([outId]);
  expect(out[0]).toMatchObject({ toolName: "Drill", ownerName: "Ada", borrowerName: "Bob" });
  expect(Object.keys(out[0]).sort()).toEqual(
    ["borrowerName", "endDate", "id", "lastReminder", "ownerName", "startDate", "toolName"],
  );
  const back = await root.as.query(api.admin.listLoans, { ...firstPage, status: "returned" });
  expect(back.page.map((row) => row.id).sort()).toEqual([...backIds].sort());
  // Only the two loan statuses can be asked for.
  const pending = { ...firstPage, status: "pending" } as unknown as { paginationOpts: typeof firstPage.paginationOpts; status: "approved" };
  await expect(root.as.query(api.admin.listLoans, pending)).rejects.toThrow(/Validator error/);
});

test("listLoans: refused for a normal user, including the tool's owner", async () => {
  const { ada, insert } = await setup();
  await insert("approved");
  await expectCode(ada.as.query(api.admin.listLoans, { ...firstPage, status: "approved" }), "NOT_FOUND");
});
