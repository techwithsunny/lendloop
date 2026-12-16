import { defineApp } from "convex/server";
import { v } from "convex/values";

// Declared here so a deploy fails early when one is missing, and so functions read a typed `env`.
export default defineApp({
  env: {
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
  },
});
