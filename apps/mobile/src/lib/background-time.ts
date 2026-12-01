// Keep the app running while it sends what's queued as it leaves the
// foreground. iOS: a background task (modules/background-time, ~30 s at most,
// ended as soon as the work is done). Android keeps a backgrounded app's
// process running for a while anyway, so there's nothing to ask for. In Expo
// Go (no custom native code) the work simply runs in whatever time is left.
import { requireOptionalNativeModule } from "expo-modules-core";

interface BackgroundTimeNative {
  begin(name: string): Promise<string>;
  end(key: string): Promise<void>;
}

const native = requireOptionalNativeModule<BackgroundTimeNative>("BackgroundTime");

/** Upper bound, below iOS's own limit: the task always ends before iOS ends it. */
export const KEEP_ALIVE_MAX_MS = 25_000;

export async function keepAliveWhile<T>(name: string, work: () => Promise<T>): Promise<T | undefined> {
  let key: string | null = null;
  try {
    key = native ? await native.begin(name) : null;
  } catch {
    key = null;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([work(), new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), KEEP_ALIVE_MAX_MS)))]);
  } finally {
    if (timer) clearTimeout(timer);
    if (key && native) void native.end(key).catch(() => {});
  }
}
