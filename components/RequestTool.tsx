"use client";

import { useMutation } from "convex/react";
import { type FormEvent, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { messageFor } from "@/lib/messages";

// Asks to borrow one tool for a range of days. The date rules are checked on the server.
export function RequestTool({ toolId }: { toolId: Id<"tools"> }) {
  const create = useMutation(api.requests.create);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [note, setNote] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await create({ toolId, startDate, endDate });
      setNote("Request sent.");
    } catch (e) {
      setNote(messageFor(e));
    }
  }

  return (
    <form className="actions" onSubmit={submit}>
      <label>
        From <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </label>
      <label>
        To <input type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} />
      </label>
      <button type="submit">Request</button>
      {note && <span role="status">{note}</span>}
    </form>
  );
}
