"use client";

import { useAuth } from "@clerk/nextjs";
import { useConvexAuth, useMutation } from "convex/react";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";

// Signed-in pages need a row in `users`. This makes sure it exists before any of them render, so
// no query can run ahead of it on a first sign-in.
export function UserGate({ children }: { children: ReactNode }) {
  const { userId } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const ensure = useMutation(api.users.ensure);
  // The result is kept with the person it was for, so a second account signing in on the same
  // page waits for its own row and never rides on the first one's.
  const [result, setResult] = useState<{ userId: string; ok: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isAuthenticated || !userId) return;
    let current = true;
    ensure({}).then(
      () => current && setResult({ userId, ok: true }),
      () => current && setResult({ userId, ok: false }),
    );
    return () => {
      current = false;
    };
  }, [isAuthenticated, userId, ensure, attempt]);

  const mine = isAuthenticated && result?.userId === userId ? result : null;
  if (mine && !mine.ok) {
    return (
      <main>
        <p>We couldn&apos;t set up your account.</p>
        <button
          type="button"
          onClick={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </button>
      </main>
    );
  }
  if (!mine) {
    return (
      <main>
        <p className="muted">Loading…</p>
      </main>
    );
  }
  return children;
}
