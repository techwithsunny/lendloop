import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { daysInclusive, isRealDay, today } from "./lib/dates";
import { fail } from "./lib/errors";
import { readPage } from "./lib/page";
import { rateLimit } from "./lib/rateLimit";
import { lastReminder, lastReminderValidator } from "./reminders";
import { type Actor, MAX_PENDING_PER_TOOL, isOnLoan, recordEvent, transition } from "./lib/requests";
import { requestStatus } from "./schema";

const MAX_DAYS = 30;
const MAX_PENDING_PER_BORROWER = 20;

export const create = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  returns: v.id("requests"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get("tools", args.toolId);
    if (tool === null || tool.removedAt !== undefined) fail("NOT_FOUND");
    if (tool.ownerId === user._id) fail("INVALID");

    const { startDate, endDate } = args;
    if (!isRealDay(startDate) || !isRealDay(endDate)) fail("INVALID");
    if (endDate < startDate || startDate < today()) fail("INVALID");
    if (daysInclusive(startDate, endDate) > MAX_DAYS) fail("INVALID");

    if (await isOnLoan(ctx, tool._id)) fail("CONFLICT");
    await rateLimit(ctx, user._id, "requests.create");
    const onTool = await ctx.db
      .query("requests")
      .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
      .take(MAX_PENDING_PER_TOOL);
    // One open request per person per tool, so nobody can fill a tool's queue alone.
    if (onTool.some((request) => request.borrowerId === user._id)) fail("CONFLICT");
    if (onTool.length >= MAX_PENDING_PER_TOOL) fail("LIMIT");
    const mine = await ctx.db
      .query("requests")
      .withIndex("by_borrower_status", (q) => q.eq("borrowerId", user._id).eq("status", "pending"))
      .take(MAX_PENDING_PER_BORROWER);
    if (mine.length >= MAX_PENDING_PER_BORROWER) fail("LIMIT");

    // Owner, borrower and status are set here. None of them is an argument.
    const request = {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: user._id,
      startDate,
      endDate,
      status: "pending" as const,
    };
    const requestId = await ctx.db.insert("requests", request);
    await recordEvent(ctx, "request.created", { _id: requestId, ...request });
    return requestId;
  },
});

// Loads the request and says what the caller is to it. A request that doesn't exist and one the
// caller has no part in give the same answer.
async function loadAsParty(ctx: MutationCtx, requestId: Id<"requests">) {
  const user = await requireUser(ctx);
  const request = await ctx.db.get("requests", requestId);
  if (request === null) fail("NOT_FOUND");
  let actor: Actor;
  if (request.ownerId === user._id) actor = "owner";
  else if (request.borrowerId === user._id) actor = "borrower";
  else fail("NOT_FOUND");
  return { request, actor };
}

// The four moves a person can make. Who may make which is decided in `transition`.
function move(to: "approved" | "declined" | "cancelled" | "returned") {
  return mutation({
    args: { requestId: v.id("requests") },
    returns: v.null(),
    handler: async (ctx, args) => {
      const { request, actor } = await loadAsParty(ctx, args.requestId);
      await transition(ctx, request, to, actor);
      return null;
    },
  });
}
export const approve = move("approved");
export const decline = move("declined");
export const cancel = move("cancelled");
export const markReturned = move("returned");

const requestRow = v.object({
  id: v.id("requests"),
  toolName: v.string(),
  // The other person, by display name only: the owner in "my requests", the borrower in "incoming".
  otherName: v.string(),
  startDate: v.string(),
  endDate: v.string(),
  status: requestStatus,
  // The newest overdue reminder, for a tool that is out. Null if there was none.
  lastReminder: lastReminderValidator,
});

async function toRow(ctx: QueryCtx, request: Doc<"requests">, otherId: Id<"users">) {
  const tool = await ctx.db.get("tools", request.toolId);
  const other = await ctx.db.get("users", otherId);
  return {
    id: request._id,
    toolName: tool?.name ?? "A removed tool",
    otherName: other?.displayName ?? "Neighbor",
    startDate: request.startDate,
    endDate: request.endDate,
    status: request.status,
    lastReminder: request.status === "approved" ? await lastReminder(ctx, request._id) : null,
  };
}

export const listMine = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(requestRow),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const result = await readPage(
      ctx.db
        .query("requests")
        .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
        .order("desc"),
      args.paginationOpts,
    );
    const page = [];
    for (const request of result.page) page.push(await toRow(ctx, request, request.ownerId));
    return { ...result, page };
  },
});

export const listIncoming = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(requestRow),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const result = await readPage(
      ctx.db
        .query("requests")
        .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
        .order("desc"),
      args.paginationOpts,
    );
    const page = [];
    for (const request of result.page) page.push(await toRow(ctx, request, request.borrowerId));
    return { ...result, page };
  },
});
