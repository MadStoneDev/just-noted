"use client";

// Settings › Appearance › "When I open JustNoted": reopen the last note (the
// default) or start fresh. Saved per account (user_settings), so the app
// follows the same choice. Guests have no account to save it to.
import React, { useEffect, useState } from "react";
import { ON_OPEN_OPTIONS, ON_OPEN_TITLE, type OnOpen } from "@justnoted/core";
import { getUserSettings, updateStartupPref } from "@/app/actions/userSettingsActions";
import { currentAccount } from "@/utils/account-place";
import { readPendingOnOpen, setPendingOnOpen, writeOnOpenMirror } from "@/utils/startup-pref";
import { useToast } from "@/components/ui/toast";

export default function StartupPrefSection() {
  const { showError } = useToast();
  const [account, setAccount] = useState<string | null>(null);
  const [value, setValue] = useState<OnOpen | null>(null);

  useEffect(() => {
    let alive = true;
    currentAccount().then((a) => {
      if (!alive) return;
      setAccount(a);
      if (a === "guest") return;
      getUserSettings()
        .then((s) => {
          if (!alive) return;
          // A choice made here that hasn't reached the server yet is the current one.
          const v = readPendingOnOpen(a) ?? s.startup.onOpen;
          setValue(v);
          writeOnOpenMirror(a, v);
        })
        .catch(() => alive && setValue("last"));
    });
    return () => {
      alive = false;
    };
  }, []);

  if (account === "guest") return null;

  const choose = async (v: OnOpen) => {
    if (v === value) return;
    const before = value;
    setValue(v);
    if (account) {
      writeOnOpenMirror(account, v);
      setPendingOnOpen(account, v); // until the server confirms (see startup-pref.ts)
    }
    const r = await updateStartupPref(v).catch(() => ({ success: false }));
    if (account && readPendingOnOpen(account) === v) setPendingOnOpen(account, null);
    if (!r.success) {
      setValue(before);
      if (account && before) writeOnOpenMirror(account, before);
      showError("Couldn't save that. Please try again.");
    }
  };

  return (
    <div data-testid="startup-pref">
      <h2 className="text-[13.5px] font-semibold text-[var(--color-ink-1)] mb-3">{ON_OPEN_TITLE}</h2>
      {value === null ? (
        <div className="skeleton h-10 w-full rounded-[var(--radius-8)]" />
      ) : (
        <div role="radiogroup" aria-label={ON_OPEN_TITLE} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {ON_OPEN_OPTIONS.map((opt) => {
            const active = value === opt.value;
            return (
              <button
                key={opt.value}
                role="radio"
                aria-checked={active}
                onClick={() => void choose(opt.value)}
                className="rounded-[var(--radius-10)] px-3 py-3 text-left transition-colors"
                style={{
                  border: active ? "2px solid var(--color-accent-fill)" : "2px solid var(--color-hairline)",
                  background: active ? "var(--color-accent-tint)" : "transparent",
                }}
              >
                <div className="text-[13px] font-medium text-[var(--color-ink-1)]">{opt.label}</div>
                <div className="mt-1 text-[12px] leading-snug text-[var(--color-ink-4)]">{opt.detail}</div>
              </button>
            );
          })}
        </div>
      )}
      <p className="mt-2 text-[12px] text-[var(--color-ink-5)]">Saved to your account, so the app does the same.</p>
    </div>
  );
}
