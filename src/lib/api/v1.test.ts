import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/redis", () => ({ redis: {} }));

import { statusFor, isNoteId } from "./v1";

describe("statusFor", () => {
  it("maps service results to statuses the app retries on (or doesn't)", () => {
    expect(statusFor({ success: true })).toBe(200);
    expect(statusFor({ success: false, conflict: true })).toBe(409);
    expect(statusFor({ success: false, error: "Invalid data" })).toBe(400);
    expect(statusFor({ success: false, error: "version_required" })).toBe(400);
    expect(statusFor({ success: false, error: "Content too long" })).toBe(400);
    expect(statusFor({ success: false, error: "not_found" })).toBe(404);
    expect(statusFor({ success: false, error: "Note x not found. Please refresh and try again." })).toBe(404);
    expect(statusFor({ success: false, error: "User not authenticated" })).toBe(401);
    // Anything else is transient: the app keeps the write and retries.
    expect(statusFor({ success: false, error: "connection reset" })).toBe(500);
    expect(statusFor({ success: false })).toBe(500);
  });

  it("plan limits are 403 and service-flagged invalid input 400", () => {
    expect(statusFor({ success: false, error: "You've reached the maximum of 10 notebooks.", limit: "notebooks" })).toBe(403);
    expect(statusFor({ success: false, error: "Cannot nest more than 2 levels deep", invalid: true })).toBe(400);
    expect(statusFor({ success: false, error: "Parent notebook not found", invalid: true })).toBe(400);
  });

  it("isNoteId accepts UUIDs only", () => {
    expect(isNoteId("3f2b8c1e-7a4d-4e3b-9c2a-1b2c3d4e5f60")).toBe(true);
    expect(isNoteId("3f2b8c1e")).toBe(false);
    expect(isNoteId(42)).toBe(false);
  });
});
