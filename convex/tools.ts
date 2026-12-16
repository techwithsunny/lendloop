import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { readPage } from "./lib/page";
import { rateLimit } from "./lib/rateLimit";
import { category, condition } from "./schema";

const MAX_NAME = 80;
const MAX_DESCRIPTION = 500;
const MAX_TOOLS_PER_OWNER = 50;

// What a user may set on a tool. Everything else (owner, removal) is set by the server.
const toolFields = {
  name: v.string(),
  category,
  condition,
  description: v.string(),
};

function cleanText(fields: { name: string; description: string }) {
  const name = fields.name.trim();
  const description = fields.description.trim();
  if (name.length < 1 || name.length > MAX_NAME) fail("INVALID");
  if (description.length > MAX_DESCRIPTION) fail("INVALID");
  return { name, description };
}

// A tool is available when nobody has it: it has no approved request.
async function isAvailable(ctx: QueryCtx, toolId: Id<"tools">) {
  const loan = await ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .first();
  return loan === null;
}

// The caller's own live tool. Someone else's tool, a removed one and a missing one all give the
// same answer, so the error doesn't reveal which ids exist.
async function requireOwnTool(ctx: MutationCtx, toolId: Id<"tools">): Promise<Doc<"tools">> {
  const user = await requireUser(ctx);
  const tool = await ctx.db.get("tools", toolId);
  if (tool === null || tool.removedAt !== undefined || tool.ownerId !== user._id) {
    fail("NOT_FOUND");
  }
  return tool;
}

// The one query a signed-out visitor can call. Name and category, nothing else.
// Tools out on loan are dropped after the page is read, so a page can hold fewer than asked for.
export const listPublic = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(v.object({ name: v.string(), category })),
  handler: async (ctx, args) => {
    const result = await readPage(
      ctx.db.query("tools").withIndex("by_removed", (q) => q.eq("removedAt", undefined)),
      args.paginationOpts,
    );
    const page = [];
    for (const tool of result.page) {
      if (await isAvailable(ctx, tool._id)) {
        page.push({ name: tool.name, category: tool.category });
      }
    }
    return { ...result, page };
  },
});

export const list = query({
  args: { paginationOpts: paginationOptsValidator, category: v.optional(category) },
  returns: paginationResultValidator(
    v.object({
      id: v.id("tools"),
      ...toolFields,
      ownerName: v.string(),
      ownerTrusted: v.boolean(),
      available: v.boolean(),
      mine: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const wanted = args.category;
    const live =
      wanted === undefined
        ? ctx.db.query("tools").withIndex("by_removed", (q) => q.eq("removedAt", undefined))
        : ctx.db
            .query("tools")
            .withIndex("by_category", (q) => q.eq("category", wanted).eq("removedAt", undefined));
    const result = await readPage(live, args.paginationOpts);
    const page = [];
    for (const tool of result.page) {
      const owner = await ctx.db.get("users", tool.ownerId);
      page.push({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        // Other people appear by display name only.
        ownerName: owner?.displayName ?? "Neighbor",
        ownerTrusted: owner?.trustedLender ?? false,
        available: await isAvailable(ctx, tool._id),
        mine: tool.ownerId === user._id,
      });
    }
    return { ...result, page };
  },
});

export const listMine = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({ id: v.id("tools"), ...toolFields, available: v.boolean() }),
  ),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const result = await readPage(
      ctx.db
        .query("tools")
        .withIndex("by_owner", (q) => q.eq("ownerId", user._id).eq("removedAt", undefined)),
      args.paginationOpts,
    );
    const page = [];
    for (const tool of result.page) {
      page.push({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        available: await isAvailable(ctx, tool._id),
      });
    }
    return { ...result, page };
  },
});

export const create = mutation({
  args: toolFields,
  returns: v.id("tools"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const text = cleanText(args);
    await rateLimit(ctx, user._id, "tools.create");
    const live = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id).eq("removedAt", undefined))
      .take(MAX_TOOLS_PER_OWNER);
    if (live.length >= MAX_TOOLS_PER_OWNER) fail("LIMIT");
    return await ctx.db.insert("tools", {
      ownerId: user._id,
      ...text,
      category: args.category,
      condition: args.condition,
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  returns: v.null(),
  handler: async (ctx, args) => {
    const tool = await requireOwnTool(ctx, args.toolId);
    await ctx.db.patch("tools", tool._id, {
      ...cleanText(args),
      category: args.category,
      condition: args.condition,
    });
    return null;
  },
});

export const remove = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const tool = await requireOwnTool(ctx, args.toolId);
    await ctx.db.patch("tools", tool._id, { removedAt: Date.now() });
    return null;
  },
});
