"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";

// Shows the Admin link to admins. Hiding it is tidiness, not security: the admin functions
// refuse everyone else whatever the page shows.
export function AdminLink() {
  const me = useQuery(api.users.me, {});
  return me?.role === "admin" ? <Link href="/app/admin">Admin</Link> : null;
}
