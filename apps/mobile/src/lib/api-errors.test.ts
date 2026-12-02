import { describe, expect, it, vi } from "vitest";
import { accountActionError, withAuthRetry } from "./api-errors";

describe("account actions that need the server", () => {
  it("retry once with a refreshed token after a 401", async () => {
    const call = vi.fn().mockResolvedValueOnce({ ok: false, status: 401 }).mockResolvedValueOnce({ ok: true, status: 200 });
    const refresh = vi.fn(async () => true);
    expect(await withAuthRetry(call, refresh)).toEqual({ ok: true, status: 200 });
    expect(call).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("no retry when it worked, failed otherwise, or the refresh failed", async () => {
    const refresh = vi.fn(async () => false);
    const c401 = vi.fn(async () => ({ ok: false, status: 401 }));
    expect(await withAuthRetry(c401, refresh)).toEqual({ ok: false, status: 401 });
    expect(c401).toHaveBeenCalledOnce();
    const c403 = vi.fn(async () => ({ ok: false, status: 403 }));
    await withAuthRetry(c403, refresh);
    expect(c403).toHaveBeenCalledOnce();
  });

  it("says what happened, never 'user not authenticated'", () => {
    expect(accountActionError({ status: 0 }, "Creating a notebook needs a connection.")).toBe("Creating a notebook needs a connection.");
    expect(accountActionError({ status: 401, error: "User not authenticated" }, "x")).toMatch(/couldn't confirm you're signed in/);
    expect(accountActionError({ status: 503 }, "x")).toMatch(/server had a problem/);
    expect(accountActionError({ status: 403, error: "You've reached your notebook limit" }, "x")).toBe("You've reached your notebook limit");
  });
});
