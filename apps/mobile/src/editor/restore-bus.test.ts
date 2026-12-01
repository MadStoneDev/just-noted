import { describe, expect, it, vi } from "vitest";
import { onRestoreRequest, requestRestore, takeRestore } from "./restore-bus";

describe("restore bus", () => {
  it("hands the request to the editor showing that note, once", () => {
    const cb = vi.fn();
    const off = onRestoreRequest(cb);
    requestRestore({ noteId: "a", content: "old", contentFormat: "markdown" });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(takeRestore("b")).toBeNull();
    expect(takeRestore("a")).toEqual({ noteId: "a", content: "old", contentFormat: "markdown" });
    expect(takeRestore("a")).toBeNull();
    off();
  });
});
