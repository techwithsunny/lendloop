import type { PaginationOptions } from "convex/server";
import { fail } from "./errors";

const PAGE_SIZE = 50;
const MAX_PAGE_ROWS = 100;

// Reads one page. The caller sends the paging options, so the server bounds them two ways:
// - `numItems` is capped, so a first read is at most 50 rows.
// - A caller can also name where the page ends (`endCursor`; Convex's React client does, to keep
//   pages gap-free while rows are added). Convex then reads that whole range whatever `numItems`
//   says, so a page that comes back with more than 100 rows is refused before the list functions
//   do their per-row lookups.
export async function readPage<Result extends { page: unknown[] }>(
  query: { paginate: (opts: PaginationOptions) => Promise<Result> },
  opts: PaginationOptions,
): Promise<Result> {
  const result = await query.paginate({ ...opts, numItems: Math.min(opts.numItems, PAGE_SIZE) });
  if (result.page.length > MAX_PAGE_ROWS) fail("LIMIT");
  return result;
}
