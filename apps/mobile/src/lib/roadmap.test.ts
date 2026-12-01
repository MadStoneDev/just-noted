import { describe, expect, it } from "vitest";
import {
  boardFromRows,
  canSendSuggestion,
  initialRoadmapTab,
  parseBoard,
  roadmapCacheKey,
  roadmapLists,
  serializeBoard,
  voteReducer,
  type RoadmapItem,
  type VoteState,
} from "./roadmap";

const item = (id: string, status: string, over: Partial<RoadmapItem> = {}): RoadmapItem => ({
  id,
  title: id.toUpperCase(),
  body: "",
  status,
  category: "feature",
  vote_count: 0,
  sort_order: 0,
  voted: false,
  ...over,
});

describe("roadmap lists", () => {
  it("four lists in tab order with counts; other statuses dropped", () => {
    const lists = roadmapLists([item("a", "shipped"), item("b", "planned"), item("c", "declined"), item("d", "shipped")]);
    expect(lists.map((l) => [l.label, l.count])).toEqual([
      ["Under review", 0],
      ["Planned", 1],
      ["In progress", 0],
      ["Shipped", 2],
    ]);
    expect(lists[3].items.map((i) => i.id)).toEqual(["a", "d"]);
  });

  it("opens on In progress, else the first list with items", () => {
    expect(initialRoadmapTab(roadmapLists([item("a", "in_progress"), item("b", "planned")]))).toBe(2);
    expect(initialRoadmapTab(roadmapLists([item("a", "shipped"), item("b", "planned")]))).toBe(1);
    expect(initialRoadmapTab(roadmapLists([]))).toBe(2);
  });
});

describe("boardFromRows", () => {
  const rows = [
    { id: "b", title: "B", body: "", status: "planned", category: null, vote_count: 3, sort_order: 2 },
    { id: "a", title: "A", body: "x", status: "planned", category: "fix", vote_count: 1, sort_order: 1 },
  ];
  it("sorts by sort_order and marks the account's votes", () => {
    const b = boardFromRows(rows, ["b"]);
    expect(b.map((i) => [i.id, i.voted])).toEqual([["a", false], ["b", true]]);
  });
  it("without votes (guest or failed request) keeps the previous flags", () => {
    const prev = [item("a", "planned", { voted: true })];
    expect(boardFromRows(rows, null, prev).map((i) => i.voted)).toEqual([true, false]);
    expect(boardFromRows(rows, null).every((i) => !i.voted)).toBe(true);
  });
});

describe("voteReducer", () => {
  const start = (): VoteState => ({ items: [item("a", "planned", { vote_count: 4 }), item("b", "planned", { vote_count: 2, voted: true })], pending: {} });

  it("toggle is optimistic both ways", () => {
    let s = voteReducer(start(), { type: "toggle", id: "a" });
    expect(s.items[0]).toMatchObject({ voted: true, vote_count: 5 });
    s = voteReducer(s, { type: "toggle", id: "b" });
    expect(s.items[1]).toMatchObject({ voted: false, vote_count: 1 });
    expect(Object.keys(s.pending).sort()).toEqual(["a", "b"]);
  });

  it("a second tap while the vote is on its way is ignored", () => {
    const s1 = voteReducer(start(), { type: "toggle", id: "a" });
    expect(voteReducer(s1, { type: "toggle", id: "a" })).toBe(s1);
  });

  it("the server's answer wins", () => {
    let s = voteReducer(start(), { type: "toggle", id: "a" });
    s = voteReducer(s, { type: "settled", id: "a", voted: true, count: 9 });
    expect(s.items[0]).toMatchObject({ voted: true, vote_count: 9 });
    expect(s.pending).toEqual({});
  });

  it("a failure reverts to how it was", () => {
    let s = voteReducer(start(), { type: "toggle", id: "b" });
    s = voteReducer(s, { type: "failed", id: "b" });
    expect(s.items[1]).toMatchObject({ voted: true, vote_count: 2 });
    expect(s.pending).toEqual({});
    expect(voteReducer(s, { type: "failed", id: "b" })).toBe(s);
  });

  it("a refresh keeps votes still on their way", () => {
    let s = voteReducer(start(), { type: "toggle", id: "a" });
    s = voteReducer(s, { type: "loaded", items: [item("a", "planned", { vote_count: 4 }), item("c", "shipped")] });
    expect(s.items.map((i) => [i.id, i.voted, i.vote_count])).toEqual([
      ["a", true, 5],
      ["c", false, 0],
    ]);
  });

  it("reset drops votes on their way (another account's board)", () => {
    const s = voteReducer(voteReducer(start(), { type: "toggle", id: "a" }), { type: "reset", items: [item("a", "planned")] });
    expect(s).toEqual({ items: [item("a", "planned")], pending: {} });
  });

  it("unknown ids change nothing", () => {
    const s = start();
    expect(voteReducer(s, { type: "toggle", id: "zz" })).toBe(s);
  });
});

describe("board cache", () => {
  it("keys per account, or guest", () => {
    expect(roadmapCacheKey("u1")).toBe("roadmap:board:u1");
    expect(roadmapCacheKey(null)).toBe("roadmap:board:guest");
  });

  it("round-trips", () => {
    const items = [item("a", "planned", { voted: true, body: "b", category: null })];
    expect(parseBoard(serializeBoard(items, 123))).toEqual({ items, savedAt: 123 });
  });

  it("anything unreadable is no cache, and bad rows are dropped", () => {
    expect(parseBoard(null)).toBeNull();
    expect(parseBoard("{nope")).toBeNull();
    expect(parseBoard(JSON.stringify({ v: 99, items: [] }))).toBeNull();
    const raw = JSON.stringify({ v: 1, savedAt: 5, items: [{ id: 1 }, { id: "a", title: "A", status: "planned", vote_count: 1, sort_order: 0 }] });
    expect(parseBoard(raw)).toEqual({
      savedAt: 5,
      items: [{ id: "a", title: "A", status: "planned", vote_count: 1, sort_order: 0, body: "", category: null, voted: false }],
    });
  });
});

describe("canSendSuggestion", () => {
  it("needs a title and fix or feature", () => {
    expect(canSendSuggestion("  ", "fix")).toBe(false);
    expect(canSendSuggestion("Dark mode", null)).toBe(false);
    expect(canSendSuggestion("Dark mode", "feature")).toBe(true);
  });
});
