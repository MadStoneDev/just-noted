// Where the microphones are, held in the code: one for a new note, beside New
// note in the rail, and one in the formatting bar whenever a note is edited.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

describe("the new-note microphone", () => {
  it("is in the rail, next to New note, only when switched on", () => {
    expect(read("navigation/rail.tsx")).toMatch(/\{onSpeak \? <RailButton icon=\{IconMicrophone\}[^\n]*: null\}\n\s*<RailButton icon=\{IconPlus\} label="New note"/);
    expect(read("app/index.tsx")).toContain("const onSpeak = speakOn ?");
  });
  it("is nowhere on the side panels or the notes list", () => {
    expect(read("navigation/panels.tsx")).not.toMatch(/speak|microphone/i);
  });
});

describe("the microphone in an open note", () => {
  const editor = read("editor/note-editor.tsx");
  it("the bar shows while the text or the title has the keyboard (0.5.16: not in the title)", () => {
    expect(editor).toContain("const editing = focused || inTitle;");
    expect(editor).toContain("{editing ? (\n          <Animated.View style={[styles.bar,");
    expect(editor).toContain("barShown.value = editing ? 1 : 0;");
    expect(editor).toMatch(/case "titleFocus":\s+setInTitle\(true\)/);
    expect(editor).toMatch(/case "titleDone":\s+setInTitle\(false\)/);
  });
  it("is in it wherever the note can be edited and the switch is on, outside the scrolling buttons", () => {
    expect(editor).toContain("onSpeak={speakOn && !readOnly ? openSpeak : null}");
    const bar = read("editor/format-bar.tsx");
    expect(bar.indexOf('testID="speak-into-note"')).toBeGreaterThan(bar.indexOf("</ScrollView>"));
  });
});
