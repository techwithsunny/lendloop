import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { role } from "./schema";

const MAX_NAME = 80;

// Runs once after sign-in. Creates the caller's row; never changes one that exists.
// Takes no arguments, so there is nothing a caller can pass to choose a role.
export const ensure = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) fail("UNAUTHENTICATED");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) =>
        q.eq("tokenIdentifier", identity.tokenIdentifier),
      )
      .unique();
    if (existing !== null) return null;
    const name = (identity.name ?? identity.givenName ?? "").trim();
    await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      displayName: name.slice(0, MAX_NAME) || "Neighbor",
      role: "user",
      trustedLender: false,
    });
    return null;
  },
});

export const me = query({
  args: {},
  returns: v.object({
    id: v.id("users"),
    displayName: v.string(),
    role,
    trustedLender: v.boolean(),
  }),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    return {
      id: user._id,
      displayName: user.displayName,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});
