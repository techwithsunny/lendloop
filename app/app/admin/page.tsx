"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { notFound } from "next/navigation";
import { useState } from "react";
import { LoadMore } from "@/components/LoadMore";
import { api } from "@/convex/_generated/api";
import { messageFor } from "@/lib/messages";
import { today } from "@/convex/lib/dates";
import { reminderText } from "@/lib/reminderText";

export default function AdminPage() {
  const me = useQuery(api.users.me, {});
  if (me === undefined) return null;
  // Same answer a missing page gives. The data is protected in Convex either way.
  if (me.role !== "admin") notFound();
  return (
    <main>
      <h1>Admin</h1>
      <Users />
      <Loans />
      <FailedDeliveries />
    </main>
  );
}

function Users() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.listUsers,
    {},
    { initialNumItems: 50 },
  );
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const [error, setError] = useState("");
  return (
    <section>
      <h2>People</h2>
      {error && <p role="alert">{error}</p>}
      <ul className="rows">
        {results.map((user) => (
          <li key={user.id}>
            <label>
              <input
                type="checkbox"
                checked={user.trustedLender}
                onChange={(e) => {
                  setError("");
                  setTrusted({ userId: user.id, trusted: e.target.checked }).catch((err) =>
                    setError(messageFor(err)),
                  );
                }}
              />{" "}
              Trusted lender: {user.displayName} <span className="tag">{user.role}</span>
            </label>
            {/* Two people can share a name. The id tells them apart. */}
            <p className="muted">
              <code>{user.id}</code>
            </p>
          </li>
        ))}
      </ul>
      <LoadMore status={status} loadMore={loadMore} />
    </section>
  );
}

function Loans() {
  const [loanStatus, setLoanStatus] = useState<"approved" | "returned">("approved");
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.listLoans,
    { status: loanStatus },
    { initialNumItems: 50 },
  );
  return (
    <section>
      <h2>Loans</h2>
      <label>
        Show{" "}
        <select value={loanStatus} onChange={(e) => setLoanStatus(e.target.value as typeof loanStatus)}>
          <option value="approved">out now</option>
          <option value="returned">returned</option>
        </select>
      </label>
      {status === "Exhausted" && results.length === 0 && <p className="muted">None.</p>}
      <ul className="rows">
        {results.map((loan) => (
          <li key={loan.id}>
            <strong>{loan.toolName}</strong>
            <p className="muted">
              {loan.ownerName} to {loan.borrowerName} · {loan.startDate} to {loan.endDate}
              {loan.lastReminder && ` · ${reminderText(loan.lastReminder, today())}`}
            </p>
          </li>
        ))}
      </ul>
      <LoadMore status={status} loadMore={loadMore} />
    </section>
  );
}

// Notifications that n8n never acknowledged after five tries.
function FailedDeliveries() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.listFailedDeliveries,
    {},
    { initialNumItems: 50 },
  );
  return (
    <section>
      <h2>Notifications that failed</h2>
      {status === "Exhausted" && results.length === 0 && <p className="muted">None.</p>}
      <ul className="rows">
        {results.map((event) => (
          <li key={event.id}>
            <strong>{event.type}</strong> for {event.toolName}
            <p className="muted">
              {event.attempts} attempts · last error: {event.lastError}
            </p>
          </li>
        ))}
      </ul>
      <LoadMore status={status} loadMore={loadMore} />
    </section>
  );
}
