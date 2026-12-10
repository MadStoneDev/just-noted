import { describe, it, expect } from "vitest";
import { DEMO_MARK, SAMPLE, seedReviewAccount } from "./review-seed.mjs";

// In-memory stand-in for the service-role client: enough of auth.admin and
// the PostgREST builder for the seed (eq / in filters, insert().select()).
function fakeSvc(users = []) {
  const tables = { notes: [], notebooks: [], tags: [], note_tags: [], subscriptions: [], subscription_sources: [], collections_notes: [] };
  let seq = 0;
  const id = () => `id-${++seq}`;
  const from = (name) => {
    const t = tables[name];
    const filters = [];
    let op = "select";
    let payload;
    const match = (r) => filters.every(([k, v, inList]) => (inList ? v.includes(r[k]) : r[k] === v));
    const b = {
      select() {
        if (op === "select") op = "select";
        return b;
      },
      delete() {
        op = "delete";
        return b;
      },
      insert(p) {
        op = "insert";
        payload = (Array.isArray(p) ? p : [p]).map((r) => ({ id: r.id ?? id(), ...r }));
        return b;
      },
      eq(k, v) {
        filters.push([k, v, false]);
        return b;
      },
      in(k, v) {
        filters.push([k, v, true]);
        return b;
      },
      single() {
        return run().then((r) => ({ ...r, data: r.data[0] }));
      },
      then(res, rej) {
        return run().then(res, rej);
      },
    };
    const run = async () => {
      if (op === "delete") {
        tables[name] = t.filter((r) => !match(r));
        return { data: null, error: null };
      }
      if (op === "insert") {
        t.push(...payload);
        return { data: payload, error: null };
      }
      return { data: t.filter(match), error: null };
    };
    return b;
  };
  return {
    tables,
    users,
    from: (n) => from(n),
    auth: {
      admin: {
        listUsers: async () => ({ data: { users }, error: null }),
        createUser: async ({ email, app_metadata }) => {
          const u = { id: id(), email, app_metadata };
          users.push(u);
          return { data: { user: u }, error: null };
        },
        updateUserById: async (uid, { app_metadata }) => {
          users.find((u) => u.id === uid).app_metadata = app_metadata;
          return { data: {}, error: null };
        },
      },
    },
  };
}

describe("seedReviewAccount", () => {
  it("creates the marked demo account with the sample content on the Draft plan", async () => {
    const svc = fakeSvc();
    const r = await seedReviewAccount(svc, " Reviewer@JustNoted.app ");
    expect(r.created).toBe(true);
    expect(svc.users[0]).toMatchObject({ email: "reviewer@justnoted.app", app_metadata: { [DEMO_MARK]: true } });
    expect(svc.tables.notes).toHaveLength(3);
    expect(svc.tables.notebooks).toHaveLength(1);
    expect(svc.tables.tags).toHaveLength(1);
    expect(svc.tables.note_tags).toHaveLength(1);
    const contents = svc.tables.notes.map((n) => n.content);
    expect(contents.some((c) => /^- \[ \] /m.test(c) && /^- \[x\] /m.test(c))).toBe(true); // task list
    expect(contents.some((c) => /^# /m.test(c) && /^## /m.test(c))).toBe(true); // headings
    expect(svc.tables.notes.every((n) => n.content_format === "markdown" && n.author === r.userId)).toBe(true);
    expect(svc.tables.notes.filter((n) => n.notebook_id === r.notebookId)).toHaveLength(1);
    expect(svc.tables.subscriptions).toHaveLength(0);
  });

  it("re-running resets: edits, extra notes, notebooks, tags and a sandbox purchase are replaced", async () => {
    const svc = fakeSvc();
    const first = await seedReviewAccount(svc, "reviewer@justnoted.app");
    svc.tables.notes[0].content = "scribbled over by the reviewer";
    svc.tables.notes.push({ id: "extra", author: first.userId, title: "new", content: "x" });
    svc.tables.notebooks.push({ id: "nb2", owner: first.userId, name: "Another" });
    svc.tables.tags.push({ id: "t2", owner: first.userId, name: "todo" });
    svc.tables.subscription_sources.push({ user_id: first.userId, source: "play", tier: "scribe" });
    svc.tables.subscriptions.push({ user_id: first.userId, tier: "scribe" });
    // Someone else's content is untouched.
    svc.tables.notes.push({ id: "theirs", author: "someone-else", title: "keep", content: "keep" });

    const second = await seedReviewAccount(svc, "reviewer@justnoted.app");
    expect(second.created).toBe(false);
    expect(second.userId).toBe(first.userId);
    const mine = svc.tables.notes.filter((n) => n.author === first.userId);
    expect(mine.map((n) => n.title).sort()).toEqual(SAMPLE.notes.map((n) => n.title).sort());
    expect(mine.some((n) => n.content.includes("scribbled"))).toBe(false);
    expect(svc.tables.notebooks.filter((n) => n.owner === first.userId)).toHaveLength(1);
    expect(svc.tables.tags.filter((t) => t.owner === first.userId)).toHaveLength(1);
    expect(svc.tables.subscription_sources).toHaveLength(0);
    expect(svc.tables.subscriptions).toHaveLength(0);
    expect(svc.tables.notes.find((n) => n.id === "theirs")).toBeTruthy();
  });

  it("refuses to reset an existing account it didn't create, unless adopted", async () => {
    const svc = fakeSvc([{ id: "real", email: "person@example.com", app_metadata: {} }]);
    svc.tables.notes.push({ id: "n1", author: "real", title: "precious", content: "x" });
    await expect(seedReviewAccount(svc, "person@example.com")).rejects.toThrow(/not a review demo account/);
    expect(svc.tables.notes).toHaveLength(1);

    await seedReviewAccount(svc, "person@example.com", { adopt: true });
    expect(svc.users[0].app_metadata[DEMO_MARK]).toBe(true);
    expect(svc.tables.notes.map((n) => n.title)).not.toContain("precious");
  });

  it("rejects something that isn't an email address", async () => {
    await expect(seedReviewAccount(fakeSvc(), "nope")).rejects.toThrow(/Not an email/);
  });
});
