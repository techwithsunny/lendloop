"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { LoadMore } from "@/components/LoadMore";
import { ToolForm } from "@/components/ToolForm";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { messageFor } from "@/lib/messages";

export default function ListingsPage() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.tools.listMine,
    {},
    { initialNumItems: 50 },
  );
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);
  const [error, setError] = useState("");

  return (
    <main>
      <h1>My listings</h1>
      <h2>Add a tool</h2>
      <ToolForm submitLabel="Add" onSubmit={create} />
      <h2>Listed</h2>
      {error && <p role="alert">{error}</p>}
      {status === "Exhausted" && results.length === 0 && (
        <p className="muted">You haven&apos;t listed anything yet.</p>
      )}
      <ul className="rows">
        {results.map((tool) => (
          <li key={tool.id}>
            {editing === tool.id ? (
              <ToolForm
                initial={tool}
                submitLabel="Save"
                onSubmit={(fields) => update({ toolId: tool.id, ...fields })}
                onDone={() => setEditing(null)}
              />
            ) : (
              <>
                <strong>{tool.name}</strong> <span className="tag">{tool.category}</span>{" "}
                <span className="tag">{tool.condition}</span>{" "}
                <span className="muted">{tool.available ? "available" : "on loan"}</span>
                <p>{tool.description}</p>
                <div className="actions">
                  <button type="button" className="quiet" onClick={() => setEditing(tool.id)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      setError("");
                      remove({ toolId: tool.id }).catch((e) => setError(messageFor(e)));
                    }}
                  >
                    Remove
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      <LoadMore status={status} loadMore={loadMore} />
    </main>
  );
}
