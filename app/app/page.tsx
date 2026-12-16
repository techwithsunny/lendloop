"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

export default function BoardPage() {
  const me = useQuery(api.users.me, {});
  return (
    <main>
      <h1>The board</h1>
      <p className="muted">{me ? `Signed in as ${me.displayName}.` : "Loading…"}</p>
    </main>
  );
}
