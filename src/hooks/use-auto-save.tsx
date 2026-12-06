import { useCallback, useRef, useEffect, type MutableRefObject } from "react";
import { DEBOUNCE_DELAY } from "@/constants/app";

// A save that has failed (and given up its quick retries) is tried again on
// every sign the connection may be back — the browser going online, the tab
// becoming visible or focused — and, while the content stays unsaved, on a
// slow timer: 30 s, doubling to at most 5 min. Each of these starts a fresh
// round of retries. Without them an open note's offline edit sat unsaved after
// reconnecting: the queue doesn't replay a note an editor owns.
export const DIRTY_RETRY_BASE_MS = 30_000;
export const DIRTY_RETRY_MAX_MS = 5 * 60_000;

// A failed save's quick retries, spaced out. They used to fire back to back
// (all four attempts inside ~50 ms), so any blip longer than that, such as a
// lost response or a slow cold start, left "Not saved" up until the 30 s timer
// above, even when the first attempt had in fact landed. Spaced like this they
// ride out a few seconds of trouble, and the retry that gets through confirms
// the save.
export const QUICK_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;
const MAX_RETRIES = QUICK_RETRY_DELAYS_MS.length;

/** Passed to the save function on each attempt. */
export interface SaveAttempt {
  /**
   * Quick retries still to come if this attempt fails. 0 means a failure is
   * final for now (only the slow DIRTY_RETRY timer or a new edit tries again),
   * so that is when the caller should report the save as failed.
   */
  retriesLeft: number;
}

export function useAutoSave(
  noteContent: string,
  saveFunction: (content: string, isManual?: boolean, attempt?: SaveAttempt) => Promise<boolean | void>,
  delay: number = DEBOUNCE_DELAY,
  options: {
    /**
     * Run synchronously before any save-on-leave (flushSave, beforeunload,
     * unmount) so upstream debounces (the editor's change emission) deliver
     * their latest value first — via setLatestContent — instead of being lost.
     */
    onBeforeFlush?: () => void;
    /**
     * The caller's "last saved content" ref, used as THE baseline. Pass it when
     * the caller also decides what counts as saved (the note editor adopts the
     * load re-serialisation, adopts external changes, advances it on each
     * landed save): with two separate baselines they drift apart, and the
     * editor shows "Saving…" for a change this hook thinks is already saved,
     * or this hook skips a save the editor is waiting on.
     */
    lastSavedRef?: MutableRefObject<string>;
  } = {},
) {
  const onBeforeFlushRef = useRef(options.onBeforeFlush);
  onBeforeFlushRef.current = options.onBeforeFlush;
  const runBeforeFlush = () => {
    try {
      onBeforeFlushRef.current?.();
    } catch (error) {
      console.error("Auto-save pre-flush failed:", error);
    }
  };
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const latestContentRef = useRef(noteContent);
  const ownLastSavedRef = useRef(noteContent);
  // A ref (the caller's useRef or ours), so stable: listing it as a dependency
  // below never re-runs anything.
  const lastSavedContentRef = options.lastSavedRef ?? ownLastSavedRef;
  const saveInProgressRef = useRef(false);
  const pendingRetryRef = useRef(false);
  const savePromiseRef = useRef<Promise<boolean | void> | null>(null);

  // Keep the latest saveFunction in a ref so the unmount/beforeunload effect can
  // call it without listing saveFunction as a dependency — otherwise that effect
  // re-runs (and fires an unintended save) every time saveFunction's identity
  // changes (e.g. on a goal edit).
  const saveFunctionRef = useRef(saveFunction);
  useEffect(() => {
    saveFunctionRef.current = saveFunction;
  }, [saveFunction]);

  // Update latest content ref when content changes
  useEffect(() => {
    latestContentRef.current = noteContent;
  }, [noteContent]);

  const retryCountRef = useRef(0);
  const quickRetryTimerRef = useRef<NodeJS.Timeout | null>(null);
  const clearQuickRetry = () => {
    if (quickRetryTimerRef.current) clearTimeout(quickRetryTimerRef.current);
    quickRetryTimerRef.current = null;
  };

  const isDirty = useCallback(
    () => latestContentRef.current !== lastSavedContentRef.current,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Retry a failed save later (see DIRTY_RETRY_BASE_MS). executeSaveRef: the
  // triggers below outlive executeSave's identity.
  const executeSaveRef = useRef<() => Promise<void>>(async () => {});
  const dirtyTimerRef = useRef<NodeJS.Timeout | null>(null);
  const dirtyDelayRef = useRef(DIRTY_RETRY_BASE_MS);
  const clearDirtyRetry = () => {
    if (dirtyTimerRef.current) clearTimeout(dirtyTimerRef.current);
    dirtyTimerRef.current = null;
    dirtyDelayRef.current = DIRTY_RETRY_BASE_MS;
  };
  const retryDirtyNow = () => {
    if (!isDirty()) {
      clearDirtyRetry(); // saved meanwhile: the next failure starts at 30 s again
      return;
    }
    if (saveInProgressRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (dirtyTimerRef.current) clearTimeout(dirtyTimerRef.current);
    dirtyTimerRef.current = null;
    clearQuickRetry();
    retryCountRef.current = 0; // a fresh round of retries
    void executeSaveRef.current();
  };
  const scheduleDirtyRetry = () => {
    if (!isDirty() || dirtyTimerRef.current) return;
    const delay = dirtyDelayRef.current;
    dirtyDelayRef.current = Math.min(delay * 2, DIRTY_RETRY_MAX_MS);
    dirtyTimerRef.current = setTimeout(() => {
      dirtyTimerRef.current = null;
      retryDirtyNow();
      // Still offline (retryDirtyNow skipped): keep the timer going.
      if (isDirty() && !saveInProgressRef.current) scheduleDirtyRetry();
    }, delay);
  };
  // For the save callbacks below, which keep their identity across renders.
  const scheduleDirtyRetryRef = useRef(scheduleDirtyRetry);
  scheduleDirtyRetryRef.current = scheduleDirtyRetry;

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") retryDirtyNow();
    };
    window.addEventListener("online", retryDirtyNow);
    window.addEventListener("focus", retryDirtyNow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", retryDirtyNow);
      window.removeEventListener("focus", retryDirtyNow);
      document.removeEventListener("visibilitychange", onVisible);
      if (dirtyTimerRef.current) clearTimeout(dirtyTimerRef.current);
      clearQuickRetry();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const executeSave = useCallback(async () => {
    const contentToSave = latestContentRef.current;

    // Don't save if content hasn't changed
    if (contentToSave === lastSavedContentRef.current) {
      retryCountRef.current = 0;
      clearQuickRetry();
      return;
    }

    // If save is already in progress, mark for retry instead of dropping
    if (saveInProgressRef.current) {
      pendingRetryRef.current = true;
      return;
    }

    // This attempt replaces any quick retry still waiting.
    clearQuickRetry();
    try {
      saveInProgressRef.current = true;
      pendingRetryRef.current = false;
      const promise = saveFunction(contentToSave, false, { retriesLeft: MAX_RETRIES - retryCountRef.current });
      savePromiseRef.current = promise;
      const result = await promise;

      // Only mark as saved if the save function didn't explicitly return false
      if (result !== false) {
        lastSavedContentRef.current = contentToSave;
        retryCountRef.current = 0;
      }

      // After completing, check if content changed while we were saving
      const hasNewContent = pendingRetryRef.current || latestContentRef.current !== contentToSave;
      const shouldRetryFailure = result === false && retryCountRef.current < MAX_RETRIES;

      if (shouldRetryFailure) {
        // Back off before retrying (see QUICK_RETRY_DELAYS_MS). A new edit's
        // debounced save, or a flush, may run first; it cancels this timer.
        const delay = QUICK_RETRY_DELAYS_MS[retryCountRef.current];
        retryCountRef.current++;
        pendingRetryRef.current = false;
        quickRetryTimerRef.current = setTimeout(() => {
          quickRetryTimerRef.current = null;
          void executeSaveRef.current();
        }, delay);
        return;
      }

      if (hasNewContent) {
        pendingRetryRef.current = false;
        saveInProgressRef.current = false;
        savePromiseRef.current = null;
        // Save the latest content now
        await executeSave();
        return;
      }

      // If we exhausted retries, reset counter so next user edit can try again
      if (result === false) {
        retryCountRef.current = 0;
        scheduleDirtyRetryRef.current();
      } else {
        clearDirtyRetry();
      }
    } catch (error) {
      console.error("Auto-save failed:", error);
      retryCountRef.current = 0;
    } finally {
      saveInProgressRef.current = false;
      savePromiseRef.current = null;
    }
  }, [saveFunction, lastSavedContentRef]);
  executeSaveRef.current = executeSave;

  const debouncedSave = useCallback(() => {
    // Clear existing timeout
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    // Set new timeout
    timeoutRef.current = setTimeout(() => {
      executeSave();
    }, delay);
  }, [executeSave, delay]);

  const flushSave = useCallback(async () => {
    runBeforeFlush();
    // Cancel pending auto-save (and a waiting quick retry: this save replaces it)
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    clearQuickRetry();

    // If save is in progress, wait for it to complete first
    if (saveInProgressRef.current && savePromiseRef.current) {
      try {
        await savePromiseRef.current;
      } catch {
        // Ignore errors from the in-flight save, we'll retry below
      }
    }

    // Now save the latest content if it differs
    const contentToSave = latestContentRef.current;
    if (contentToSave !== lastSavedContentRef.current && !saveInProgressRef.current) {
      try {
        saveInProgressRef.current = true;
        const promise = saveFunction(contentToSave, false, { retriesLeft: 0 });
        savePromiseRef.current = promise;
        const result = await promise;
        // Same rule as executeSave: an explicit false is a failed save — the
        // content stays unsaved (and, with a shared baseline, the caller dirty).
        if (result !== false) lastSavedContentRef.current = contentToSave;
        else scheduleDirtyRetryRef.current();
      } catch (error) {
        console.error("Flush save failed:", error);
      } finally {
        saveInProgressRef.current = false;
        savePromiseRef.current = null;
      }
    }
  }, [saveFunction, lastSavedContentRef]);

  const cancelSave = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    clearQuickRetry();
    retryCountRef.current = 0;
  }, []);

  // Cleanup on unmount — flush pending saves and add beforeunload backup.
  // Depends only on the stable baseline ref (saveFunction is read through
  // saveFunctionRef) so it does NOT re-run on saveFunction identity changes; it
  // only fires on real unmount / tab close.
  useEffect(() => {
    // Fire-and-forget save of any unsaved content. Can't await here (beforeunload
    // and cleanup are synchronous), but the save path writes to IndexedDB before
    // the network call, so the latest content is persisted locally even if the
    // tab closes. We deliberately do NOT advance lastSavedContentRef — that would
    // falsely mark unpersisted content as saved.
    const saveIfDirty = () => {
      const content = latestContentRef.current;
      if (content !== lastSavedContentRef.current && !saveInProgressRef.current) {
        saveFunctionRef.current(content, false)?.catch?.(() => {});
      }
    };

    const handleBeforeUnload = () => {
      runBeforeFlush();
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      saveIfDirty();
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      clearQuickRetry();
      // Runs before the editor's own cleanup (ancestor effects unmount first),
      // so the editor is still alive to hand over its last keystrokes.
      runBeforeFlush();
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      saveIfDirty();
    };
  }, [lastSavedContentRef]);

  // Synchronous update of the content to save. The effect above lags a render
  // behind; a change delivered by onBeforeFlush during unmount never renders,
  // so the caller pushes it here directly.
  const setLatestContent = useCallback((content: string) => {
    latestContentRef.current = content;
  }, []);

  return {
    debouncedSave,
    flushSave,
    cancelSave,
    setLatestContent,
    isDirty,
  };
}
