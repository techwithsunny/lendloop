"use client";

import { type FormEvent, useState } from "react";
import { CATEGORIES, CONDITIONS } from "@/convex/schema";
import { messageFor } from "@/lib/messages";

export type ToolFields = {
  name: string;
  category: (typeof CATEGORIES)[number];
  condition: (typeof CONDITIONS)[number];
  description: string;
};

type Props = {
  initial?: ToolFields;
  submitLabel: string;
  onSubmit: (fields: ToolFields) => Promise<unknown>;
  onDone?: () => void;
};

const EMPTY: ToolFields = { name: "", category: "other", condition: "good", description: "" };

// Used to add a tool and to edit one. The limits here are a convenience; the server checks them.
export function ToolForm({ initial = EMPTY, submitLabel, onSubmit, onDone }: Props) {
  // Copy the four fields by name. `initial` may be a whole list row with an id on it, and the
  // server refuses any argument it doesn't expect.
  const [fields, setFields] = useState<ToolFields>({
    name: initial.name,
    category: initial.category,
    condition: initial.condition,
    description: initial.description,
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSubmit(fields);
      if (onDone) onDone();
      else setFields(EMPTY);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        Name
        <input
          required
          maxLength={80}
          value={fields.name}
          onChange={(e) => setFields({ ...fields, name: e.target.value })}
        />
      </label>
      <label>
        Category
        <select
          value={fields.category}
          onChange={(e) => setFields({ ...fields, category: e.target.value as ToolFields["category"] })}
        >
          {CATEGORIES.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <label>
        Condition
        <select
          value={fields.condition}
          onChange={(e) => setFields({ ...fields, condition: e.target.value as ToolFields["condition"] })}
        >
          {CONDITIONS.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <label>
        Description
        <textarea
          maxLength={500}
          rows={3}
          value={fields.description}
          onChange={(e) => setFields({ ...fields, description: e.target.value })}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {submitLabel}
        </button>
        {onDone && (
          <button type="button" className="quiet" onClick={onDone}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
