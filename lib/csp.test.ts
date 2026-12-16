import { expect, test } from "vitest";
import { buildCsp, clerkHost, convexSources } from "./csp";

const key = `pk_test_${btoa("calm-owl-12.clerk.accounts.dev$")}`;
const base = { nonce: "abc123", convexUrl: "http://127.0.0.1:3210", clerkPublishableKey: key };

function directive(csp: string, name: string): string[] {
  const found = csp.split("; ").find((d) => d.startsWith(`${name} `));
  return found ? found.split(" ").slice(1) : [];
}

test("scripts: nonce and strict-dynamic, never unsafe-inline, eval only in development", () => {
  const prod = directive(buildCsp({ ...base, dev: false }), "script-src");
  expect(prod).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"]);
  expect(directive(buildCsp({ ...base, dev: true }), "script-src")).toContain("'unsafe-eval'");
});

test("framing, plugins, base and form targets are locked down", () => {
  const csp = buildCsp({ ...base, dev: false });
  expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
  expect(directive(csp, "object-src")).toEqual(["'none'"]);
  expect(directive(csp, "base-uri")).toEqual(["'self'"]);
  expect(directive(csp, "form-action")).toEqual(["'self'"]);
  expect(directive(csp, "default-src")).toEqual(["'self'"]);
});

test("connections go only to this site, Convex (http and ws) and Clerk", () => {
  expect(directive(buildCsp({ ...base, dev: false }), "connect-src")).toEqual([
    "'self'",
    "http://127.0.0.1:3210",
    "ws://127.0.0.1:3210",
    "https://calm-owl-12.clerk.accounts.dev",
    "https://*.protect.clerk.com:*",
  ]);
});

test("the Clerk host comes from the publishable key, and a bad key adds nothing", () => {
  expect(clerkHost(key)).toBe("calm-owl-12.clerk.accounts.dev");
  expect(clerkHost("")).toBeNull();
  expect(clerkHost("pk_test_!!!")).toBeNull();
  // A key that decodes to something that isn't a host must not be able to inject a directive.
  expect(clerkHost(`pk_test_${btoa("evil.example; script-src *$")}`)).toBeNull();
  const csp = buildCsp({ ...base, clerkPublishableKey: undefined, convexUrl: undefined, dev: false });
  expect(directive(csp, "connect-src")).toEqual(["'self'", "https://*.protect.clerk.com:*"]);
});

test("only the origin of the Convex URL is used, so a bad setting can't inject a directive", () => {
  expect(convexSources("https://calm-owl-12.convex.cloud/path?x=1")).toEqual([
    "https://calm-owl-12.convex.cloud",
    "wss://calm-owl-12.convex.cloud",
  ]);
  expect(convexSources("http://127.0.0.1:3210; frame-ancestors *")).toEqual([]);
  expect(convexSources("javascript:alert(1)")).toEqual([]);
  expect(convexSources("https://*")).toEqual([]);
  expect(convexSources("https://*.example.com")).toEqual([]);
  expect(convexSources("")).toEqual([]);
  const csp = buildCsp({ ...base, convexUrl: "http://a.example ; frame-ancestors *", dev: false });
  expect(csp.match(/frame-ancestors/g)).toHaveLength(1);
});
