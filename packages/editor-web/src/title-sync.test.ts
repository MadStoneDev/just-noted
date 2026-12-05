import { describe, expect, it } from "vitest";
import { parseTitleState, TitleSync, titleWins, type TitleState } from "./title-sync";

/** Two or more clients wired to each other, delivering in the order given. */
function room(...titles: string[]) {
  const seen: string[][] = titles.map(() => []);
  const outbox: { from: number; s: TitleState }[] = [];
  const clients = titles.map((t, i) => new TitleSync(t, (title) => seen[i].push(title)));
  clients.forEach((c, i) => c.attach(i + 1, (s) => outbox.push({ from: i, s })));
  const deliver = () => {
    while (outbox.length) {
      const { from, s } = outbox.shift()!;
      clients.forEach((c, i) => i !== from && c.receive(s));
    }
  };
  return { clients, seen, outbox, deliver };
}

describe("TitleSync", () => {
  it("a rename reaches the others, who show it without echoing it back", () => {
    const r = room("Plan", "Plan");
    r.clients[0].local("Plan v2");
    r.deliver();
    expect(r.clients[1].title).toBe("Plan v2");
    expect(r.seen[1]).toEqual(["Plan v2"]);
    expect(r.seen[0]).toEqual([]);
    expect(r.outbox).toEqual([]);
  });

  it("the later rename wins everywhere, whatever order the messages arrive in", () => {
    const a = new TitleSync("T", () => {});
    const b = new TitleSync("T", () => {});
    const sa: TitleState[] = [];
    const sb: TitleState[] = [];
    a.attach(1, (s) => sa.push(s));
    b.attach(2, (s) => sb.push(s));
    a.local("A1");
    b.receive(sa[0]);
    b.local("B2"); // counts past A1
    a.receive(sb[0]);
    b.receive(sa[0]); // a late duplicate of A1 changes nothing
    expect(a.title).toBe("B2");
    expect(b.title).toBe("B2");
  });

  it("simultaneous renames settle on the same title (the higher client id)", () => {
    const r = room("T", "T");
    r.clients[0].local("from 1");
    r.clients[1].local("from 2");
    r.deliver();
    expect(r.clients.map((c) => c.title)).toEqual(["from 2", "from 2"]);
  });

  it("a title as loaded is never sent; a rename made before joining is sent on join", () => {
    const sent: TitleState[] = [];
    const t = new TitleSync("Loaded", () => {});
    expect(t.shareable).toBeNull();
    t.local("Renamed offline");
    t.attach(7, (s) => sent.push(s));
    expect(sent).toEqual([{ title: "Renamed offline", n: 1, by: 7 }]);
    expect(t.shareable).toEqual({ title: "Renamed offline", n: 1, by: 7 });
  });

  it("a late joiner takes a peer's renamed title; a loaded title never overrides one", () => {
    const peer = new TitleSync("Old", () => {});
    peer.attach(1, () => {});
    peer.local("New");
    const seen: string[] = [];
    const joiner = new TitleSync("New", (t) => seen.push(t));
    joiner.receive(peer.shareable!);
    expect(joiner.title).toBe("New");
    expect(seen).toEqual([]); // same text: nothing to show
    joiner.loaded("Stale from a refetch");
    expect(joiner.title).toBe("New");
  });

  it("loaded() updates the starting title until something is renamed", () => {
    const t = new TitleSync("A", () => {});
    t.loaded("B");
    expect(t.title).toBe("B");
    t.local("B"); // no change: not a rename
    expect(t.shareable).toBeNull();
  });

  it("detached: renames are kept and not sent", () => {
    const sent: TitleState[] = [];
    const t = new TitleSync("A", () => {});
    t.attach(1, (s) => sent.push(s));
    t.detach();
    t.local("B");
    expect(sent).toEqual([]);
    expect(t.title).toBe("B");
  });
});

describe("titleWins / parseTitleState", () => {
  it("orders by counter, then client id", () => {
    expect(titleWins({ title: "a", n: 1, by: 9 }, { title: "b", n: 2, by: 1 })).toBe(true);
    expect(titleWins({ title: "a", n: 2, by: 1 }, { title: "b", n: 2, by: 9 })).toBe(true);
    expect(titleWins({ title: "a", n: 2, by: 9 }, { title: "b", n: 2, by: 1 })).toBe(false);
    expect(titleWins({ title: "a", n: 2, by: 9 }, { title: "b", n: 2, by: 9 })).toBe(false);
  });
  it("accepts only well-formed renames", () => {
    expect(parseTitleState({ title: "x", n: 1, by: 3 })).toEqual({ title: "x", n: 1, by: 3 });
    expect(parseTitleState({ title: "x", n: 0, by: 3 })).toBeNull();
    expect(parseTitleState({ title: 5, n: 1, by: 3 })).toBeNull();
    expect(parseTitleState(null)).toBeNull();
    expect(parseTitleState({ title: "y".repeat(900), n: 1, by: 1 })!.title).toHaveLength(500);
  });
});
