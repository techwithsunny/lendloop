import { UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { UserGate } from "@/components/UserGate";

// Sends a signed-out visitor to sign-in. This is for convenience only: every Convex function
// checks the caller itself, so skipping this layout would show an empty page, not data.
export default async function AppLayout({ children }: { children: ReactNode }) {
  await auth.protect();
  return (
    <>
      <header className="bar">
        <nav>
          <strong>LendLoop</strong>
          <Link href="/app">Board</Link>
          <Link href="/app/listings">My listings</Link>
          <Link href="/app/requests">My requests</Link>
          <Link href="/app/incoming">Incoming</Link>
        </nav>
        <UserButton />
      </header>
      <UserGate>{children}</UserGate>
    </>
  );
}
