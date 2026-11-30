import { describe, expect, it } from "vitest";
import { authDebugFetch } from "./auth-debug-fetch";

const res = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("authDebugFetch", () => {
  it("logs auth requests with status, gateway and captcha presence, never the body", async () => {
    const lines: string[] = [];
    const f = authDebugFetch(async () => res(200, {}, { via: "kong/2.8.1" }), (l) => lines.push(l), () => 0);
    await f("http://localhost:54321/auth/v1/otp?redirect_to=x", {
      method: "POST",
      body: JSON.stringify({ email: "me@example.com", gotrue_meta_security: { captcha_token: "secret-token" } }),
    });
    expect(lines).toEqual(["[auth] POST http://localhost:54321/auth/v1/otp → 200 (0 ms, via kong/2.8.1) captcha=sent"]);
    expect(lines[0]).not.toContain("me@example.com");
    expect(lines[0]).not.toContain("secret-token");
  });

  it("logs the error code of a refused request", async () => {
    const lines: string[] = [];
    const f = authDebugFetch(async () => res(400, { error_code: "captcha_failed", msg: "captcha verification process failed" }), (l) => lines.push(l));
    const r = await f("https://supabase.justnoted.app/auth/v1/otp", { method: "POST", body: "{}" });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error_code: "captcha_failed" }); // body still readable by supabase-js
    expect(lines[0]).toMatch(/→ 400 .* captcha=none captcha_failed captcha verification process failed$/);
  });

  it("logs network failures and rethrows", async () => {
    const lines: string[] = [];
    const f = authDebugFetch(async () => {
      throw new TypeError("Network request failed");
    }, (l) => lines.push(l));
    await expect(f("http://localhost:54321/auth/v1/token?grant_type=refresh_token", { method: "POST" })).rejects.toThrow();
    expect(lines[0]).toMatch(/^\[auth\] POST http:\/\/localhost:54321\/auth\/v1\/token → FAILED after \d+ ms: Network request failed$/);
  });

  it("a refused localhost connection points at the missing adb reverse rule", async () => {
    const lines: string[] = [];
    const f = authDebugFetch(async () => {
      throw new TypeError("fetch failed: java.net.ConnectException: Failed to connect to localhost/127.0.0.1:54321");
    }, (l) => lines.push(l));
    await expect(f("http://localhost:54321/auth/v1/health")).rejects.toThrow();
    expect(lines[0]).toContain("adb reverse tcp:54321 tcp:54321");
  });

  it("passes other Supabase requests through silently", async () => {
    const lines: string[] = [];
    const f = authDebugFetch(async () => res(200, []), (l) => lines.push(l));
    await f("http://localhost:54321/rest/v1/notes?select=*");
    expect(lines).toEqual([]);
  });
});
