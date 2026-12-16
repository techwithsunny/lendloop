import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["convex/**/*.test.ts", "lib/**/*.test.ts", "scripts/**/*.test.ts"],
    // Convex functions run in a V8 isolate without Node APIs; this environment matches that.
    environment: "edge-runtime",
  },
});
