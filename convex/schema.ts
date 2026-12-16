import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// "claimed": handed to an n8n run, outcome not heard yet.
export const reminderStatus = v.union(v.literal("claimed"), v.literal("sent"), v.literal("failed"));

export const role = v.union(v.literal("user"), v.literal("admin"));

export const category = v.union(
  v.literal("power-tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("other"),
);
export const condition = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);
// The same lists for the forms, read from the validators so there is one place to change them.
export const CATEGORIES = category.members.map((member) => member.value);
export const CONDITIONS = condition.members.map((member) => member.value);

export const requestStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const eventType = v.union(
  v.literal("request.created"),
  v.literal("request.approved"),
  v.literal("request.declined"),
  v.literal("request.cancelled"),
  v.literal("request.returned"),
);

export default defineSchema({
  users: defineTable({
    // "<issuer>|<subject>" from the verified token. The only key that says who someone is.
    tokenIdentifier: v.string(),
    displayName: v.string(),
    role,
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    // Soft delete. A tool with this set is in no list.
    removedAt: v.optional(v.number()),
  })
    // Each index ends in removedAt, so a list reads only live tools however many were removed.
    .index("by_removed", ["removedAt"])
    .index("by_owner", ["ownerId", "removedAt"])
    .index("by_category", ["category", "removedAt"]),

  // A borrow request. Once approved, the same row is the loan.
  requests: defineTable({
    toolId: v.id("tools"),
    // Copied from the tool, so "requests on my tools" is one index read.
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(),
    endDate: v.string(),
    status: requestStatus,
  })
    .index("by_borrower", ["borrowerId"])
    .index("by_borrower_status", ["borrowerId", "status"])
    .index("by_owner", ["ownerId"])
    .index("by_tool_status", ["toolId", "status"])
    .index("by_status_end", ["status", "endDate"]),

  // One row per notification owed to n8n. Written in the same transaction as the change it reports.
  outbox: defineTable({
    type: eventType,
    requestId: v.id("requests"),
    recipientId: v.id("users"),
    // A snapshot taken at the event, so a later rename can't change what an old event says.
    recipientName: v.string(),
    toolName: v.string(),
    startDate: v.string(),
    endDate: v.string(),
    status: v.union(v.literal("pending"), v.literal("delivered"), v.literal("failed")),
    attempts: v.number(),
    // When to try next. While a delivery is in flight it is also the lease: nobody else tries
    // before it.
    nextAttemptAt: v.number(),
    // "HTTP 500", "wrong reply", "timeout", "network" or "gave up". Never a body or a header.
    lastError: v.optional(v.string()),
  }).index("by_status_next", ["status", "nextAttemptAt"]),

  // One row per loan per day. Its existence is what stops a second reminder that day.
  reminders: defineTable({
    requestId: v.id("requests"),
    // "YYYY-MM-DD", the server's UTC day when the loan was handed to n8n.
    day: v.string(),
    status: reminderStatus,
    // The n8n run that claimed it, so a retry of that run's call gets the same loans back.
    runId: v.string(),
  }).index("by_request_day", ["requestId", "day"]),

  // One row per user per action: how many times they did it in the current minute.
  rateLimits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index("by_key", ["key"]),
});
