import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@justnoted/api-client";
import { canSubmit, chatErrorText, composerPlaceholder, draftError, durationLabel, pickedImageKind, quoteText, textError } from "./chat-rules";

const idle = { text: "", draft: null, editing: null, sending: false, uploading: false, recording: false };
const draft = { uri: "file:///a.jpg", kind: "image" as const, mime: "image/jpeg", size: 10 };

describe("chat composer (the web's rules)", () => {
  it("sends text or an attachment, never while busy; an edit needs text", () => {
    expect(canSubmit(idle)).toBe(false);
    expect(canSubmit({ ...idle, text: "  hi " })).toBe(true);
    expect(canSubmit({ ...idle, draft })).toBe(true);
    expect(canSubmit({ ...idle, text: "hi", sending: true })).toBe(false);
    expect(canSubmit({ ...idle, text: "hi", recording: true })).toBe(false);
    expect(canSubmit({ ...idle, draft, editing: { id: "m" } as ChatMessage })).toBe(false);
  });

  it("the web's placeholder", () => {
    expect(composerPlaceholder(idle)).toBe("Message…");
    expect(composerPlaceholder({ ...idle, draft })).toBe("Add a caption, or just send…");
    expect(composerPlaceholder({ ...idle, recording: true })).toBe("Recording…");
    expect(composerPlaceholder({ ...idle, uploading: true })).toBe("Uploading…");
  });

  it("text and file limits read as the server's", () => {
    expect(textError("   ")).toBe("Message is empty");
    expect(textError("x".repeat(4001))).toBe("Message is too long");
    expect(textError("fine")).toBeNull();
    expect(draftError({ kind: "image", size: 9 * 1024 * 1024 })).toBe("File is too large (max 8MB)");
    expect(draftError({ kind: "audio", size: 9 * 1024 * 1024 })).toBeNull();
    expect(draftError({ kind: "gif", size: 0 })).toBe("Empty file");
  });

  it("a GIF stays a GIF; other photos are re-encoded", () => {
    expect(pickedImageKind("image/gif")).toBe("gif");
    expect(pickedImageKind(null, "funny.GIF")).toBe("gif");
    expect(pickedImageKind("image/heic", "IMG_1.HEIC")).toBe("image");
  });

  it("offline says so; otherwise the server's words", () => {
    expect(chatErrorText({ status: 0 }, "x")).toBe("Chat needs a connection. Try again when you're online.");
    expect(chatErrorText({ status: 403, error: "Chat is read-only" }, "x")).toBe("Chat is read-only");
    expect(chatErrorText({ status: 400 }, "Couldn't send the message")).toBe("Couldn't send the message");
  });

  it("small labels", () => {
    expect(durationLabel(7400)).toBe("0:07");
    expect(durationLabel(65_000)).toBe("1:05");
    expect(quoteText({ relStart: "a", relEnd: "b", quote: " two\n lines " })).toBe("two lines");
  });
});
