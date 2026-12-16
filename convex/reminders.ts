import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { today } from "./lib/dates";
import { reminderStatus } from "./schema";

// Loans handed out per call. n8n calls again with the cursor while there are more.
const PAGE = 100;

const reminderOn = (ctx: QueryCtx, requestId: Id<"requests">, day: string) =>
  ctx.db
    .query("reminders")
    .withIndex("by_request_day", (q) => q.eq("requestId", requestId).eq("day", day))
    .unique();

// Hands one page of overdue loans to an n8n run and claims each of them for today, in one
// transaction. A loan that another run has claimed today is left out, so two runs on one day
// can't both remind the same borrower. A repeat of the same call, with the same runId and
// cursor, gets the same loans back and claims nothing new.
export const claimOverdue = internalMutation({
  args: { runId: v.string(), cursor: v.union(v.null(), v.string()), signedOn: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      day: v.string(),
      cursor: v.string(),
      hasMore: v.boolean(),
      loans: v.array(
        v.object({
          loanId: v.id("requests"),
          borrowerId: v.id("users"),
          borrowerName: v.string(),
          toolName: v.string(),
          endDate: v.string(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    // The server's day. The caller can't pick which day it is claiming for.
    const day = today();
    // A request signed yesterday and replayed just after midnight would claim today's loans for
    // a run that will never remind anyone. Checked here, in the transaction that claims.
    if (args.signedOn !== day) return null;
    const result = await ctx.db
      .query("requests")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", day))
      .paginate({ numItems: PAGE, cursor: args.cursor });
    const loans = [];
    for (const loan of result.page) {
      const reminder = await reminderOn(ctx, loan._id, day);
      if (reminder === null) {
        await ctx.db.insert("reminders", { requestId: loan._id, day, status: "claimed", runId: args.runId });
      } else if (reminder.status !== "claimed" || reminder.runId !== args.runId) {
        continue;
      }
      const borrower = await ctx.db.get("users", loan.borrowerId);
      const tool = await ctx.db.get("tools", loan.toolId);
      // Exactly what the reminder text and the write-back need.
      loans.push({
        loanId: loan._id,
        borrowerId: loan.borrowerId,
        borrowerName: borrower?.displayName ?? "Neighbor",
        toolName: tool?.name ?? "A removed tool",
        endDate: loan.endDate,
      });
    }
    return { day, cursor: result.continueCursor, hasMore: !result.isDone, loans };
  },
});

// Records how a claimed reminder went. Returns null if that reminder was never handed out to
// this run, true if this call recorded it, false if it was recorded before. It doesn't look at the loan,
// so a tool returned in the meantime changes nothing, and a repeat changes nothing either.
export const record = internalMutation({
  args: { runId: v.string(), loanId: v.string(), day: v.string(), status: v.union(v.literal("sent"), v.literal("failed")) },
  returns: v.union(v.null(), v.boolean()),
  handler: async (ctx, args) => {
    // A string from outside. Not a well-formed id for this table: there is no such reminder.
    const requestId = ctx.db.normalizeId("requests", args.loanId);
    const reminder = requestId === null ? null : await reminderOn(ctx, requestId, args.day);
    // Only the run that was given the loan can say how its reminder went.
    if (reminder === null || reminder.runId !== args.runId) return null;
    if (reminder.status !== "claimed") return false;
    
    await ctx.db.patch("reminders", reminder._id, { status: args.status });
    return true;
  },
});

export const lastReminderValidator = v.union(v.null(), v.object({ day: v.string(), status: reminderStatus }));

// The newest reminder for a loan, for the lists in the app.
export async function lastReminder(ctx: QueryCtx, requestId: Id<"requests">) {
  const reminder = await ctx.db
    .query("reminders")
    .withIndex("by_request_day", (q) => q.eq("requestId", requestId))
    .order("desc")
    .first();
  return reminder === null ? null : { day: reminder.day, status: reminder.status };
}
