// runAsBearer: inside it, the web's server code (createClient) acts as the
// mobile API's bearer caller; outside it, nothing changes.
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));

import { createClient, runAsBearer } from "./server";

describe("bearer scope", () => {
  it("createClient returns the bearer client inside the scope, a cookie client outside", async () => {
    const bearer = { marker: "bearer" };
    const inside = await runAsBearer(bearer, async () => {
      await Promise.resolve();
      return createClient();
    });
    expect(inside).toBe(bearer);
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.test";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const outside = await createClient();
    expect(outside).not.toBe(bearer);
    expect(typeof (outside as { from?: unknown }).from).toBe("function");
  });

  it("scopes don't leak between concurrent requests", async () => {
    const a = { who: "a" };
    const b = { who: "b" };
    const [ra, rb] = await Promise.all([
      runAsBearer(a, async () => {
        await new Promise((r) => setTimeout(r, 10));
        return createClient();
      }),
      runAsBearer(b, async () => createClient()),
    ]);
    expect(ra).toBe(a);
    expect(rb).toBe(b);
  });
});
