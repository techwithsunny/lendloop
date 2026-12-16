import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { today } from "./dates";
import { fail } from "./errors";

type Status = Doc<"requests">["status"];
// Who is making a move. `system` is the server itself, declining requests on a removed tool.
export type Actor = "owner" | "borrower" | "system";

// Every legal move: where it must start, and who may make it. Anything not here is refused.
const MOVES: Record<Exclude<Status, "pending">, { from: Status; by: Actor[] }> = {
  approved: { from: "pending", by: ["owner"] },
  declined: { from: "pending", by: ["owner", "system"] },
  cancelled: { from: "pending", by: ["borrower"] },
  returned: { from: "approved", by: ["owner"] },
};

// A tool is on loan while it has an approved request. At most one exists at a time.
export async function isOnLoan(ctx: QueryCtx, toolId: Id<"tools">): Promise<boolean> {
  const loan = await ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .first();
  return loan !== null;
}

// The only place a request's status changes. The caller works out `actor` from the rows it
// loaded, never from an argument.
export async function transition(
  ctx: MutationCtx,
  request: Doc<"requests">,
  to: keyof typeof MOVES,
  actor: Actor,
) {
  const move = MOVES[to];
  // Who first, so someone who may not make this move learns nothing about the request's state.
  if (!move.by.includes(actor)) fail("NOT_FOUND");
  if (request.status !== move.from) fail("CONFLICT");
  if (to === "approved") {
    // An expired request can only be declined or cancelled.
    if (request.endDate < today()) fail("INVALID");
    // Removing a tool declines its pending requests, so this shouldn't happen. If one is ever
    // left behind, it still can't turn into a loan.
    const tool = await ctx.db.get("tools", request.toolId);
    if (tool === null || tool.removedAt !== undefined) fail("CONFLICT");
    // One loan per tool. This read and the write below are one transaction, so two approvals
    // on the same tool can't both get through.
    if (await isOnLoan(ctx, request.toolId)) fail("CONFLICT");
  }
  await ctx.db.patch("requests", request._id, { status: to });
  await recordEvent(ctx, `request.${to}`, request);
}

type EventType = Doc<"outbox">["type"];
// Who is told about each event: the person who didn't cause it.
const TOLD: Record<EventType, "ownerId" | "borrowerId"> = {
  "request.created": "ownerId",
  "request.cancelled": "ownerId",
  "request.approved": "borrowerId",
  "request.declined": "borrowerId",
  "request.returned": "borrowerId",
};

// Writes the notification owed for a change, in the same transaction as the change, and
// schedules its delivery. Scheduling from a mutation is part of the transaction too, so there is
// no change without an event and no event without a change.
export async function recordEvent(
  ctx: MutationCtx,
  type: EventType,
  request: Pick<Doc<"requests">, "_id" | "toolId" | "ownerId" | "borrowerId" | "startDate" | "endDate">,
) {
  const recipientId = request[TOLD[type]];
  const recipient = await ctx.db.get("users", recipientId);
  const tool = await ctx.db.get("tools", request.toolId);
  const eventId = await ctx.db.insert("outbox", {
    type,
    requestId: request._id,
    recipientId,
    recipientName: recipient?.displayName ?? "Neighbor",
    toolName: tool?.name ?? "A removed tool",
    startDate: request.startDate,
    endDate: request.endDate,
    status: "pending",
    attempts: 0,
    nextAttemptAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.outbox.deliver, { eventId });
}

export const MAX_PENDING_PER_TOOL = 20;

// Soft-deletes a tool and declines its pending requests, so nobody is left waiting on a tool that
// is gone. A loan already approved stays as it is. The caller has already checked that this
// person may remove this tool. The per-tool cap keeps the loop to 20 rows.
export async function removeTool(ctx: MutationCtx, toolId: Id<"tools">) {
  await ctx.db.patch("tools", toolId, { removedAt: Date.now() });
  const pending = await ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
    .take(MAX_PENDING_PER_TOOL);
  for (const request of pending) await transition(ctx, request, "declined", "system");
}
