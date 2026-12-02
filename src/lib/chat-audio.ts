// Voice messages that play everywhere (iPhones included). iOS can't play the
// WebM/Opus (or Ogg) audio Chrome and Firefox record, so:
//  - the web records AAC in MP4 when the browser can (Safari; Chrome on most
//    desktops): recordingMimeFor;
//  - anything else is converted on the server to AAC/M4A with ffmpeg, when the
//    message is sent, and on first play for older messages: playableAudio.
// ffmpeg is a system package in the deploy image (railpack.json), or the
// binary at FFMPEG_PATH. Without it the original is kept (it still plays on
// Android and desktop browsers) and the server log says why, once.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { baseMime, needsConversion } from "@/lib/chat-media";

export { needsConversion, recordingMimeFor, RECORDING_MIMES } from "@/lib/chat-media";

/** The converted file's key: same place, .m4a. */
export function convertedKey(key: string): string {
  return key.replace(/\.[a-z0-9]+$/i, "") + ".m4a";
}

export type Convert = (input: Buffer) => Promise<Buffer>;

/** ffmpeg: any audio in → AAC 96 kb/s in an MP4 (.m4a) with the index up front, so it streams. */
export const ffmpegToM4a: Convert = async (input) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "jn-audio-"));
  const src = path.join(dir, "in");
  const out = path.join(dir, "out.m4a");
  try {
    await fs.writeFile(src, input);
    await new Promise<void>((resolve, reject) => {
      const p = spawn(process.env.FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-vn", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out], {
        stdio: ["ignore", "ignore", "pipe"],
      });
      let err = "";
      p.stderr.on("data", (d) => (err += String(d)).length > 2000 && (err = err.slice(-2000)));
      const timer = setTimeout(() => p.kill("SIGKILL"), 60_000);
      p.on("error", (e) => (clearTimeout(timer), reject(e)));
      p.on("close", (code) => (clearTimeout(timer), code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err.trim().slice(0, 300)}`))));
    });
    return await fs.readFile(out);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
};

/** What playableAudio needs from storage. */
export interface AudioStore {
  get(key: string): Promise<Buffer | null>;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
}

let warned = false;

/**
 * Make a voice message playable everywhere: when it's WebM/Ogg, convert it to
 * M4A, store that, and remove the original. Returns the key and type to keep
 * (the original's when it needs nothing, or the conversion failed).
 */
export async function playableAudio(
  store: AudioStore,
  media: { key: string; mime: string },
  convert: Convert = ffmpegToM4a,
): Promise<{ key: string; mime: string; converted: boolean }> {
  const keep = { key: media.key, mime: baseMime(media.mime), converted: false };
  if (!needsConversion(media.mime)) return keep;
  const input = await store.get(media.key);
  if (!input) return keep;
  let output: Buffer;
  try {
    output = await convert(input);
  } catch (e) {
    if (!warned) {
      warned = true;
      console.error(`[chat-audio] couldn't convert a voice message for iPhones (is ffmpeg installed? FFMPEG_PATH): ${(e as Error).message}`);
    }
    return keep;
  }
  if (!output.length) return keep;
  const key = convertedKey(media.key);
  await store.put(key, output, "audio/mp4");
  await store.remove(media.key);
  return { key, mime: "audio/mp4", converted: true };
}
