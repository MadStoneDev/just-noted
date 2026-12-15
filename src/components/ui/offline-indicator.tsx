"use client";

import React, { useState, useEffect, useRef } from "react";
import { IconWifi, IconWifiOff, IconX } from "@tabler/icons-react";
import { useOnlineStatus, useOfflineQueue } from "@/hooks/use-online-status";
import { subscribeProblem } from "@/utils/offline-queue";
import { useToast } from "@/components/ui/toast";

export default function OfflineIndicator() {
  const { isOnline } = useOnlineStatus();
  const { showError } = useToast();
  const [showBanner, setShowBanner] = useState(false);
  // Whether a real request confirmed we're offline (bookkeeping only, never
  // rendered, so a ref: the effect below runs on isOnline changes alone).
  const confirmedOffline = useRef(false);

  // Edits are never discarded now; instead we warn — at most ONCE per session —
  // that syncing is having trouble but the work is safe locally. After that the
  // persistent "Sync problem" status label carries the message.
  useEffect(() => {
    let first = true;
    return subscribeProblem((hasProblem) => {
      if (first) { first = false; return; } // ignore the initial state emit
      if (!hasProblem) return;
      let toasted = false;
      try { toasted = sessionStorage.getItem("jn_sync_problem_toasted") === "1"; } catch {}
      if (toasted) return;
      try { sessionStorage.setItem("jn_sync_problem_toasted", "1"); } catch {}
      showError("Sync problem. Your changes are saved on this device and will sync when it clears.");
    });
  }, [showError]);

  // Verify offline status with an actual fetch to avoid false positives
  useEffect(() => {
    if (!isOnline) {
      fetch("/api/health", { method: "HEAD", cache: "no-store" })
        .then(() => { confirmedOffline.current = false; })
        .catch(() => {
          confirmedOffline.current = true;
          setShowBanner(true);
        });
    } else {
      if (confirmedOffline.current) {
        setShowBanner(true);
        setTimeout(() => {
          setShowBanner(false);
          confirmedOffline.current = false;
        }, 3000);
      }
    }
  }, [isOnline]);

  if (!showBanner) return null;

  return (
    <div
      className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[var(--z-toast)] px-4 py-2 rounded-full shadow-lg flex items-center gap-2 text-xs font-medium transition-all duration-300 ${
        isOnline
          ? "bg-[var(--color-success)] text-white"
          : "bg-[var(--color-warning)] text-white"
      }`}
    >
      {isOnline ? (
        <>
          <IconWifi size={14} />
          <span>Back online</span>
        </>
      ) : (
        <>
          <IconWifiOff size={14} />
          <span>Offline: changes saved locally</span>
        </>
      )}
      <button
        onClick={() => setShowBanner(false)}
        className="ml-1 p-0.5 hover:bg-white/20 rounded-full transition-colors"
      >
        <IconX size={12} />
      </button>
    </div>
  );
}

export function OfflineStatusBadge() {
  const { isOnline } = useOnlineStatus();
  const { pendingCount } = useOfflineQueue();

  if (isOnline && pendingCount === 0) return null;
  if (!isOnline) return null; // Don't show badge — the banner handles it

  return (
    <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-full text-label font-medium bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">
      <span className="animate-pulse-subtle">Syncing</span>
    </div>
  );
}
