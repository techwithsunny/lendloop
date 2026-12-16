import { Show, SignInButton } from "@clerk/nextjs";
import Link from "next/link";
import { PublicTools } from "@/components/PublicTools";

export default function HomePage() {
  return (
    <main>
      <h1>LendLoop</h1>
      <p className="muted">Borrow what you need. Lend what you don&apos;t.</p>
      <Show when="signed-out">
        <SignInButton>
          <button type="button">Sign in to lend or borrow</button>
        </SignInButton>
      </Show>
      <Show when="signed-in">
        <Link className="button" href="/app">
          Go to the board
        </Link>
      </Show>
      <PublicTools />
    </main>
  );
}
