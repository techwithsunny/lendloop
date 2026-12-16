import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { fail } from "./lib/errors";
import { readPage } from "./lib/page";
import { removeTool as removeToolRow } from "./lib/requests";
import { eventType, role } from "./schema";
import { lastReminder, lastReminderValidator } from "./reminders";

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

// Every loan, one status at a time: out now ("approved") or back ("returned").
export const listLoans = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.union(v.literal("approved"), v.literal("returned")),
  },
  returns: paginationResultValidator(
    v.object({
      id: v.id("requests"),
      toolName: v.string(),
      ownerName: v.string(),
      borrowerName: v.string(),
      startDate: v.string(),
      endDate: v.string(),
      lastReminder: lastReminderValidator,
    }),
  ),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const result = await readPage(
      ctx.db.query("requests").withIndex("by_status_end", (q) => q.eq("status", args.status)),
      args.paginationOpts,
    );
    const page = [];
    for (const request of result.page) {
      const tool = await ctx.db.get("tools", request.toolId);
      const owner = await ctx.db.get("users", request.ownerId);
      const borrower = await ctx.db.get("users", request.borrowerId);
      page.push({
        id: request._id,
        toolName: tool?.name ?? "A removed tool",
        ownerName: owner?.displayName ?? "Neighbor",
        borrowerName: borrower?.displayName ?? "Neighbor",
        startDate: request.startDate,
        endDate: request.endDate,
        lastReminder: request.status === "approved" ? await lastReminder(ctx, request._id) : null,
      });
    }
    return { ...result, page };
  },
});

// Removes anyone's listing. This is all an admin can do to a request: its pending requests are
// declined by the server. There is no admin function to approve, decline or return one.
export const removeTool = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const tool = await ctx.db.get("tools", args.toolId);
    if (tool === null || tool.removedAt !== undefined) fail("NOT_FOUND");
    await removeToolRow(ctx, tool._id);
    return null;
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get("users", args.userId);
    if (user === null) fail("NOT_FOUND");
    await ctx.db.patch("users", user._id, { trustedLender: args.trusted });
    return null;
  },
});

// Notifications that were given up on, so a failure is somewhere a person can see it.
export const listFailedDeliveries = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      id: v.id("outbox"),
      type: eventType,
      toolName: v.string(),
      attempts: v.number(),
      lastError: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const result = await readPage(
      ctx.db.query("outbox").withIndex("by_status_next", (q) => q.eq("status", "failed")),
      args.paginationOpts,
    );
    return {
      ...result,
      page: result.page.map((event) => ({
        id: event._id,
        type: event.type,
        toolName: event.toolName,
        attempts: event.attempts,
        lastError: event.lastError ?? "unknown",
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
