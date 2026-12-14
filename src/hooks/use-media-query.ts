import { useEffect, useState } from "react";

/** True while `query` matches. False during SSR and the first client render. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const sync = () => setMatches(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

/** Below lg (1024px): the sidebar list and the chat panel are overlays, not columns. */
export const OVERLAY_VIEWPORT = "(max-width: 1023.98px)";

/**
 * Whether the viewport is OVERLAY_VIEWPORT now (for event handlers): the list
 * covers the screen there, phones and iPads in portrait alike, so opening a
 * note must close it. A 768px check left it covering the note at 768–1023px.
 */
export function isOverlayViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(OVERLAY_VIEWPORT).matches;
}
