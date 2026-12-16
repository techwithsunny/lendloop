import { UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import type { ReactNode } from "react";
import { UserGate } from "@/components/UserGate";

// Sends a signed-out visitor to sign-in. This is for convenience only: every Convex function
// checks the caller itself, so skipping this layout would show an empty page, not data.
export default async function AppLayout({ children }: { children: ReactNode }) {
  await auth.protect();
  return (
    <>
      <header style={{ borderBottom: "1px solid var(--line)" }}>
        <main style={{ display: "flex", justifyContent: "space-between", padding: "1rem" }}>
          <strong>LendLoop</strong>
          <UserButton />
        </main>
      </header>
      <UserGate>{children}</UserGate>
    </>
  );
}
