import { describe, expect, it } from "vitest";
import data from "./licences.generated.json";
import { filterLicences, type LicenceEntry } from "./licences";

const list = data.packages as LicenceEntry[];

describe("open-source licences", () => {
  it("lists the app's own runtime packages", () => {
    const names = new Set(list.map((p) => p.name));
    for (const n of ["react", "react-native", "expo", "@supabase/supabase-js", "react-native-purchases", "@milkdown/core", "yjs"]) {
      expect(names.has(n), n).toBe(true);
    }
    expect([...names].some((n) => n.startsWith("@justnoted/"))).toBe(false);
  });

  it("points every text index at a text", () => {
    for (const p of list) if (p.text !== null) expect(typeof data.texts[p.text]).toBe("string");
  });

  it("searches by name or licence", () => {
    expect(filterLicences(list, "supabase-js").map((p) => p.name)).toContain("@supabase/supabase-js");
    expect(filterLicences(list, "").length).toBe(list.length);
  });
});
