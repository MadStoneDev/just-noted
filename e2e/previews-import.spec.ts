import { test, expect } from "./fixtures/no-conflicts";
import { seededAccounts, signIn } from "./fixtures/auth";
import { adminClient } from "./fixtures/admin";
import { BASE_URL, editorIn } from "./fixtures/phone";

// 0.5.10, from the store screenshots:
//   (1) the notes list's preview separates blocks with " · " and leaves out a
//       first heading that repeats the title
//   (2) importing a JustNoted export (title as its first heading) gives a
//       note whose title is that heading and whose body doesn't repeat it

test.describe("note previews and imports", () => {
  test.skip(() => seededAccounts().length < 1, "needs a seeded account");
  test.setTimeout(90_000);

  test("the list preview: blocks separated, the repeated title heading left out", async ({ page }) => {
    const [acc] = seededAccounts();
    const title = `Lisbon ${Date.now()}`;
    const { data: n, error } = await adminClient()
      .from("notes")
      .insert({ author: acc.id, title, content: `# ${title}\n\nSeven days.\n\n## Places\n\n- Alfama`, content_format: "markdown" })
      .select("id")
      .single();
    if (error || !n) throw new Error(error?.message);
    try {
      await signIn(page, acc);
      await page.goto(`${BASE_URL}/`);
      const card = page.locator(`[data-note-card="${n.id}"]`);
      await expect(card).toContainText("Seven days. · Places · Alfama", { timeout: 30_000 });
      // The title once: in the card's title, not again at the start of its preview.
      expect((await card.innerText()).split(title).length - 1).toBe(1);
    } finally {
      await adminClient().from("notes").delete().eq("id", n.id);
    }
  });

  test("importing an exported note: its heading is the title, not repeated in the body", async ({ page }) => {
    const [acc] = seededAccounts();
    const title = `Story ideas ${Date.now()}`;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    // A note with text open, so the editor (and its import input) is there
    // and the import becomes a new note of its own.
    const { data: host } = await adminClient()
      .from("notes")
      .insert({ author: acc.id, title: `import host ${Date.now()}`, content: "Host text.", content_format: "markdown" })
      .select("id")
      .single();
    await signIn(page, acc);
    await page.goto(`${BASE_URL}/`);
    await page.locator(`[data-note-card="${host!.id}"]`).click();
    await expect(editorIn(page)).toContainText("Host text.");
    await page.locator('input[type="file"][accept*=".md"]').first().setInputFiles({
      name: `${slug}.md`,
      mimeType: "text/markdown",
      buffer: Buffer.from(`# ${title}\n\nA lighthouse keeper finds a letter.\n`),
    });
    await expect(page.getByText(/Opened 1 file/)).toBeVisible({ timeout: 15_000 });
    let id: string | null = null;
    await expect
      .poll(async () => {
        const { data } = await adminClient().from("notes").select("id, title, content").eq("author", acc.id).eq("title", title).maybeSingle();
        id = (data as any)?.id ?? null;
        return (data as any)?.content ?? null;
      }, { timeout: 30_000 })
      .toBe("A lighthouse keeper finds a letter.");
    await adminClient().from("notes").delete().in("id", [host!.id, ...(id ? [id] : [])]);
  });
});
