import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { fail } from "./lib/errors";
import { readPage } from "./lib/page";
import { role } from "./schema";

export const listUsers = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      id: v.id("users"),
      displayName: v.string(),
      role,
      trustedLender: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const result = await readPage(ctx.db.query("users"), args.paginationOpts);
    return {
      ...result,
      page: result.page.map((user) => ({
        id: user._id,
        displayName: user.displayName,
        role: user.role,
        trustedLender: user.trustedLender,
      })),
    };
  },
});

// The only way to make an admin. Internal: it is not in the public API, so no browser can call it.
// Run it from a terminal:  npx convex run admin:grantAdmin '{"userId":"<id>"}'
export const grantAdmin = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await ctx.db.get("users", args.userId);
    if (user === null) fail("NOT_FOUND");
    await ctx.db.patch("users", args.userId, { role: "admin" });
    return null;
  },
});
