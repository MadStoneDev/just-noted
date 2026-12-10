// The store-review demo account: sample content and the reset, over the
// Supabase HTTP APIs (Admin API + PostgREST with the service-role key). No
// database connection string. Used by scripts/seed-review-account.mjs and by
// the E2E spec that runs it against the local stack.
//
// The account is marked app_metadata.review_demo = true when this creates it.
// A reset deletes the account's notes, notebooks and tags, so an existing
// account WITHOUT that mark is refused (a typo must never wipe a real
// person's notes) unless `adopt` is passed.

export const DEMO_MARK = "review_demo";

export const SAMPLE = {
  notebook: { name: "Getting started", colour: "violet", description: "A few notes to look around with." },
  tag: { name: "ideas", color: "#6366f1" },
  notes: [
    {
      key: "welcome",
      title: "Welcome to JustNoted",
      inNotebook: true,
      tagged: false,
      content: [
        "# Welcome to JustNoted",
        "",
        "JustNoted is a calm place to write. Notes save as you type and sync to your other devices.",
        "",
        "## Organise",
        "",
        "Group notes into **notebooks** and label them with **tags**. This note is in the *Getting started* notebook.",
        "",
        "## Share",
        "",
        "Share any note with a link, or invite someone to edit it with you.",
        "",
        "### Plans",
        "",
        "Draft is free. Scribe adds more notes, notebooks and editing together.",
      ].join("\n"),
    },
    {
      key: "tasks",
      title: "Weekend to-do",
      inNotebook: false,
      tagged: false,
      content: [
        "Things to get done before Monday:",
        "",
        "- [x] Water the plants",
        "- [ ] Buy groceries",
        "- [ ] Call Sam about the trip",
        "- [ ] Finish chapter 3",
      ].join("\n"),
    },
    {
      key: "ideas",
      title: "Story ideas",
      inNotebook: false,
      tagged: true,
      content: [
        "A lighthouse keeper who receives letters from the future.",
        "",
        "Two neighbours who only talk through notes left on the shared fence.",
        "",
        "A map that redraws itself every night.",
      ].join("\n"),
    },
  ],
};

function check(res, what) {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

const MISSING_TABLE = new Set(["42P01", "PGRST205"]);

/** The auth user with this address (case-insensitive), or null. Pages through the Admin API. */
export async function findUserByEmail(svc, email) {
  const want = email.trim().toLowerCase();
  for (let page = 1; ; page++) {
    const data = check(await svc.auth.admin.listUsers({ page, perPage: 1000 }), "listUsers");
    const users = data?.users ?? [];
    const hit = users.find((u) => (u.email ?? "").toLowerCase() === want);
    if (hit) return hit;
    if (users.length < 1000) return null;
  }
}

/**
 * Create the demo account if missing (Draft plan), then replace its content
 * with SAMPLE. Safe to re-run: each run resets to the same content.
 */
export async function seedReviewAccount(svc, rawEmail, { adopt = false, log = () => {} } = {}) {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`Not an email address: ${rawEmail}`);

  let user = await findUserByEmail(svc, email);
  let created = false;
  if (!user) {
    const data = check(
      await svc.auth.admin.createUser({ email, email_confirm: true, app_metadata: { [DEMO_MARK]: true } }),
      "createUser",
    );
    user = data.user;
    created = true;
    log(`Created ${email} (${user.id})`);
  } else if (!user.app_metadata?.[DEMO_MARK]) {
    if (!adopt) {
      throw new Error(
        `${email} already exists and is not a review demo account. Resetting it would delete its notes. ` +
          `If it really is the demo account, re-run with --adopt.`,
      );
    }
    check(
      await svc.auth.admin.updateUserById(user.id, { app_metadata: { ...(user.app_metadata ?? {}), [DEMO_MARK]: true } }),
      "mark account",
    );
    log(`Adopted existing ${email} (${user.id}) as the demo account`);
  } else {
    log(`Found ${email} (${user.id})`);
  }
  const uid = user.id;

  // Draft plan: no subscription sources (a sandbox purchase from a previous
  // review leaves one) and no resolved subscription row.
  check(await svc.from("subscription_sources").delete().eq("user_id", uid), "reset subscription_sources");
  check(await svc.from("subscriptions").delete().eq("user_id", uid), "reset subscriptions");

  // Remove previous content (trashed notes too). note_tags, versions, shares
  // and the Yjs doc go with the notes (ON DELETE CASCADE).
  const oldNotes = check(await svc.from("notes").select("id").eq("author", uid), "list notes") ?? [];
  if (oldNotes.length) {
    const r = await svc.from("collections_notes").delete().in("note_id", oldNotes.map((n) => n.id));
    if (r.error && !MISSING_TABLE.has(r.error.code)) throw new Error(`collections_notes: ${r.error.message}`);
  }
  check(await svc.from("notes").delete().eq("author", uid), "delete notes");
  check(await svc.from("tags").delete().eq("owner", uid), "delete tags");
  check(await svc.from("notebooks").delete().eq("owner", uid), "delete notebooks");

  const notebook = check(
    await svc.from("notebooks").insert({ owner: uid, ...SAMPLE.notebook }).select("id").single(),
    "create notebook",
  );
  const tag = check(await svc.from("tags").insert({ owner: uid, ...SAMPLE.tag }).select("id").single(), "create tag");

  const now = Date.now();
  const rows = SAMPLE.notes.map((n, i) => ({
    author: uid,
    title: n.title,
    content: n.content,
    content_format: "markdown",
    notebook_id: n.inNotebook ? notebook.id : null,
    order: i,
    // Newest first in the list: the welcome note on top.
    updated_at: new Date(now - i * 60_000).toISOString(),
    created_at: new Date(now - i * 60_000).toISOString(),
  }));
  const notes = check(await svc.from("notes").insert(rows).select("id, title"), "create notes");
  const byTitle = new Map(notes.map((n) => [n.title, n.id]));
  const tagRows = SAMPLE.notes.filter((n) => n.tagged).map((n) => ({ note_id: byTitle.get(n.title), tag_id: tag.id }));
  if (tagRows.length) check(await svc.from("note_tags").insert(tagRows), "tag notes");

  log(`Seeded ${notes.length} notes, notebook "${SAMPLE.notebook.name}", tag "${SAMPLE.tag.name}"; plan: Draft`);
  return { userId: uid, created, noteIds: notes.map((n) => n.id), notebookId: notebook.id, tagId: tag.id };
}
