// "Speak a note" in the app (docs/mobile/PLAN.md §6): the server switch the
// app reads from GET /api/v1/config. Speech is recognised on the phone only;
// the server never gets audio and has nothing else to do with it.

type Env = Record<string, string | undefined>;

/** SPEAK_NOTE=1 is on, any other value off. Not set: on under `next dev`, off in production. */
export function speakNoteOn(env: Env = process.env): boolean {
  return env.SPEAK_NOTE ? env.SPEAK_NOTE === "1" : env.NODE_ENV === "development";
}
