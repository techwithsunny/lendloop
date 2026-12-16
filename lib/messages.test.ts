import { ConvexError } from "convex/values";
import { expect, test } from "vitest";
import { messageFor } from "./messages";

test("a known code gets its sentence; anything else gets the generic one", () => {
  expect(messageFor(new ConvexError({ code: "LIMIT" }))).toMatch(/limit/);
  const generic = "Something went wrong. Please try again.";
  expect(messageFor(new ConvexError({ code: "toString" }))).toBe(generic);
  expect(messageFor(new Error("secret internals"))).toBe(generic);
  expect(messageFor(undefined)).toBe(generic);
});
