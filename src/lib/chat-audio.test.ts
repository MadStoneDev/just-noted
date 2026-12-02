import { describe, expect, it, vi } from "vitest";
import { convertedKey, needsConversion, playableAudio, recordingMimeFor, type AudioStore } from "./chat-audio";

function store(initial: Record<string, Buffer>) {
  const objects = new Map(Object.entries(initial));
  const types = new Map<string, string>();
  const s: AudioStore = {
    get: async (k) => objects.get(k) ?? null,
    put: async (k, b, t) => void (objects.set(k, b), types.set(k, t)),
    remove: async (k) => void objects.delete(k),
  };
  return { s, objects, types };
}

describe("voice messages that play on iPhones", () => {
  it("records AAC in MP4 when the browser can, otherwise WebM/Ogg (converted on the server)", () => {
    const safari = (m: string) => m.startsWith("audio/mp4");
    const chromeLinux = (m: string) => m.startsWith("audio/webm");
    const firefox = (m: string) => m.startsWith("audio/ogg") || m === "audio/webm;codecs=opus";
    expect(recordingMimeFor(safari)).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(recordingMimeFor(chromeLinux)).toBe("audio/webm;codecs=opus");
    expect(recordingMimeFor(firefox)).toBe("audio/webm;codecs=opus");
    expect(recordingMimeFor(() => false)).toBeNull();
    expect(recordingMimeFor(() => { throw new Error("no MediaRecorder"); })).toBeNull();
  });

  it("only WebM and Ogg need converting", () => {
    expect(needsConversion("audio/webm;codecs=opus")).toBe(true);
    expect(needsConversion("audio/ogg")).toBe(true);
    expect(needsConversion("audio/mp4")).toBe(false);
    expect(needsConversion("audio/mpeg")).toBe(false);
    expect(convertedKey("chat/n1/abc.webm")).toBe("chat/n1/abc.m4a");
  });

  it("converts WebM to M4A, stores it as audio/mp4 and removes the original", async () => {
    const { s, objects, types } = store({ "chat/n1/a.webm": Buffer.from("webm-bytes") });
    const convert = vi.fn(async (b: Buffer) => Buffer.from(`m4a(${b})`));
    const r = await playableAudio(s, { key: "chat/n1/a.webm", mime: "audio/webm;codecs=opus" }, convert);
    expect(r).toEqual({ key: "chat/n1/a.m4a", mime: "audio/mp4", converted: true });
    expect(objects.get("chat/n1/a.m4a")?.toString()).toBe("m4a(webm-bytes)");
    expect(types.get("chat/n1/a.m4a")).toBe("audio/mp4");
    expect(objects.has("chat/n1/a.webm")).toBe(false);
  });

  it("keeps the original when it already plays, is missing, or ffmpeg fails", async () => {
    const { s, objects } = store({ "chat/n1/a.webm": Buffer.from("x"), "chat/n1/b.m4a": Buffer.from("y") });
    const convert = vi.fn(async () => Buffer.from("out"));
    expect(await playableAudio(s, { key: "chat/n1/b.m4a", mime: "audio/mp4" }, convert)).toEqual({ key: "chat/n1/b.m4a", mime: "audio/mp4", converted: false });
    expect(await playableAudio(s, { key: "chat/n1/gone.webm", mime: "audio/webm" }, convert)).toMatchObject({ key: "chat/n1/gone.webm", converted: false });
    expect(convert).not.toHaveBeenCalled();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = async () => { throw new Error("spawn ffmpeg ENOENT"); };
    expect(await playableAudio(s, { key: "chat/n1/a.webm", mime: "audio/webm" }, failing)).toMatchObject({ key: "chat/n1/a.webm", converted: false });
    expect(objects.has("chat/n1/a.webm")).toBe(true);
    expect(err).toHaveBeenCalledOnce();
    err.mockRestore();
  });
});
