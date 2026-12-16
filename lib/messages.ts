import { ConvexError } from "convex/values";

// The sentence shown for each error code the server sends. Anything else gets the last line, so
// a raw error message never reaches the page.
const SENTENCES: Record<string, string> = {
  UNAUTHENTICATED: "Please sign in again.",
  NOT_FOUND: "That isn't there any more.",
  INVALID: "Please check what you entered.",
  CONFLICT: "That changed while you were looking at it. Refresh and try again.",
  LIMIT: "You've hit a limit. Wait a minute, or remove something first.",
};

export function messageFor(error: unknown): string {
  const code = error instanceof ConvexError ? (error.data as { code?: string }).code : undefined;
  // hasOwn, so a code like "toString" can't pick something off the object's prototype.
  return code !== undefined && Object.hasOwn(SENTENCES, code)
    ? SENTENCES[code]
    : "Something went wrong. Please try again.";
}
