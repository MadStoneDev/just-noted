import React from "react";

/**
 * A link that loads a fresh document instead of navigating client-side.
 *
 * Use it where leaving the app's in-memory state behind is the point: error
 * recovery (the state may be what broke), signing in (the page re-initialises
 * the Supabase client), and the static pages. Everywhere else use next/link.
 */
export function FullPageLink(props: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a {...props} />;
}
