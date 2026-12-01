// In-memory roadmap tables for the roadmap service and /api/v1/roadmap tests.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

// A small in-memory roadmap: select/eq/order/maybeSingle, insert, delete, and
// the vote-count trigger (roadmap_sync_vote_count) applied on vote writes.
export function fakeRoadmapDb(initial: { roadmap_items?: Row[]; roadmap_votes?: Row[] }, opts: { insertError?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    roadmap_items: (initial.roadmap_items ?? []).map((r) => ({ ...r })),
    roadmap_votes: (initial.roadmap_votes ?? []).map((r) => ({ ...r })),
  };
  let seq = 0;
  const recount = (itemId: string) => {
    const item = tables.roadmap_items.find((r) => r.id === itemId);
    if (item) item.vote_count = tables.roadmap_votes.filter((v) => v.item_id === itemId).length;
  };
  const from = (table: string) => {
    const filters: [string, any][] = [];
    let mode: "select" | "delete" | "insert" = "select";
    let order: string | null = null;
    let inserted: Row | null = null;
    const matches = (r: Row) => filters.every(([c, v]) => r[c] === v);
    const run = () => {
      if (mode === "insert") {
        if (opts.insertError) return { data: null, error: { message: "boom" } };
        tables[table].push({ id: `row-${++seq}`, ...inserted });
        if (table === "roadmap_votes") recount(inserted!.item_id);
        return { data: null, error: null };
      }
      if (mode === "delete") {
        const gone = tables[table].filter(matches);
        tables[table] = tables[table].filter((r) => !matches(r));
        if (table === "roadmap_votes") gone.forEach((g) => recount(g.item_id));
        return { data: null, error: null };
      }
      let rows = tables[table].filter(matches);
      if (order) rows = [...rows].sort((a, b) => a[order!] - b[order!]);
      return { data: rows.map((r) => ({ ...r })), error: null };
    };
    const b: any = {
      select: () => b,
      eq: (c: string, v: any) => (filters.push([c, v]), b),
      order: (c: string) => ((order = c), b),
      delete: () => ((mode = "delete"), b),
      insert: (row: Row) => ((mode = "insert"), (inserted = row), b),
      maybeSingle: async () => ({ data: (run().data ?? [])[0] ?? null, error: null }),
      then: (resolve: (v: any) => void) => resolve(run()),
    };
    return b;
  };
  return { client: { from }, rows: (t: string) => tables[t] };
}
