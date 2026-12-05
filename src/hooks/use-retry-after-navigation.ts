"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/**
 * Run `retry` when the route changes while `pending` is true.
 *
 * Next.js discards a server action that is still in flight when a client-side
 * navigation starts: its state is dropped and its promise never settles
 * (`app-router-instance.js` marks it `discarded` and returns without resolving).
 * A loader awaiting one would show "Loading…" forever. For example, opening a
 * shared note from its /n/ link and then clicking Shared on the rail pushes "/"
 * while the Shared list's fetch is out.
 *
 * The loader must ignore stale results itself (a sequence number), since an
 * action that was only queued, not in flight, still settles.
 */
export function useRetryAfterNavigation(pending: boolean, retry: () => void) {
  const pathname = usePathname();
  const lastPath = useRef(pathname);
  const pendingRef = useRef(pending);
  const retryRef = useRef(retry);
  useEffect(() => {
    pendingRef.current = pending;
    retryRef.current = retry;
  });
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (pendingRef.current) retryRef.current();
  }, [pathname]);
}
