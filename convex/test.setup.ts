// Every Convex module, for convex-test: all code in this folder except tests, test helpers and
// type declarations. Vite replaces `import.meta.glob(...)` when the tests run, and only if it is
// written exactly like this. TypeScript doesn't know about it without Vite's type package, hence
// the one expected error.
export const modules: Record<string, () => Promise<unknown>> =
  // @ts-expect-error `glob` is added by Vite
  import.meta.glob(["./**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}", "!./**/*.test.ts", "!./test.*.ts", "!./**/*.d.ts"]);
