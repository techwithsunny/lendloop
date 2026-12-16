// The Content-Security-Policy, built for one request. Kept as a pure function so it can be tested.

// A Clerk publishable key is "pk_test_" or "pk_live_" followed by base64 of "<frontend API host>$".
export function clerkHost(publishableKey: string): string | null {
  try {
    const host = atob(publishableKey.split("_")[2] ?? "").replace(/\$$/, "");
    return /^[a-z0-9.-]+$/.test(host) && host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

// Convex is reached over HTTP and over a WebSocket on the same host. Only the parsed origin is
// used, so a malformed setting can't add a directive of its own.
export function convexSources(convexUrl: string): string[] {
  if (!URL.canParse(convexUrl)) return [];
  const { protocol, hostname, origin } = new URL(convexUrl);
  if (protocol !== "http:" && protocol !== "https:") return [];
  // A plain host name or IPv4 address only: no `*`, which CSP would read as a wildcard.
  if (!/^[a-z0-9.-]+$/.test(hostname)) return [];
  return [origin, origin.replace(/^http/, "ws")];
}

type Options = {
  nonce: string;
  convexUrl: string | undefined;
  clerkPublishableKey: string | undefined;
  dev: boolean;
};

export function buildCsp({ nonce, convexUrl, clerkPublishableKey, dev }: Options): string {
  const clerk = clerkHost(clerkPublishableKey ?? "");
  const clerkOrigin = clerk ? [`https://${clerk}`] : [];
  const convex = convexSources(convexUrl ?? "");

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // Only scripts carrying this request's nonce run, and what they load. No 'unsafe-inline'.
    // React needs eval in development for its debugging tools, never in production.
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    // Clerk's components inject styles at runtime, so inline styles have to stay allowed.
    "style-src": ["'self'", "'unsafe-inline'"],
    "connect-src": ["'self'", ...convex, ...clerkOrigin, "https://*.protect.clerk.com:*"],
    "img-src": ["'self'", "https://img.clerk.com"],
    "worker-src": ["'self'", "blob:"],
    // Clerk's bot check runs in a Cloudflare frame.
    "frame-src": ["https://challenges.cloudflare.com", "https://*.protect.clerk.com"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}
