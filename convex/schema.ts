import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const role = v.union(v.literal("user"), v.literal("admin"));

export default defineSchema({
  users: defineTable({
    // "<issuer>|<subject>" from the verified token. The only key that says who someone is.
    tokenIdentifier: v.string(),
    displayName: v.string(),
    role,
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),
});
