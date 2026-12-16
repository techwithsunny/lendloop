import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { buildCsp } from "./lib/csp";

// Next.js 16 calls this file "proxy" (it was "middleware"). It runs before every page request.
// It does two things: lets Clerk read the session, and sets the Content-Security-Policy with a
// fresh nonce. It does not decide who may see what. That happens in Convex.
export default clerkMiddleware((_auth, request) => {
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp({
    nonce,
    convexUrl: process.env.NEXT_PUBLIC_CONVEX_URL,
    clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
    dev: process.env.NODE_ENV !== "production",
  });

  // On the request, so Next.js and Clerk put the nonce on the scripts they render.
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);

  // On the response, so the browser enforces it.
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
});

export const config = {
  matcher: [
    // Everything except Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/__clerk/(.*)",
  ],
};
