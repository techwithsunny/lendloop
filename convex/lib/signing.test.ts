import { expect, test } from "vitest";
import { isFresh, sign, verify } from "./signing";

// A fixed example. The expected value was produced outside this code:
//   printf '%s' '<BODY>' | openssl dgst -sha256 -hmac 'test-key-not-a-secret'
// The README's curl commands use the same one, so n8n is held to the same bytes.
const KEY = "test-key-not-a-secret";
const BODY = '{"sentAt":1797400000,"loanId":"abc","day":"2026-12-16","status":"sent"}';
const EXPECTED = "5e5af7f83ca971ba96d61bc2bdd917f9a8ed8f51b9610cf48a99572a1b74371c";

test("sign matches openssl for the fixed example", async () => {
  expect(await sign(KEY, BODY)).toBe(EXPECTED);
});

test("verify accepts the right signature and nothing else", async () => {
  expect(await verify(KEY, BODY, EXPECTED)).toBe(true);
  expect(await verify(KEY, BODY.replace("sent", "failed"), EXPECTED)).toBe(false); // body changed
  expect(await verify(KEY, `${BODY} `, EXPECTED)).toBe(false); // one extra byte
  expect(await verify("another-key", BODY, EXPECTED)).toBe(false);
  expect(await verify(KEY, BODY, EXPECTED.replace(/.$/, "0"))).toBe(false);
  expect(await verify(KEY, BODY, EXPECTED.toUpperCase())).toBe(false);
  expect(await verify(KEY, BODY, EXPECTED.slice(0, 62))).toBe(false);
  expect(await verify(KEY, BODY, "")).toBe(false);
  // An empty secret must never verify, even for a signature made with an empty secret.
  expect(await verify("", BODY, await sign("x", BODY))).toBe(false);
});

test("a timestamp is fresh within 300 seconds either way", () => {
  const now = 1_797_400_000_000;
  for (const offset of [0, 300, -300]) expect(isFresh(1_797_400_000 + offset, now)).toBe(true);
  for (const offset of [301, -301, 86_400]) expect(isFresh(1_797_400_000 + offset, now)).toBe(false);
  for (const bad of ["1797400000", null, undefined, NaN, Infinity, {}]) {
    expect(isFresh(bad, now)).toBe(false);
  }
});
