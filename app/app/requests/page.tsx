"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { RequestList } from "@/components/RequestList";
import { api } from "@/convex/_generated/api";

export default function MyRequestsPage() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.requests.listMine,
    {},
    { initialNumItems: 50 },
  );
  const cancel = useMutation(api.requests.cancel);
  return (
    <main>
      <h1>My requests</h1>
      <RequestList
        rows={results}
        status={status}
        loadMore={loadMore}
        otherLabel="From"
        empty="You haven't asked to borrow anything yet."
        actions={(row, run) =>
          row.status === "pending" && (
            <button type="button" className="quiet" onClick={() => run(cancel({ requestId: row.id }))}>
              Cancel
            </button>
          )
        }
      />
    </main>
  );
}
