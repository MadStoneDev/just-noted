import { describe, it, expect, vi } from "vitest";
import { requestReviewSession } from "./review-sign-in";

const json = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("requestReviewSession", () => {
  it("posts the address (lower-cased) and code to the website and returns the session", async () => {
    const f = json(200, { access_token: "at", refresh_token: "rt" });
    const r = await requestReviewSession("https://justnoted.app", " AppReview@JustNoted.app ", " code-123456789 ", f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, accessToken: "at", refreshToken: "rt" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://justnoted.app/api/auth/review-sign-in");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ email: "appreview@justnoted.app", code: "code-123456789" });
  });

  it("a wrong code reads like a wrong emailed code", async () => {
    const r = await requestReviewSession("https://x", "a@b.co", "nope", json(400, { error: "x" }) as unknown as typeof fetch);
    expect(r).toEqual({ ok: false, error: "That code isn't right. Double-check and try again." });
  });

  it("rate limited", async () => {
    const r = await requestReviewSession("https://x", "a@b.co", "nope", json(429, {}) as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Too many attempts/) });
  });

  it("server error and offline", async () => {
    expect(await requestReviewSession("https://x", "a@b.co", "c", json(500, { error: "boom" }) as unknown as typeof fetch)).toEqual({
      ok: false,
      error: "Verification failed. Please try again.",
    });
    const offline = vi.fn(async () => {
      throw new TypeError("Network request failed");
    });
    expect(await requestReviewSession("https://x", "a@b.co", "c", offline as unknown as typeof fetch)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Can't reach/),
    });
  });

  it("a 200 without tokens is a failure", async () => {
    expect(await requestReviewSession("https://x", "a@b.co", "c", json(200, {}) as unknown as typeof fetch)).toMatchObject({ ok: false });
  });
});
