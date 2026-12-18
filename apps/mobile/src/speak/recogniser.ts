// The phone's own speech recognition (expo-speech-recognition), for "Speak a
// note". ON THE PHONE ONLY, always:
//  - Android: only where the system's on-device recogniser exists (Android
//    13+, createOnDeviceSpeechRecognizer). Anywhere else the library would use
//    the default one, which may send audio to Google, so we don't start at all.
//  - iOS: requiresOnDeviceRecognition makes iOS refuse a language it would
//    need the internet for.
//  - The audio is never recorded to a file (recordingOptions is never passed).
// speak-privacy.test.ts holds this file to that.

import { getLocales } from "expo-localization";
import { requireOptionalNativeModule } from "expo-modules-core";
import type { ExpoSpeechRecognitionModuleType, ExpoSpeechRecognitionOptions } from "expo-speech-recognition/build/ExpoSpeechRecognitionModule.types";
import { setAudioModeAsync } from "expo-audio";
import { Platform } from "react-native";
import { androidCanListen, chooseLanguage, type Problem } from "./speak-rules";
import type { Recogniser } from "./speak-session";

// Optional: a build from before this feature (or Expo Go) has no module, and says so instead of crashing.
const native = requireOptionalNativeModule<ExpoSpeechRecognitionModuleType>("ExpoSpeechRecognition");

export const platform: "ios" | "android" = Platform.OS === "ios" ? "ios" : "android";

export type Ready = { ok: true; languages: string[]; phoneLanguage: string | null } | { ok: false; problem: Problem };

/**
 * Can this phone do it, may we, and in which language? Asks for the
 * permissions the first time. `onlyInstalled`: the language pack couldn't be
 * downloaded, so make do with what's here (English).
 */
export async function prepare(onlyInstalled = false): Promise<Ready> {
  if (!native) return { ok: false, problem: { kind: "unsupported" } };
  if (platform === "android" && !androidCanListen(Number(Platform.Version), onDevice())) {
    return { ok: false, problem: { kind: "unsupported" } };
  }
  // iOS: microphone and speech recognition. Android: the microphone.
  const allowed = platform === "ios" ? await native.requestPermissionsAsync() : await native.requestMicrophonePermissionsAsync();
  if (!allowed.granted) return { ok: false, problem: { kind: "denied" } };

  const phoneLanguage = readPhoneLanguage();
  const known = await native.getSupportedLocales({}).catch(() => null);
  // Android that can't list its languages: ask for the phone's, then English; it says no if it can't.
  const installed = platform === "android" && known ? known.installedLocales : null;
  const supported = known?.locales ?? (phoneLanguage ? [phoneLanguage, "en-AU", "en-US"] : []);
  const choice = chooseLanguage(phoneLanguage, onlyInstalled && installed?.length ? installed : supported, installed);
  if (choice.kind === "download") return { ok: false, problem: { kind: "download", language: choice.language } };
  return { ok: true, languages: choice.languages, phoneLanguage };
}

function onDevice(): boolean {
  try {
    return native!.supportsOnDeviceRecognition();
  } catch {
    return false;
  }
}

function readPhoneLanguage(): string | null {
  try {
    return getLocales()[0]?.languageTag ?? null;
  } catch {
    return null;
  }
}

/** Android: ask the system to download a language pack. "done": it's here already. */
export async function downloadLanguage(language: string): Promise<"done" | "started" | "failed"> {
  try {
    const r = await native!.androidTriggerOfflineModelDownload({ locale: language });
    return r.status === "download_success" ? "done" : "started";
  } catch {
    return "failed";
  }
}

const OPTIONS: ExpoSpeechRecognitionOptions = {
  requiresOnDeviceRecognition: true,
  continuous: true,
  interimResults: true,
  addsPunctuation: true,
  maxAlternatives: 1,
  iosTaskHint: "dictation",
  // Other apps' music pauses while listening, and goes on after.
  androidAudioFocus: true,
  volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
};

export const phoneRecogniser: Recogniser = {
  start: (language) => {
    if (!native) throw new Error("no speech recognition in this build");
    native.start({ ...OPTIONS, lang: language });
  },
  stop: () => native?.stop(),
  abort: () => native?.abort(),
  listen: (on) => {
    if (!native) return () => {};
    const subs = [
      native.addListener("start", () => on({ type: "start" })),
      native.addListener("result", (e) => on({ type: "result", transcript: e.results[0]?.transcript ?? "", isFinal: e.isFinal })),
      native.addListener("volumechange", (e) => on({ type: "volume", value: e.value })),
      native.addListener("error", (e) => on({ type: "error", code: e.error, message: e.message ?? "" })),
      native.addListener("end", () => on({ type: "end" })),
    ];
    return () => subs.forEach((s) => s.remove());
  },
};

/** iOS: give the sound back (music goes on, voice messages play out loud) once it has stopped listening. */
export async function releaseAudio(): Promise<void> {
  if (platform !== "ios" || !native) return;
  try {
    native.setAudioSessionActiveIOS(false, { notifyOthersOnDeactivation: true });
  } catch {
    // still winding down; iOS lets go of it when it's done
  }
  await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
}
