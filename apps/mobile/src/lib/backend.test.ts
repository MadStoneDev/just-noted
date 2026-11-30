import { describe, expect, it } from "vitest";
import { describeBackend } from "./backend";

describe("describeBackend", () => {
  it("production keeps the unprefixed storage (existing data stays put)", () => {
    expect(describeBackend("https://supabase.justnoted.app")).toMatchObject({ kind: "production", label: "PROD", storagePrefix: "" });
  });
  it("the local stack gets its own storage", () => {
    for (const url of ["http://localhost:54321", "http://127.0.0.1:54321", "http://10.0.2.2:54321", "http://192.168.1.20:54321"]) {
      expect(describeBackend(url)).toMatchObject({ kind: "local", label: "LOCAL", storagePrefix: "local-" });
    }
  });
  it("the host decides; a declared backend that disagrees is flagged, never trusted", () => {
    // The (b) bug: the build declared local but .env.local's production URL won.
    expect(describeBackend("https://supabase.justnoted.app", "local")).toMatchObject({ kind: "production", label: "PROD", mismatch: true, storagePrefix: "" });
    expect(describeBackend("http://localhost:54321", "local")).toMatchObject({ kind: "local", mismatch: false });
    expect(describeBackend("http://localhost:54321").mismatch).toBe(false);
  });
  it("anything else is separate from production too", () => {
    const b = describeBackend("https://staging.example.com");
    expect(b.kind).toBe("other");
    expect(b.storagePrefix).not.toBe("");
  });
});
