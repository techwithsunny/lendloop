"use client";

import { usePaginatedQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { LoadMore } from "./LoadMore";

// What a signed-out visitor sees. The server sends name and category and nothing else.
export function PublicTools() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.tools.listPublic,
    {},
    { initialNumItems: 50 },
  );
  return (
    <section>
      <h2>Available now</h2>
      {status === "Exhausted" && results.length === 0 && (
        <p className="muted">Nothing is listed yet.</p>
      )}
      <ul className="rows">
        {results.map((tool, index) => (
          <li key={index}>
            {tool.name} <span className="tag">{tool.category}</span>
          </li>
        ))}
      </ul>
      <LoadMore status={status} loadMore={loadMore} />
    </section>
  );
}
