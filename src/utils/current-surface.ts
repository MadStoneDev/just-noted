// What fills the screen, and which rail item that lights (redesign Stage 2).
//
// The rail's Notes, Notebooks and Shared swap the sidebar panel only; the note
// in the editor (your own, or a shared one) stays put. So while the main area
// shows a note, the lit item is the sidebar's panel. A full view in the main
// area (Settings, Help, Trash, Notifications, the notebooks grid, a routed
// page) wins over that: it is what's on screen.

import type { RailView } from "@/utils/account-place";

/** A full view in the main area, in place of the note. */
export type MainView =
  | "settings"
  | "help"
  | "admin"
  | "trash"
  | "notifications"
  | "notebooks" // the grid (/notebooks) or one notebook (/notebooks/:id)
  | "tools"
  | "roadmap"
  | "public"; // pricing, the-how, the-what

export type Surface = MainView | RailView;

/** The rail items that can be lit. */
export type RailItem = "notes" | "notebooks" | "shared" | "notifications" | "help" | "settings" | "admin";

export interface MainViewInput {
  pathname: string;
  showTrash: boolean;
  showNotifications: boolean;
}

/** The full view the main area shows for this route and state, or null for a note. */
export function mainViewFor({ pathname, showTrash, showNotifications }: MainViewInput): MainView | null {
  if (pathname === "/settings") return "settings";
  if (pathname === "/help") return "help";
  if (pathname === "/admin") return "admin";
  if (pathname === "/tools" || pathname.startsWith("/tools/")) return "tools";
  if (pathname === "/roadmap") return "roadmap";
  if (pathname === "/pricing" || pathname === "/the-how" || pathname === "/the-what") return "public";
  if (pathname === "/notebooks" || pathname.startsWith("/notebooks/")) return "notebooks";
  // Same order as the main area renders them.
  if (showTrash) return "trash";
  if (showNotifications) return "notifications";
  return null;
}

/** What's on screen: the main area's full view, else the sidebar's panel. */
export function currentSurface(mainView: MainView | null, panel: RailView): Surface {
  return mainView ?? panel;
}

/**
 * The rail item lit for a surface. Trash opens from the Notes list, and Tools,
 * Roadmap and the public pages are reached through Help.
 */
export function railItemFor(surface: Surface): RailItem {
  switch (surface) {
    case "trash":
      return "notes";
    case "tools":
    case "roadmap":
    case "public":
      return "help";
    default:
      return surface;
  }
}

/** Routes whose page replaces the notes app (the sidebar collapses to the rail). */
export function isFullPageRoute(pathname: string): boolean {
  const v = mainViewFor({ pathname, showTrash: false, showNotifications: false });
  return v !== null && v !== "notebooks";
}
