"use client";

import type { FunctionReturnType } from "convex/server";
import { type ReactNode, useEffect, useState } from "react";
import type { api } from "@/convex/_generated/api";
import { today } from "@/convex/lib/dates";
import { messageFor } from "@/lib/messages";
import { reminderText } from "@/lib/reminderText";
import { LoadMore } from "./LoadMore";

export type RequestRow = FunctionReturnType<typeof api.requests.listMine>["page"][number];

type Props = {
  rows: RequestRow[];
  status: string;
  loadMore: (count: number) => void;
  otherLabel: string;
  empty: string;
  // The buttons for one row. `run` shows the server's answer if the action is refused.
  actions: (row: RequestRow, run: (action: Promise<unknown>) => void) => ReactNode;
};

export function RequestList({ rows, status, loadMore, otherLabel, empty, actions }: Props) {
  const [error, setError] = useState("");
  // "Overdue" depends on the clock, and a query doesn't rerun because time passes. So the badge
  // is worked out here and checked again every minute. It is display only.
  const [day, setDay] = useState(() => today());
  useEffect(() => {
    const timer = setInterval(() => setDay(today()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const run = (action: Promise<unknown>) => {
    setError("");
    action.catch((e) => setError(messageFor(e)));
  };
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {status === "Exhausted" && rows.length === 0 && <p className="muted">{empty}</p>}
      <ul className="rows">
        {rows.map((row) => (
          <li key={row.id}>
            <strong>{row.toolName}</strong> <span className="tag">{row.status}</span>{" "}
            {row.status === "approved" && row.endDate < day && (
              <span className="tag overdue">overdue</span>
            )}
            <p className="muted">
              {otherLabel} {row.otherName} · {row.startDate} to {row.endDate}
              {row.lastReminder && ` · ${reminderText(row.lastReminder, day)}`}
            </p>
            <div className="actions">{actions(row, run)}</div>
          </li>
        ))}
      </ul>
      <LoadMore status={status} loadMore={loadMore} />
    </>
  );
}
