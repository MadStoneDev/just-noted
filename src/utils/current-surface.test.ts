import { describe, it, expect } from "vitest";
import { mainViewFor, currentSurface, railItemFor, isFullPageRoute, type MainViewInput } from "./current-surface";
import type { RailView } from "./account-place";

const at = (pathname: string, extra: Partial<MainViewInput> = {}): MainViewInput => ({
  pathname,
  showTrash: false,
  showNotifications: false,
  ...extra,
});

const lit = (input: MainViewInput, panel: RailView) => railItemFor(currentSurface(mainViewFor(input), panel));

describe("rail highlight", () => {
  it.each([
    // [pathname, flags, panel, lit item]
    ["/", {}, "notes", "notes"],
    ["/", {}, "notebooks", "notebooks"],
    ["/", {}, "shared", "shared"],
    // A shared note in the main area is a note: the panel decides.
    ["/n/abc", {}, "shared", "shared"],
    ["/n/abc", {}, "notes", "notes"],
    ["/", { showTrash: true }, "notes", "notes"],
    ["/", { showTrash: true }, "shared", "notes"],
    ["/", { showNotifications: true }, "notes", "notifications"],
    ["/settings", {}, "notes", "settings"],
    ["/help", {}, "shared", "help"],
    ["/admin", {}, "notes", "admin"],
    ["/tools", {}, "notes", "help"],
    ["/tools/slug-generator", {}, "notes", "help"],
    ["/roadmap", {}, "notes", "help"],
    ["/pricing", {}, "notes", "help"],
    ["/the-how", {}, "shared", "help"],
    ["/notebooks", {}, "notes", "notebooks"],
    ["/notebooks/nb1", {}, "shared", "notebooks"],
  ] as const)("%s %o with the %s panel lights %s", (path, flags, panel, item) => {
    expect(lit(at(path, flags), panel)).toBe(item);
  });

  it("a routed page wins over Trash or Notifications left open", () => {
    expect(mainViewFor(at("/settings", { showTrash: true, showNotifications: true }))).toBe("settings");
  });

  it("Trash shows before Notifications, as the main area renders them", () => {
    expect(mainViewFor(at("/", { showTrash: true, showNotifications: true }))).toBe("trash");
  });
});

describe("isFullPageRoute", () => {
  it.each(["/settings", "/help", "/admin", "/tools", "/tools/x", "/roadmap", "/pricing", "/the-how", "/the-what"])("%s is", (p) => {
    expect(isFullPageRoute(p)).toBe(true);
  });
  it.each(["/", "/n/abc", "/notebooks", "/notebooks/x"])("%s isn't", (p) => {
    expect(isFullPageRoute(p)).toBe(false);
  });
});
