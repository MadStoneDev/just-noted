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

// Store screenshots (--showcase): fuller content, plus a second demo account
// that owns a note shared with the first (Can edit) with a short chat. The
// partner is on Scribe (editing together is a Scribe feature of the note's
// owner); the main account stays on Draft.
export const SHOWCASE = {
  usernames: { main: "alexmorgan", partner: "samrivera" },
  notebooks: [
    // Covers are cover_type/cover_value, as the web and app draw them (the
    // "ocean" gradient and the stock coffee photo from public/covers/).
    { key: "travel", name: "Lisbon trip", colour: "blue", cover_type: "gradient", cover_value: "linear-gradient(135deg, #3b82f6, #14b8a6)", description: "Planning a week in Lisbon." },
    { key: "kitchen", name: "Kitchen", colour: "green", cover_type: "photo", cover_value: "/covers/coffee.jpg", description: "Recipes worth keeping." },
  ],
  tags: [
    { key: "travel", name: "travel", color: "#3b82f6" },
    { key: "recipes", name: "recipes", color: "#22c55e" },
    { key: "weekly", name: "weekly", color: "#f59e0b" },
    { key: "ideas", name: "ideas", color: "#8b5cf6" },
  ],
  notes: [
    {
      title: "Weekly review",
      notebook: null,
      tags: ["weekly"],
      pinned: true,
      ageMinutes: 25,
      content: [
        "## Wins",
        "",
        "- Sent the first draft of chapter 4",
        "- Booked flights to Lisbon",
        "",
        "## Next week",
        "",
        "- [x] Renew library books",
        "- [ ] Finish the garden plan with Sam",
        "- [ ] Edit chapter 4",
        "- [ ] Dentist, Thursday 9:30",
      ].join("\n"),
    },
    {
      title: "Lisbon in May",
      notebook: "travel",
      tags: ["travel"],
      ageMinutes: 90,
      content: [
        "Seven days, no rush. Mornings walking, afternoons slow.",
        "",
        "## Places",
        "",
        "- **Alfama**: get lost on purpose, then the viewpoint at Santa Luzia",
        "- **Belém**: the monastery early, before the crowds",
        "- **LX Factory** on Sunday for the book market",
        "",
        "## Day trips",
        "",
        "1. Sintra (take the first train)",
        "2. Cascais for the coast walk",
        "",
        "> Book the Sintra palace tickets a week ahead.",
      ].join("\n"),
    },
    {
      title: "Packing list",
      notebook: "travel",
      tags: ["travel"],
      ageMinutes: 60 * 5,
      content: [
        "- [x] Passport",
        "- [x] Adapter (type F)",
        "- [ ] Walking shoes",
        "- [ ] Light jacket for the evenings",
        "- [ ] Sunscreen",
        "- [ ] Paperback for the train",
      ].join("\n"),
    },
    {
      title: "Lemon olive-oil cake",
      notebook: "kitchen",
      tags: ["recipes"],
      ageMinutes: 60 * 26,
      content: [
        "Moist, not too sweet. Better the next day.",
        "",
        "## Ingredients",
        "",
        "- 3 eggs",
        "- 200 g sugar",
        "- Zest and juice of 2 lemons",
        "- 180 ml olive oil",
        "- 220 g flour, 2 tsp baking powder, a pinch of salt",
        "",
        "## Method",
        "",
        "1. Whisk the eggs and sugar until pale, about 3 minutes.",
        "2. Add the zest and juice, then stream in the oil.",
        "3. Fold in the dry ingredients.",
        "4. Bake at 175 °C for 40 minutes.",
      ].join("\n"),
    },
    {
      title: "Story ideas",
      notebook: null,
      tags: ["ideas"],
      ageMinutes: 60 * 24 * 3,
      content: [
        "A lighthouse keeper who receives letters from the future.",
        "",
        "Two neighbours who only talk through notes left on the shared fence.",
        "",
        "A map that *redraws itself* every night, and the cartographer who tries to keep up.",
      ].join("\n"),
    },
    {
      title: "Book club: March",
      notebook: null,
      tags: [],
      ageMinutes: 60 * 24 * 6,
      content: [
        "## Questions to bring",
        "",
        "- Why does the narrator never say her sister's name?",
        "- Was the ending earned?",
        "",
        "## Next pick",
        "",
        "Something short. Under 250 pages, please.",
      ].join("\n"),
    },
  ],
  shared: {
    title: "Community garden plan",
    ageMinutes: 12,
    content: [
      "## Beds",
      "",
      "- Bed 1: tomatoes and basil",
      "- Bed 2: beans along the fence",
      "- Bed 3: herbs for everyone",
      "",
      "## Saturday working bee",
      "",
      "- [x] Order compost",
      "- [ ] Fix the tap by the shed",
      "- [ ] Paint the bed signs",
    ].join("\n"),
    chat: [
      { from: "partner", body: "Added the bed layout. Does bed 3 work for the herbs?", minutesAgo: 14 },
      { from: "main", body: "Perfect, it gets the morning sun. I'll bring the signs.", minutesAgo: 11 },
      { from: "partner", body: "Great. Compost arrives Friday 🌱", minutesAgo: 9 },
    ],
  },
};

function check(res, what) {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

/**
 * The two showcase accounts from REVIEW_LOGIN_EMAILS (comma-separated): the
 * partner is the "+partner" address, the main account the same address
 * without it. Null unless both are listed.
 */
export function pickReviewAccounts(list) {
  const emails = String(list || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const partner = emails.find((e) => /\+partner@/.test(e));
  if (!partner) return null;
  const main = partner.replace("+partner@", "@");
  return emails.includes(main) ? { main, partner } : null;
}

/** An address as the seed prints it: "re…@justnoted.app" (the review addresses are kept out of logs). */
export function maskEmail(email) {
  const [local, domain] = String(email).split("@");
  if (!domain) return "…";
  return `${local.slice(0, 2)}…${local.includes("+partner") ? "+partner" : ""}@${domain}`;
}

const MISSING_TABLE = new Set(["42P01", "PGRST205"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

/** Find or create a demo account; refuse an existing account that isn't one (unless adopt). */
async function ensureDemoUser(svc, rawEmail, { adopt, log }) {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error(`Not an email address: ${rawEmail}`);
  const user = await findUserByEmail(svc, email);
  if (!user) {
    const data = check(
      await svc.auth.admin.createUser({ email, email_confirm: true, app_metadata: { [DEMO_MARK]: true } }),
      "createUser",
    );
    log(`Created ${email} (${data.user.id})`);
    return { user: data.user, created: true };
  }
  if (!user.app_metadata?.[DEMO_MARK]) {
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
    log(`Adopted existing ${email} (${user.id}) as a demo account`);
  } else {
    log(`Found ${email} (${user.id})`);
  }
  return { user, created: false };
}

/** Plan: no sources and no resolved row = Draft; scribe = an active manual grant. */
async function setPlan(svc, uid, tier) {
  check(await svc.from("subscription_sources").delete().eq("user_id", uid), "reset subscription_sources");
  check(await svc.from("subscriptions").delete().eq("user_id", uid), "reset subscriptions");
  if (tier === "scribe") {
    check(
      await svc.from("subscription_sources").insert({ user_id: uid, source: "manual", tier: "scribe", status: "active" }),
      "grant scribe (source)",
    );
    check(
      await svc.from("subscriptions").insert({ user_id: uid, tier: "scribe", status: "active", plan_source: "manual" }),
      "grant scribe",
    );
  }
}

/** Delete the account's notes (trashed too), its shares, notebooks and tags. */
async function resetContent(svc, uid) {
  const shares = check(await svc.from("shared_notes").select("id").eq("note_owner_id", uid), "list shares") ?? [];
  if (shares.length) {
    const ids = shares.map((x) => x.id);
    check(await svc.from("shared_notes_readers").delete().in("shared_note", ids), "delete share readers");
    const a = await svc.from("shared_notes_analytics").delete().in("shared_note", ids);
    if (a.error && !MISSING_TABLE.has(a.error.code)) throw new Error(`shared_notes_analytics: ${a.error.message}`);
    check(await svc.from("shared_notes").delete().in("id", ids), "delete shares");
  }
  const oldNotes = check(await svc.from("notes").select("id").eq("author", uid), "list notes") ?? [];
  if (oldNotes.length) {
    const r = await svc.from("collections_notes").delete().in("note_id", oldNotes.map((n) => n.id));
    if (r.error && !MISSING_TABLE.has(r.error.code)) throw new Error(`collections_notes: ${r.error.message}`);
  }
  // note_tags, versions, chat and the Yjs doc go with the notes (ON DELETE CASCADE).
  check(await svc.from("notes").delete().eq("author", uid), "delete notes");
  check(await svc.from("tags").delete().eq("owner", uid), "delete tags");
  check(await svc.from("notebooks").delete().eq("owner", uid), "delete notebooks");
}

async function setUsername(svc, uid, username, log) {
  const r = await svc.from("authors").update({ username }).eq("id", uid);
  if (r.error) log(`Username "${username}" not set (${r.error.message}); keeping the current one`);
}

const ago = (now, minutes) => new Date(now - minutes * 60_000).toISOString();

/**
 * Create the demo account if missing (Draft plan), then replace its content
 * with SAMPLE. Safe to re-run: each run resets to the same content.
 */
export async function seedReviewAccount(svc, rawEmail, { adopt = false, log = () => {} } = {}) {
  const { user, created } = await ensureDemoUser(svc, rawEmail, { adopt, log });
  const uid = user.id;
  await setPlan(svc, uid, "draft");
  await resetContent(svc, uid);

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
    updated_at: ago(now, i),
    created_at: ago(now, i),
  }));
  const notes = check(await svc.from("notes").insert(rows).select("id, title"), "create notes");
  const byTitle = new Map(notes.map((n) => [n.title, n.id]));
  const tagRows = SAMPLE.notes.filter((n) => n.tagged).map((n) => ({ note_id: byTitle.get(n.title), tag_id: tag.id }));
  if (tagRows.length) check(await svc.from("note_tags").insert(tagRows), "tag notes");

  log(`Seeded ${notes.length} notes, notebook "${SAMPLE.notebook.name}", tag "${SAMPLE.tag.name}"; plan: Draft`);
  return { userId: uid, created, noteIds: notes.map((n) => n.id), notebookId: notebook.id, tagId: tag.id };
}

function randomShortcode(length = 9) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (n) => chars[n % chars.length]).join("");
}

/**
 * Store-screenshot content: the main demo account (Draft) gets SHOWCASE's
 * notebooks, tags and notes; the partner demo account (Scribe) owns the
 * shared note, shared with the main account (Can edit), and its chat.
 * Re-running resets both accounts.
 */
export async function seedShowcase(svc, rawEmail, rawPartnerEmail, { adopt = false, log = () => {} } = {}) {
  if (rawEmail.trim().toLowerCase() === rawPartnerEmail.trim().toLowerCase()) {
    throw new Error("The partner account must be a different address");
  }
  const main = await ensureDemoUser(svc, rawEmail, { adopt, log });
  const partner = await ensureDemoUser(svc, rawPartnerEmail, { adopt, log });
  const uid = main.user.id;
  const pid = partner.user.id;

  await setPlan(svc, uid, "draft");
  await setPlan(svc, pid, "scribe");
  await resetContent(svc, uid);
  await resetContent(svc, pid);
  await setUsername(svc, uid, SHOWCASE.usernames.main, log);
  await setUsername(svc, pid, SHOWCASE.usernames.partner, log);

  const notebooks = check(
    await svc
      .from("notebooks")
      .insert(SHOWCASE.notebooks.map(({ key, ...nb }, i) => ({ owner: uid, ...nb, sort_index: i, display_order: i })))
      .select("id, name"),
    "create notebooks",
  );
  const nbId = new Map(SHOWCASE.notebooks.map((nb) => [nb.key, notebooks.find((x) => x.name === nb.name).id]));
  const tags = check(
    await svc
      .from("tags")
      .insert(SHOWCASE.tags.map(({ key, ...t }) => ({ owner: uid, ...t })))
      .select("id, name"),
    "create tags",
  );
  const tagId = new Map(SHOWCASE.tags.map((t) => [t.key, tags.find((x) => x.name === t.name).id]));

  const now = Date.now();
  const notes = check(
    await svc
      .from("notes")
      .insert(
        SHOWCASE.notes.map((n, i) => ({
          author: uid,
          title: n.title,
          content: n.content,
          content_format: "markdown",
          notebook_id: n.notebook ? nbId.get(n.notebook) : null,
          is_pinned: !!n.pinned,
          order: i,
          created_at: ago(now, n.ageMinutes + 60 * 24 * 2),
          updated_at: ago(now, n.ageMinutes),
        })),
      )
      .select("id, title"),
    "create notes",
  );
  const noteId = new Map(notes.map((n) => [n.title, n.id]));
  const noteTags = SHOWCASE.notes.flatMap((n) => n.tags.map((t) => ({ note_id: noteId.get(n.title), tag_id: tagId.get(t) })));
  if (noteTags.length) check(await svc.from("note_tags").insert(noteTags), "tag notes");

  // The partner's note, shared with the main account (Can edit), with chat.
  const sh = SHOWCASE.shared;
  const shared = check(
    await svc
      .from("notes")
      .insert({
        author: pid,
        title: sh.title,
        content: sh.content,
        content_format: "markdown",
        created_at: ago(now, 60 * 24 * 4),
        updated_at: ago(now, sh.ageMinutes),
      })
      .select("id")
      .single(),
    "create shared note",
  );
  const share = check(
    await svc
      .from("shared_notes")
      .insert({
        note_id: shared.id,
        note_owner_id: pid,
        shortcode: randomShortcode(),
        is_public: false,
        is_anonymous: false,
        storage: "supabase",
        link_permission: "view",
      })
      .select("id, shortcode")
      .single(),
    "share note",
  );
  const { data: mainAuthor } = await svc.from("authors").select("username").eq("id", uid).maybeSingle();
  check(
    await svc
      .from("shared_notes_readers")
      .insert({ shared_note: share.id, reader_id: uid, reader_username: mainAuthor?.username ?? null, role: "edit" }),
    "add the main account as an editor",
  );
  check(
    await svc.from("note_chat_messages").insert(
      sh.chat.map((m) => ({
        note_id: shared.id,
        author_id: m.from === "main" ? uid : pid,
        kind: "text",
        body: m.body,
        created_at: ago(now, m.minutesAgo),
      })),
    ),
    "chat",
  );

  log(
    `Seeded ${notes.length} notes, ${notebooks.length} notebooks, ${tags.length} tags for ${rawEmail.trim()} (Draft); ` +
      `"${sh.title}" shared by ${rawPartnerEmail.trim()} (Scribe) with ${sh.chat.length} chat messages`,
  );
  return {
    userId: uid,
    partnerId: pid,
    created: main.created,
    noteIds: notes.map((n) => n.id),
    sharedNoteId: shared.id,
    shortcode: share.shortcode,
  };
}
