// In-memory Supabase fake for service and /api/v1 route tests. Unlike a mock it
// really applies the query: eq / neq / in / gte / lte / not(col, "is", null)
// filters, order, limit, count+head, single / maybeSingle, and insert / update
// / delete (with .select() returning the written rows). `fail` makes one
// table+op return a database error.

type Row = Record<string, any>;
type Op = "select" | "insert" | "update" | "delete";

export function tableFake(initial: Record<string, Row[]>, opts: { userId?: string } = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [k, rows] of Object.entries(initial)) tables[k] = rows.map((r) => ({ ...r }));
  const log: { table: string; op: Op; values?: unknown; filters: string[] }[] = [];
  const failures = new Set<string>();
  let seq = 0;

  const from = (table: string) => {
    tables[table] ??= [];
    let op: Op = "select";
    let values: Row | Row[] | null = null;
    let returning = false;
    let head = false;
    let count = false;
    let single: "single" | "maybe" | null = null;
    let limit: number | null = null;
    const order: [string, boolean][] = [];
    const preds: ((r: Row) => boolean)[] = [];
    const desc: string[] = [];
    const filter = (d: string, p: (r: Row) => boolean) => { desc.push(d); preds.push(p); return b; };

    const run = () => {
      log.push({ table, op, values: values ?? undefined, filters: desc });
      if (failures.has(`${table}:${op}`)) return { data: null, count: null, error: { message: "boom", code: "XX000" } };
      const all = tables[table];
      const matches = (r: Row) => preds.every((p) => p(r));
      let rows: Row[];
      if (op === "insert") {
        const now = new Date().toISOString();
        rows = (Array.isArray(values) ? values : [values!]).map((v) => ({
          id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
          created_at: now,
          updated_at: now,
          ...v,
        }));
        all.push(...rows);
      } else if (op === "update") {
        rows = all.filter(matches);
        for (const r of rows) Object.assign(r, values);
      } else if (op === "delete") {
        rows = all.filter(matches);
        tables[table] = all.filter((r) => !matches(r));
      } else {
        rows = all.filter(matches);
        for (const [col, asc] of [...order].reverse()) {
          rows = [...rows].sort((a, z) => (a[col] < z[col] ? -1 : a[col] > z[col] ? 1 : 0) * (asc ? 1 : -1));
        }
        if (limit !== null) rows = rows.slice(0, limit);
      }
      const n = rows.length;
      if (op !== "select" && !returning) return { data: null, count: null, error: null };
      if (head) return { data: null, count: count ? n : null, error: null };
      const copy = rows.map((r) => ({ ...r }));
      if (single) {
        if (n === 1) return { data: copy[0], error: null };
        if (n === 0 && single === "maybe") return { data: null, error: null };
        return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" } };
      }
      return { data: copy, count: count ? n : null, error: null };
    };

    const b: any = {
      select: (_cols?: string, o?: { count?: string; head?: boolean }) => {
        if (op === "select") { head = !!o?.head; count = !!o?.count; } else returning = true;
        return b;
      },
      insert: (v: Row | Row[]) => { op = "insert"; values = v; return b; },
      update: (v: Row) => { op = "update"; values = v; return b; },
      delete: () => { op = "delete"; return b; },
      eq: (c: string, v: unknown) => filter(`${c}=${v}`, (r) => r[c] === v),
      neq: (c: string, v: unknown) => filter(`${c}!=${v}`, (r) => r[c] !== v),
      in: (c: string, vs: unknown[]) => filter(`${c} in`, (r) => vs.includes(r[c])),
      gte: (c: string, v: any) => filter(`${c}>=${v}`, (r) => r[c] >= v),
      lte: (c: string, v: any) => filter(`${c}<=${v}`, (r) => r[c] <= v),
      not: (c: string, o: string, v: unknown) => {
        if (o !== "is" || v !== null) throw new Error(`fake: unsupported not(${o})`);
        return filter(`${c} not null`, (r) => r[c] !== null && r[c] !== undefined);
      },
      order: (c: string, o?: { ascending?: boolean }) => { order.push([c, o?.ascending !== false]); return b; },
      limit: (n: number) => { limit = n; return b; },
      single: async () => { single = "single"; return run(); },
      maybeSingle: async () => { single = "maybe"; return run(); },
      then: (resolve: (v: any) => void, reject?: (e: any) => void) => {
        try { resolve(run()); } catch (e) { reject?.(e); }
      },
    };
    return b;
  };

  const client = {
    from,
    auth: {
      getUser: async () =>
        opts.userId
          ? { data: { user: { id: opts.userId } }, error: null }
          : { data: { user: null }, error: { message: "invalid token" } },
    },
  };

  return {
    client,
    rows: (table: string) => tables[table] ?? [],
    log,
    fail: (table: string, op: Op) => failures.add(`${table}:${op}`),
  };
}
