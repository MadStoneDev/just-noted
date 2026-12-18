// Whether "Speak a note" is shown: the server's switch (SPEAK_NOTE, GET
// /api/v1/config), and always in dev builds and builds on the local stack.
// The answer is remembered on the phone (one for the whole app, signed in or
// not), so it's the same offline; it's read again whenever the app comes
// online or back to the front.

import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { backend } from "@/lib/env";
import { publicApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";

export const SPEAK_NOTE_PREF = "speakNote";
const ALWAYS = __DEV__ || backend.kind === "local";

export function useSpeakNoteOn(): boolean {
  const notes = useNotes();
  const [on, setOn] = useState(() => ALWAYS || notes.getPref(SPEAK_NOTE_PREF) === "1");
  const { online, setPref } = notes;
  useEffect(() => {
    if (ALWAYS || !online) return;
    let live = true;
    const read = () =>
      void publicApi
        .config()
        .then((r) => {
          if (!live || !r.ok) return;
          const now = r.speakNote === true;
          setPref(SPEAK_NOTE_PREF, now ? "1" : "0");
          setOn(now);
        })
        .catch(() => {});
    read();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") read();
    });
    return () => {
      live = false;
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);
  return on;
}
