import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEMO_MARK, SAMPLE, SHOWCASE, maskEmail, pickReviewAccounts, seedReviewAccount, seedShowcase } from "./review-seed.mjs";

// In-memory stand-in for the service-role client: enough of auth.admin and
// the PostgREST builder for the seed (eq / in filters, insert().select()).
function fakeSvc(users = []) {
  const tables = { notes: [], notebooks: [], tags: [], note_tags: [], subscriptions: [], subscription_sources: [], collections_notes: [], shared_notes: [], shared_notes_readers: [], shared_notes_analytics: [], authors: [], note_chat_messages: [] };
  let seq = 0;
  const id = () => `id-${++seq}`;
  const from = (name) => {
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
      update(p) {
        op = "update";
        payload = p;
        return b;
      },
      maybeSingle() {
        return run().then((r) => ({ ...r, data: r.data?.[0] ?? null }));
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
        tables[name] = tables[name].filter((r) => !match(r));
        return { data: null, error: null };
      }
      if (op === "update") {
        for (const r of tables[name]) if (match(r)) Object.assign(r, payload);
        return { data: null, error: null };
      }
      if (op === "insert") {
        tables[name].push(...payload);
        return { data: payload, error: null };
      }
      return { data: tables[name].filter(match), error: null };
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
          tables.authors.push({ id: u.id, username: `user${u.id}` });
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

describe("sample notes", () => {
  // The app and the web show the title above the body: a body that opens
  // with the title as a heading shows it twice.
  it("no note's body starts with its own title", () => {
    const all = [...SAMPLE.notes, ...SHOWCASE.notes, SHOWCASE.shared];
    for (const n of all) {
      const first = n.content.split("\n").find((l) => l.trim() !== "") ?? "";
      expect(first.replace(/^#+\s*/, "").trim(), n.title).not.toBe(n.title);
    }
  });
});

describe("--review-accounts", () => {
  it("picks the +partner address and the same address without it", () => {
    expect(pickReviewAccounts(" Rev@x.test , other@y.test, rev+partner@x.test ")).toEqual({ main: "rev@x.test", partner: "rev+partner@x.test" });
    expect(pickReviewAccounts("rev+partner@x.test, else@x.test")).toBeNull();
    expect(pickReviewAccounts("")).toBeNull();
  });

  it("masks addresses", () => {
    expect(maskEmail("review@justnoted.app")).toBe("re…@justnoted.app");
    expect(maskEmail("review+partner@justnoted.app")).toBe("re…+partner@justnoted.app");
  });

  it("the script's dry run takes both from the env file and prints neither in full", () => {
    const dir = mkdtempSync(join(tmpdir(), "seed-"));
    const env = join(dir, ".env");
    writeFileSync(env, "NEXT_PUBLIC_SUPABASE_URL=https://db.example.test\r\nSUPABASE_SERVICE_ROLE_KEY=not-a-real-key\r\nREVIEW_LOGIN_EMAILS=secretname@x.test,secretname+partner@x.test\r\n");
    const out = execFileSync(process.execPath, ["scripts/seed-review-account.mjs", "--showcase", "--review-accounts", "--env-file", env], {
      encoding: "utf8",
      env: { PATH: process.env.PATH },
    });
    expect(out).toContain("Supabase: db.example.test");
    expect(out).toContain("Account:  se…@x.test");
    expect(out).toContain("Partner:  se…+partner@x.test");
    expect(out).toContain("Dry run.");
    expect(out).not.toContain("secretname");
    expect(out).not.toContain("not-a-real-key");
  });
});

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
    expect(contents.some((c) => /^## /m.test(c))).toBe(true); // headings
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

describe("seedShowcase (store screenshots)", () => {
  it("fills the main account and shares the partner's note with it, with chat", async () => {
    const svc = fakeSvc();
    const r = await seedShowcase(svc, "demo@justnoted.app", "demo-partner@justnoted.app");
    const mine = svc.tables.notes.filter((n) => n.author === r.userId);
    expect(mine.length).toBeGreaterThanOrEqual(5);
    expect(mine.length).toBeLessThanOrEqual(6);
    expect(svc.tables.notebooks.filter((n) => n.owner === r.userId)).toHaveLength(2);
    expect(svc.tables.notebooks.map((n) => n.cover_type).sort()).toEqual(["gradient", "photo"]);
    expect(svc.tables.notebooks.every((n) => n.cover_value)).toBe(true);
    expect(svc.tables.tags.filter((t) => t.owner === r.userId).length).toBeGreaterThanOrEqual(3);
    expect(mine.some((n) => /^- \[ \] /m.test(n.content))).toBe(true);
    expect(svc.tables.note_tags.length).toBeGreaterThan(0);

    const shared = svc.tables.notes.find((n) => n.id === r.sharedNoteId);
    expect(shared.author).toBe(r.partnerId);
    const share = svc.tables.shared_notes.find((x) => x.note_id === r.sharedNoteId);
    expect(svc.tables.shared_notes_readers).toEqual([expect.objectContaining({ shared_note: share.id, reader_id: r.userId, role: "edit" })]);
    const chat = svc.tables.note_chat_messages.filter((m) => m.note_id === r.sharedNoteId);
    expect(chat).toHaveLength(SHOWCASE.shared.chat.length);
    expect(new Set(chat.map((m) => m.author_id))).toEqual(new Set([r.userId, r.partnerId]));

    // Main on Draft, partner on Scribe (the owner's plan allows editing together).
    expect(svc.tables.subscriptions.filter((x) => x.user_id === r.userId)).toHaveLength(0);
    expect(svc.tables.subscriptions.find((x) => x.user_id === r.partnerId)).toMatchObject({ tier: "scribe", plan_source: "manual" });
    expect(svc.tables.authors.find((a) => a.id === r.userId).username).toBe(SHOWCASE.usernames.main);
  });

  it("re-running resets both accounts (no duplicate shares, readers or chat)", async () => {
    const svc = fakeSvc();
    await seedShowcase(svc, "demo@justnoted.app", "demo-partner@justnoted.app");
    const r = await seedShowcase(svc, "demo@justnoted.app", "demo-partner@justnoted.app");
    expect(svc.tables.shared_notes).toHaveLength(1);
    expect(svc.tables.shared_notes_readers).toHaveLength(1);
    expect(svc.tables.notes.filter((n) => n.author === r.userId)).toHaveLength(SHOWCASE.notes.length);
    expect(svc.tables.notes.filter((n) => n.author === r.partnerId)).toHaveLength(1);
    expect(svc.tables.subscription_sources).toHaveLength(1);
  });

  it("refuses the same address twice, and a partner that isn't a demo account", async () => {
    await expect(seedShowcase(fakeSvc(), "a@x.co", "A@x.co")).rejects.toThrow(/different address/);
    const svc = fakeSvc([{ id: "real", email: "friend@example.com", app_metadata: {} }]);
    await expect(seedShowcase(svc, "demo@justnoted.app", "friend@example.com")).rejects.toThrow(/not a review demo account/);
  });
});
