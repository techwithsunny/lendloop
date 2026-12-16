import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

// Two claims in SECURITY.md that are about what the source does not contain. Reading the files
// is the only way to test that.

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.") ? [path] : [];
  });
}

test("the UI never writes HTML itself, and every link, source and style is fixed text", () => {
  const files = [...sourceFiles("app"), ...sourceFiles("components")];
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    expect(text, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|document\.write|eval\(|new Function/);
    // href="..." is fixed text. href={...} could carry what a user typed.
    expect(text, file).not.toMatch(/\b(href|src|style|action|formAction)\s*=\s*\{/);
  }
});

test("the fixed security headers are set, and HSTS only in production", async () => {
  const load = async (mode: string) => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", mode);
    const config = (await import("../next.config")).default;
    const [rule] = await config.headers!();
    vi.unstubAllEnvs();
    return { rule, config, headers: Object.fromEntries(rule.headers.map((h) => [h.key, h.value])) };
  };
  const production = await load("production");
  expect(production.rule.source).toBe("/(.*)");
  expect(production.config.poweredByHeader).toBe(false);
  expect(production.headers).toEqual({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  });
  expect(Object.keys((await load("development")).headers)).not.toContain("Strict-Transport-Security");
});

test("the n8n error handler says where a run failed and never repeats the error's text", () => {
  const workflow = JSON.parse(readFileSync("n8n/workflows/error-handler.json", "utf8"));
  const code: string = workflow.nodes.find((n: { name: string }) => n.name === "Record the failure").parameters.jsCode;
  // Runs the node's code the way n8n does: `$input` in, items out, one line logged.
  const run = (json: unknown) => {
    const logged: string[] = [];
    const out = new Function("$input", "console", code)(
      { first: () => ({ json }) },
      { log: (...parts: unknown[]) => logged.push(parts.join(" ")) },
    );
    return JSON.stringify([out, logged]);
  };
  const failed = run({
    workflow: { id: "w1", name: "Reminders" },
    execution: { id: "42", lastNodeExecuted: "Fetch", error: { message: "SECRET-TEXT", stack: "SECRET-TEXT" }, url: "u" },
  });
  expect(failed).toContain('Workflow \\"Reminders\\" failed at node \\"Fetch\\" (execution 42)');
  expect(failed).not.toContain("SECRET-TEXT");
  // A workflow that fails before it starts has no execution at all.
  const neverStarted = run({ workflow: { name: "Reminders" }, trigger: { error: { message: "SECRET-TEXT" } } });
  expect(neverStarted).toContain("unknown");
  expect(neverStarted).not.toMatch(/SECRET-TEXT|undefined/);
});
