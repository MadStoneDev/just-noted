// "Never send audio anywhere": the promise on the sheet, held in the code.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AUDIO_PROMISE, problemText } from "./speak-rules";

const read = (f: string) => fs.readFileSync(path.join(__dirname, f), "utf8");
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");

describe("speech stays on the phone", () => {
  const src = code("recogniser.ts");
  it("every start asks for on-device recognition, with nothing turning it off", () => {
    expect(src.match(/requiresOnDeviceRecognition/g)).toHaveLength(1);
    expect(src).toContain("requiresOnDeviceRecognition: true");
    expect(src.match(/native\.start\(/g)).toHaveLength(1);
    expect(src).toContain("native.start({ ...OPTIONS, lang: language })");
  });
  it("Android is gated on the system's on-device recogniser, and never names another service", () => {
    expect(src).toContain("androidCanListen(Number(Platform.Version), onDevice())");
    expect(src).not.toContain("androidRecognitionServicePackage");
  });
  it("iOS 26's engine is the on-phone one: no file, no network, no other recogniser", () => {
    const dir = path.join(__dirname, "../../modules/jn-speech/ios");
    const swift = fs.readdirSync(dir).filter((f) => f.endsWith(".swift")).map((f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\/\/.*$/gm, "")).join("\n");
    expect(swift).toContain("SpeechTranscriber(locale:");
    expect(swift).not.toMatch(/SFSpeech|URLSession|URLRequest|AVAudioFile|ExtAudioFile|AVAudioRecorder|FileManager|https?:|print\(|NSLog|Logger/);
  });
  it("no audio file is ever made, and nothing here talks to a server", () => {
    expect(src).not.toMatch(/recordingOptions|persist/);
    for (const f of ["recogniser.ts", "speech-engine.ts", "speak-session.ts", "speak-rules.ts", "speak-run.ts", "speak-sheet.tsx"]) {
      expect(code(f), f).not.toMatch(/fetch\(|publicApi|accountApi|supabase|console\./i);
    }
  });
  it("the shared microphone prompt is true with or without Speak a note, and the same everywhere", () => {
    const plugins = JSON.parse(read("../../app.json")).expo.plugins as (string | [string, Record<string, string>])[];
    const mic = plugins.flatMap((p) => (Array.isArray(p) && p[1].microphonePermission ? [p[1].microphonePermission] : []));
    expect(mic).toHaveLength(3);
    expect(new Set(mic).size).toBe(1);
    expect(mic[0]).not.toMatch(/speak a note|into text|never uploaded/i);
    const speech = plugins.find((p) => Array.isArray(p) && p[0] === "expo-speech-recognition") as [string, Record<string, string>];
    expect(speech[1].speechRecognitionPermission).toContain("Audio stays on this phone");
  });
});

describe("what the sheet promises", () => {
  it("only about the audio, seen and read out; never that nothing is uploaded (the words can be)", () => {
    expect(AUDIO_PROMISE).toBe("Audio stays on this phone");
    const sheet = read("speak-sheet.tsx");
    expect(sheet).toContain("accessibilityLabel={AUDIO_PROMISE}");
    expect(sheet).toContain("{AUDIO_PROMISE}</Text>");
    for (const f of ["speak-sheet.tsx", "speak-rules.ts"]) expect(read(f), f).not.toMatch(/nothing is uploaded|never uploaded/i);
    for (const p of ["ios", "android"] as const) expect(problemText({ kind: "denied" }, p).message).toContain(AUDIO_PROMISE);
  });
});

describe("the patched recognition library (apps/mobile/patches)", () => {
  const kt = fs.readFileSync(
    path.join(__dirname, "../../../../node_modules/expo-speech-recognition/android/src/main/java/expo/modules/speechrecognition/ExpoSpeechRecognitionModule.kt"),
    "utf8",
  );
  it("is installed: creating a temporary recogniser can't crash the app, and no threads are left behind", () => {
    expect(kt).toContain("withTemporaryRecognizer(");
    expect(kt).not.toContain("newSingleThreadExecutor");
  });
  it("lets go of its recogniser on every way out of a download and a language check", () => {
    // onSuccess, onScheduled, onError; API 33's delayed one; the check's timeout, answer and error; a failure; module destroyed.
    expect(kt.match(/release\((recognizer|it)\)/g)!.length).toBeGreaterThanOrEqual(9);
    expect(kt.match(/recognizer\.destroy\(\)/g)).toHaveLength(1);
  });
});
