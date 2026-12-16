"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { useState } from "react";
import { LoadMore } from "@/components/LoadMore";
import { RequestTool } from "@/components/RequestTool";
import { api } from "@/convex/_generated/api";
import { CATEGORIES } from "@/convex/schema";
import { messageFor } from "@/lib/messages";

type Category = (typeof CATEGORIES)[number];

export default function BoardPage() {
  const [category, setCategory] = useState<Category | "">("");
  const { results, status, loadMore } = usePaginatedQuery(
    api.tools.list,
    category ? { category } : {},
    { initialNumItems: 50 },
  );
  const me = useQuery(api.users.me, {});
  const removeTool = useMutation(api.admin.removeTool);
  const [error, setError] = useState("");
  return (
    <main>
      <h1>The board</h1>
      {error && <p role="alert">{error}</p>}
      <label>
        Category{" "}
        <select value={category} onChange={(e) => setCategory(e.target.value as Category | "")}>
          <option value="">All</option>
          {CATEGORIES.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      {status === "Exhausted" && results.length === 0 && (
        <p className="muted">Nothing here yet.</p>
      )}
      <ul className="rows">
        {results.map((tool) => (
          <li key={tool.id}>
            <strong>{tool.name}</strong> <span className="tag">{tool.category}</span>{" "}
            <span className="tag">{tool.condition}</span>{" "}
            <span className="muted">{tool.available ? "available" : "on loan"}</span>
            <p>{tool.description}</p>
            <p className="muted">
              {/* The badge is its own element and comes before the name. A display name can't
                  put words there, by eye or in a screen reader. */}
              {tool.ownerTrusted && <span className="tag trusted">Trusted lender</span>}{" "}
              {tool.mine ? "Yours" : `From ${tool.ownerName}`}
            </p>
            {tool.available && !tool.mine && <RequestTool toolId={tool.id} />}
            {me?.role === "admin" && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setError("");
                  removeTool({ toolId: tool.id }).catch((e) => setError(messageFor(e)));
                }}
              >
                Remove listing (admin)
              </button>
            )}
          </li>
        ))}
      </ul>
      <LoadMore status={status} loadMore={loadMore} />
    </main>
  );
}
