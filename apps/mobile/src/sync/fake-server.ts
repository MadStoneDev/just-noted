// An in-memory stand-in for one account on the server (/api/v1 plus the RLS
// list read), for tests. It behaves like src/lib/notes-service.ts where the
// app depends on it:
//   - save: a CAS on baseVersion; a stale base answers 409 with the current
//     row (a trashed row has deletedAt; trash bumps the version, so a save
//     made before the trash is always stale); a purged row answers 409 with
//     current null; the same text is a no-op success
//   - create: idempotent on the id (a retried create whose first attempt landed)
//   - trash of a missing note: done; fields/restore/purge of one: 404
// `online = false` makes every call fail like a dropped connection.
import type { CombinedNote } from "@justnoted/core";
import type { ApiClient } from "@justnoted/api-client";

type R = Record<string, unknown> & { ok: boolean; status: number };

export class FakeServer {
  online = true;
  notes = new Map<string, CombinedNote>();
  calls: string[] = [];
  private clock = 1000;

  constructor(readonly account: string) {}

  /** Someone else (the web) changes a note. */
  webEdit(id: string, content: string): void {
    const n = this.notes.get(id)!;
    this.notes.set(id, { ...n, content, version: (n.version ?? 1) + 1, updatedAt: ++this.clock });
  }

  webTrash(id: string): void {
    const n = this.notes.get(id)!;
    this.notes.set(id, { ...n, deletedAt: ++this.clock, version: (n.version ?? 1) + 1 });
  }

  seed(n: CombinedNote): void {
    this.notes.set(n.id, { ...n, author: this.account, source: "supabase" });
  }

  live(): CombinedNote[] {
    return [...this.notes.values()].filter((n) => !n.deletedAt);
  }

  byTitle(title: string): CombinedNote | undefined {
    return [...this.notes.values()].find((n) => n.title === title);
  }

  private off(): R {
    return { ok: false, status: 0, error: "Network request failed" };
  }

  async list(): Promise<{ notes: CombinedNote[] } | null> {
    if (!this.online) return null;
    return { notes: this.live().map((n) => ({ ...n })) };
  }

  api(): ApiClient {
    const ok = (extra: object = {}): R => ({ ok: true, status: 200, success: true, ...extra });
    const notFound = (): R => ({ ok: false, status: 404, error: "not_found", body: { success: false, error: "not_found" } });
    const call = async (name: string, fn: () => R): Promise<R> => {
      this.calls.push(name);
      if (!this.online) return this.off();
      return fn();
    };
    return {
      notes: {
        list: async () => call("list", () => ok({ notes: this.live() })),
        get: async (id: string) => call(`get ${id}`, () => (this.notes.has(id) ? ok({ note: this.notes.get(id) }) : notFound())),
        create: async (note: CombinedNote) =>
          call(`create ${note.id}`, () => {
            if (!this.notes.has(note.id)) {
              this.notes.set(note.id, { ...note, author: this.account, source: "supabase", version: 1, deletedAt: null, updatedAt: ++this.clock });
            }
            return ok({ note: this.notes.get(note.id) });
          }),
        save: async (id: string, body: { content: string; baseVersion?: number }) =>
          call(`save ${id}`, () => {
            const cur = this.notes.get(id);
            if (cur && !cur.deletedAt && (cur.content ?? "") === body.content) return ok({ version: cur.version });
            if (cur && !cur.deletedAt && cur.version === body.baseVersion) {
              const version = (cur.version ?? 1) + 1;
              this.notes.set(id, { ...cur, content: body.content, version, updatedAt: ++this.clock });
              return ok({ version });
            }
            return { ok: false, status: 409, error: "conflict", body: { success: false, conflict: true, current: cur ? { ...cur } : null } };
          }),
        fields: async (id: string, patch: Partial<CombinedNote>) =>
          call(`fields ${id}`, () => {
            const cur = this.notes.get(id);
            if (!cur) return notFound();
            this.notes.set(id, { ...cur, ...patch, version: (cur.version ?? 1) + 1 });
            return ok();
          }),
        trash: async (id: string) =>
          call(`trash ${id}`, () => {
            const cur = this.notes.get(id);
            if (cur && !cur.deletedAt) this.notes.set(id, { ...cur, deletedAt: ++this.clock, version: (cur.version ?? 1) + 1 });
            return ok();
          }),
        restore: async (id: string) =>
          call(`restore ${id}`, () => {
            const cur = this.notes.get(id);
            if (!cur) return notFound();
            this.notes.set(id, { ...cur, deletedAt: null, version: (cur.version ?? 1) + 1 });
            return ok();
          }),
        purge: async (id: string) =>
          call(`purge ${id}`, () => {
            if (!this.notes.delete(id)) return notFound();
            return ok();
          }),
        listTrash: async () =>
          call("listTrash", () =>
            ok({
              notes: [...this.notes.values()].filter((n) => n.deletedAt).map((n) => ({ ...n, recoverableUntil: (n.deletedAt ?? 0) + 30 * 86_400_000 })),
              retentionDays: 30,
              graceAnchor: null,
            }),
          ),
      },
    } as unknown as ApiClient;
  }
}
