"use client";

import { usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { LoadMore } from "@/components/LoadMore";
import { RequestTool } from "@/components/RequestTool";
import { api } from "@/convex/_generated/api";
import { CATEGORIES } from "@/convex/schema";

type Category = (typeof CATEGORIES)[number];

export default function BoardPage() {
  const [category, setCategory] = useState<Category | "">("");
  const { results, status, loadMore } = usePaginatedQuery(
    api.tools.list,
    category ? { category } : {},
    { initialNumItems: 50 },
  );
  return (
    <main>
      <h1>The board</h1>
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
              {tool.mine ? "Yours" : `From ${tool.ownerName}`}
              {tool.ownerTrusted && " · trusted lender"}
            </p>
            {tool.available && !tool.mine && <RequestTool toolId={tool.id} />}
          </li>
        ))}
      </ul>
      <LoadMore status={status} loadMore={loadMore} />
    </main>
  );
}
