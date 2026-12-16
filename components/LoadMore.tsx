"use client";

type Props = { status: string; loadMore: (count: number) => void };

// Shown under every list: nothing is cut off without a way to get the rest.
export function LoadMore({ status, loadMore }: Props) {
  if (status === "LoadingFirstPage") return <p className="muted">Loading…</p>;
  if (status === "Exhausted") return null;
  return (
    <button type="button" disabled={status === "LoadingMore"} onClick={() => loadMore(50)}>
      Load more
    </button>
  );
}
