import { defineApp } from "convex/server";
import { v } from "convex/values";

// Declared here so a deploy fails early when one is missing, and so functions read a typed `env`.
export default defineApp({
  env: {
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // Optional so the app runs without n8n. Without them, events wait and nothing is sent.
    N8N_WEBHOOK_URL: v.optional(v.string()),
    N8N_WEBHOOK_SECRET: v.optional(v.string()),
    // Checks what n8n sends back. A different secret from the one above, so leaking one
    // direction doesn't open the other. Unset: every call to the two endpoints is refused.
    CONVEX_INBOUND_SECRET: v.optional(v.string()),
  },
});
