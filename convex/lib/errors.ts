import { ConvexError } from "convex/values";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "NOT_FOUND"
  | "INVALID"
  | "CONFLICT"
  | "LIMIT";

// The only way the app says "no" to a caller. The UI maps the code to a sentence.
export function fail(code: ErrorCode): never {
  throw new ConvexError({ code });
}
