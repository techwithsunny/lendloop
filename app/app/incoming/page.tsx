"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { RequestList } from "@/components/RequestList";
import { api } from "@/convex/_generated/api";

export default function IncomingPage() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.requests.listIncoming,
    {},
    { initialNumItems: 50 },
  );
  const approve = useMutation(api.requests.approve);
  const decline = useMutation(api.requests.decline);
  const markReturned = useMutation(api.requests.markReturned);
  return (
    <main>
      <h1>Incoming requests</h1>
      <RequestList
        rows={results}
        status={status}
        loadMore={loadMore}
        otherLabel="By"
        empty="Nobody has asked for your tools yet."
        actions={(row, run) => (
          <>
            {row.status === "pending" && (
              <>
                <button type="button" onClick={() => run(approve({ requestId: row.id }))}>
                  Approve
                </button>
                <button type="button" className="quiet" onClick={() => run(decline({ requestId: row.id }))}>
                  Decline
                </button>
              </>
            )}
            {row.status === "approved" && (
              <button type="button" onClick={() => run(markReturned({ requestId: row.id }))}>
                Mark returned
              </button>
            )}
          </>
        )}
      />
    </main>
  );
}
