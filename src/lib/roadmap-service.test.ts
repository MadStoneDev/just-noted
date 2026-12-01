import { describe, expect, it } from "vitest";
import {
  cleanSuggestion,
  getRoadmapBoard,
  isPublicRoadmapItem,
  submitRoadmapSuggestion,
  toggleRoadmapVote,
  votedItemIds,
} from "./roadmap-service";
import { fakeRoadmapDb } from "./roadmap-fake.testutil";

const items = () => [
  { id: "a", title: "A", body: "", status: "planned", category: "feature", vote_count: 1, sort_order: 2, is_public: true },
  { id: "b", title: "B", body: "", status: "shipped", category: "fix", vote_count: 0, sort_order: 1, is_public: true },
  { id: "h", title: "Hidden", body: "", status: "under_review", category: "fix", vote_count: 0, sort_order: 0, is_public: false },
];

describe("roadmap service", () => {
  it("board: published only, in sort_order, with this voter's votes", async () => {
    const db = fakeRoadmapDb({
      roadmap_items: items(),
      roadmap_votes: [
        { id: "v1", item_id: "a", user_id: "u1", voter_key: null },
        { id: "v2", item_id: "b", user_id: null, voter_key: "k1" },
      ],
    });
    const forUser = await getRoadmapBoard(db.client, { userId: "u1" });
    expect(forUser.map((i) => [i.id, i.voted])).toEqual([["b", false], ["a", true]]);
    const forGuest = await getRoadmapBoard(db.client, { voterKey: "k1" });
    expect(forGuest.map((i) => [i.id, i.voted])).toEqual([["b", true], ["a", false]]);
    expect((await getRoadmapBoard(db.client, null)).every((i) => !i.voted)).toBe(true);
    expect(await votedItemIds(db.client, { userId: "u1" })).toEqual(["a"]);
  });

  it("toggle: a member votes then un-votes; the count is the item's", async () => {
    const db = fakeRoadmapDb({ roadmap_items: items(), roadmap_votes: [{ id: "v0", item_id: "a", user_id: "other", voter_key: null }] });
    expect(await toggleRoadmapVote(db.client, "a", { userId: "u1" }, "1.2.3.4")).toEqual({ voted: true, count: 2 });
    expect(db.rows("roadmap_votes").at(-1)).toMatchObject({ item_id: "a", user_id: "u1", voter_key: null, ip: "1.2.3.4" });
    expect(await toggleRoadmapVote(db.client, "a", { userId: "u1" }, null)).toEqual({ voted: false, count: 1 });
    expect(db.rows("roadmap_votes").map((v) => v.user_id)).toEqual(["other"]);
  });

  it("toggle: a guest votes by voter key, separate from members", async () => {
    const db = fakeRoadmapDb({ roadmap_items: items() });
    expect(await toggleRoadmapVote(db.client, "b", { voterKey: "k1" }, null)).toEqual({ voted: true, count: 1 });
    expect(db.rows("roadmap_votes")[0]).toMatchObject({ user_id: null, voter_key: "k1" });
    expect(await toggleRoadmapVote(db.client, "b", { userId: "u1" }, null)).toEqual({ voted: true, count: 2 });
  });

  it("isPublicRoadmapItem: hidden and missing items are not", async () => {
    const db = fakeRoadmapDb({ roadmap_items: items() });
    expect(await isPublicRoadmapItem(db.client, "a")).toBe(true);
    expect(await isPublicRoadmapItem(db.client, "h")).toBe(false);
    expect(await isPublicRoadmapItem(db.client, "nope")).toBe(false);
  });

  it("suggestion: trimmed, capped, hidden as under_review", async () => {
    const db = fakeRoadmapDb({});
    const r = await submitRoadmapSuggestion(db.client, "u1", { title: `  ${"t".repeat(200)} `, body: ` ${"b".repeat(3000)}`, category: "fix" });
    expect(r).toEqual({ success: true });
    const row = db.rows("roadmap_items")[0];
    expect(row).toMatchObject({ status: "under_review", source: "community", category: "fix", is_public: false, created_by: "u1" });
    expect(row.title).toHaveLength(120);
    expect(row.body).toHaveLength(2000);
  });

  it("suggestion: needs a title and a fix/feature category", async () => {
    expect(cleanSuggestion("  ", "", "fix")).toEqual({ ok: false, error: "Give your suggestion a title." });
    expect(cleanSuggestion("x", "", "bug")).toEqual({ ok: false, error: "Tell us if it's a fix or a new feature." });
    expect(cleanSuggestion(42, null, "feature")).toEqual({ ok: false, error: "Give your suggestion a title." });
    expect(cleanSuggestion(" x ", undefined, "feature")).toEqual({ ok: true, title: "x", body: "", category: "feature" });
    const db = fakeRoadmapDb({}, { insertError: true });
    expect(await submitRoadmapSuggestion(db.client, "u1", { title: "x", body: "", category: "fix" })).toEqual({
      success: false,
      error: "Couldn't submit. Please try again.",
    });
  });
});
