// "Never send audio anywhere": the promise on the sheet, held in the code.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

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
  it("no audio file is ever made, and nothing here talks to a server", () => {
    expect(src).not.toMatch(/recordingOptions|persist/);
    for (const f of ["recogniser.ts", "speak-session.ts", "speak-rules.ts", "speak-sheet.tsx"]) {
      expect(code(f), f).not.toMatch(/fetch\(|publicApi|accountApi|supabase|console\./i);
    }
  });
  it("the system prompts say so too, the same wherever the microphone is asked for", () => {
    const plugins = JSON.parse(read("../../app.json")).expo.plugins as (string | [string, Record<string, string>])[];
    const mic = plugins.flatMap((p) => (Array.isArray(p) && p[1].microphonePermission ? [p[1].microphonePermission] : []));
    expect(mic).toHaveLength(3);
    expect(new Set(mic).size).toBe(1);
    expect(mic[0]).toContain("never uploaded");
    const speech = plugins.find((p) => Array.isArray(p) && p[0] === "expo-speech-recognition") as [string, Record<string, string>];
    expect(speech[1].speechRecognitionPermission).toContain("never uploaded");
  });
});
