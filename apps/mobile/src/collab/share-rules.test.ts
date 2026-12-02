import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { webUrl: "https://justnoted.app" } }));

import { shareErrorText, shareLink } from "./share-rules";

describe("share sheet wording", () => {
  it("plan limits read as on the web", () => {
    expect(shareErrorText("UPGRADE_REQUIRED")).toBe("Collaboration is a Scribe feature. Upgrade in Settings › Plan & usage.");
    expect(shareErrorText("COLLAB_LIMIT", { limit: 3 })).toBe("You've reached your collaborator limit (3). Upgrade for more.");
    expect(shareErrorText("COLLAB_LIMIT")).toBe("You've reached your collaborator limit. Upgrade for more.");
    expect(shareErrorText("No JustNoted account uses that email")).toBe("No JustNoted account uses that email");
  });

  it("links to the web's shared note page", () => {
    expect(shareLink("abc123XY")).toBe("https://justnoted.app/n/abc123XY");
  });
});
