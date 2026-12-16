import type { AuthConfig } from "convex/server";
import { env } from "./_generated/server";

// Convex accepts a token only if Clerk signed it and it was issued for Convex.
export default {
  providers: [
    {
      domain: env.CLERK_JWT_ISSUER_DOMAIN,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
