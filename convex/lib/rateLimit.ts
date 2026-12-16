import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { fail } from "./errors";

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 10;

// Allows 10 calls a minute per user per action, counted in fixed one-minute windows.
// shortcut: a fixed window lets up to 20 through across a window edge; switch to a sliding window
// or Convex's rate-limiter component if that ever matters.
export async function rateLimit(ctx: MutationCtx, userId: Id<"users">, action: string) {
  const key = `${userId}:${action}`;
  const now = Date.now();
  const row = await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (row === null) {
    await ctx.db.insert("rateLimits", { key, windowStart: now, count: 1 });
  } else if (now - row.windowStart >= WINDOW_MS) {
    await ctx.db.patch("rateLimits", row._id, { windowStart: now, count: 1 });
  } else if (row.count >= MAX_PER_WINDOW) {
    fail("LIMIT");
  } else {
    await ctx.db.patch("rateLimits", row._id, { count: row.count + 1 });
  }
}
