// HMAC-SHA256 over the exact bytes of a request body, as lowercase hex. Used in both directions:
// Convex signs what it sends to n8n, and checks what n8n sends back.

const encoder = new TextEncoder();
const MAX_SKEW_SECONDS = 300;

function importKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function sign(secret: string, body: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", await importKey(secret), encoder.encode(body));
  return Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// `crypto.subtle.verify` compares in constant time, so the answer doesn't leak how many
// characters of a guess were right.
export async function verify(secret: string, body: string, signature: string): Promise<boolean> {
  if (secret === "" || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const mac = Uint8Array.from(signature.match(/../g) ?? [], (hex) => parseInt(hex, 16));
  return await crypto.subtle.verify("HMAC", await importKey(secret), mac, encoder.encode(body));
}

// `sentAt` is Unix seconds, inside the signed body. Five minutes either way allows for clock
// drift and limits how long a captured request can be replayed.
export function isFresh(sentAt: unknown, now: number = Date.now()): boolean {
  return (
    typeof sentAt === "number" &&
    Number.isFinite(sentAt) &&
    Math.abs(now / 1000 - sentAt) <= MAX_SKEW_SECONDS
  );
}
