// The phone's own speech recognition (expo-speech-recognition), for "Speak a
// note". ON THE PHONE ONLY, always:
//  - Android: only where the system's on-device recogniser exists (Android
//    13+, createOnDeviceSpeechRecognizer). Anywhere else the library would use
//    the default one, which may send audio to Google, so we don't start at all.
//  - iOS 26+: Apple's SpeechTranscriber (modules/jn-speech), which only runs on
//    the phone, where the phone has it and its model (speech-engine.ts).
//  - iOS otherwise: SFSpeechRecognizer; requiresOnDeviceRecognition makes iOS
//    refuse a language it would need the internet for.
//  - The audio is never recorded to a file (recordingOptions is never passed).
//  - Starting, stopping and everything around them: speak-run.ts.
// speak-privacy.test.ts holds this file to that.

import { getLocales } from "expo-localization";
import { requireOptionalNativeModule } from "expo-modules-core";
import type { ExpoSpeechRecognitionModuleType, ExpoSpeechRecognitionOptions } from "expo-speech-recognition/build/ExpoSpeechRecognitionModule.types";
import { setAudioModeAsync } from "expo-audio";
import { AppState, Platform } from "react-native";
import { androidCanListen, chooseLanguage, type Problem } from "./speak-rules";
import type { Download, Ready, RunPhone } from "./speak-run";
import type { Recogniser, RecogniserEvent } from "./speak-session";
import { SpeechEngines, type Transcriber } from "./speech-engine";

// Optional: a build from before this feature (or Expo Go) has no module, and says so instead of crashing.
const native = requireOptionalNativeModule<ExpoSpeechRecognitionModuleType>("ExpoSpeechRecognition");

/** modules/jn-speech, iOS only. */
interface TranscriberModule {
  check(language: string): ReturnType<Transcriber["check"]>;
  install(language: string): Promise<boolean>;
  start(language: string): void;
  stop(): void;
  abort(): void;
  addListener(name: string, on: (e: Record<string, unknown>) => void): { remove(): void };
}
const newer = Platform.OS === "ios" ? requireOptionalNativeModule<TranscriberModule>("JnSpeech") : null;

export const platform: "ios" | "android" = Platform.OS === "ios" ? "ios" : "android";

/**
 * Can this phone do it, and may we? Asks for the permissions the first time
 * (iOS: microphone and speech recognition; Android: the microphone).
 */
async function permit(): Promise<Problem | null> {
  if (!usable()) return { kind: "unsupported" };
  if (await permitted()) return null;
  const allowed = platform === "ios" ? await native!.requestPermissionsAsync() : await native!.requestMicrophonePermissionsAsync();
  return allowed.granted ? null : { kind: "denied" };
}

/** The same permissions as they are now, without asking. */
async function permitted(): Promise<boolean> {
  if (!native) return false;
  return (platform === "ios" ? await native.getPermissionsAsync() : await native.getMicrophonePermissionsAsync()).granted;
}

/**
 * The languages to listen in. `onlyInstalled`: the language pack couldn't be
 * downloaded, so make do with what's here (English).
 */
async function languages(onlyInstalled: boolean): Promise<Ready> {
  if (!usable()) return { ok: false, problem: { kind: "unsupported" } };
  const phoneLanguage = readPhoneLanguage();
  const known = await native!.getSupportedLocales({}).catch(() => null);
  // Android that can't list its languages: ask for the phone's, then English; it says no if it can't.
  const installed = platform === "android" && known ? known.installedLocales : null;
  const supported = known?.locales ?? (phoneLanguage ? [phoneLanguage, "en-AU", "en-US"] : []);
  const choice = chooseLanguage(phoneLanguage, onlyInstalled && installed?.length ? installed : supported, installed);
  if (choice.kind === "download") return { ok: false, problem: { kind: "download", language: choice.language } };
  await engines.prepare(choice.languages);
  return { ok: true, languages: choice.languages, phoneLanguage };
}

/** Asked again before each use: Android's recogniser can be updated, disabled or removed while the app runs. */
function usable(): boolean {
  if (!native) return false;
  return platform !== "android" || androidCanListen(Number(Platform.Version), onDevice());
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
async function download(language: string): Promise<Download> {
  if (!usable()) return "unavailable";
  try {
    const r = await native!.androidTriggerOfflineModelDownload({ locale: language });
    return r.status === "download_success" ? "done" : "started";
  } catch {
    // The recogniser may have gone while the question was on the screen (our patch makes that a rejection, not a crash).
    return usable() ? "failed" : "unavailable";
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

const standard: Recogniser = {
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

const transcriber: Transcriber | null = newer && {
  check: (language) => newer.check(language),
  install: (language) => newer.install(language),
  start: (language) => newer.start(language),
  stop: () => newer.stop(),
  abort: () => newer.abort(),
  listen: (on) => {
    const subs = [
      newer.addListener("start", () => on({ type: "start" })),
      newer.addListener("result", (e) => on({ type: "result", ...(e as Pick<Extract<RecogniserEvent, { type: "result" }>, "transcript" | "isFinal" | "from" | "to">) })),
      newer.addListener("volumechange", (e) => on({ type: "volume", value: Number(e.value) })),
      newer.addListener("error", (e) => on({ type: "error", code: String(e.error), message: String(e.message ?? "") })),
      newer.addListener("end", () => on({ type: "end" })),
    ];
    return () => subs.forEach((s) => s.remove());
  },
};

const engines = new SpeechEngines(standard, transcriber);

/** For Settings › About › Testing: the engine and language Speak a note uses here. Asks for no permission and downloads nothing. */
export async function engineInfo(): Promise<string> {
  if (!usable()) return "None: this phone has no on-device speech recognition";
  const language = chooseLanguage(readPhoneLanguage(), (await native!.getSupportedLocales({}).catch(() => null))?.locales ?? [], null);
  const tag = language.kind === "use" ? language.languages[0] : language.language;
  if (platform === "android") return `Android's on-device recogniser, ${tag}`;
  const has = transcriber ? await transcriber.check(tag).catch(() => null) : null;
  const name = has?.state === "ready" ? "SpeechTranscriber" : "SFSpeechRecognizer (on-device)";
  const why = has?.state === "download" ? "; SpeechTranscriber's model isn't on this phone yet" : has?.state === "ready" ? "" : "; this phone has no SpeechTranscriber for it";
  return `${name}, ${tag}, iOS ${Platform.Version}${why}`;
}

export const phone: RunPhone = {
  recogniser: engines,
  platform,
  permit,
  permitted,
  languages,
  download,
  inFront: () => AppState.currentState === "active",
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
