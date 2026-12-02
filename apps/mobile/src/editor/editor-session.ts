// "Opening a note is never an edit" for the WebView editor (PLAN.md §2): the
// same decideEditorChange the web runs (packages/core), fed by the bridge's
// `loaded` / `inputSeen` / `change` messages in the order the editor sent them.
//
// One session per load of a note into the editor. Pure, so it's tested.
import { decideEditorChange } from "@justnoted/core/editor-save-decision";

export type ChangeOutcome = "persist" | "adopt" | "unchanged";

export class EditorSession {
  private baseline: string;
  private mountedAt: number | null = null;
  private awaitingLoadEmission: boolean;
  private userInput = false;

  constructor(
    readonly noteId: string,
    /** The note's stored text (what the editor was loaded with). */
    stored: string,
    private readonly now: () => number = Date.now,
  ) {
    this.baseline = stored;
    this.awaitingLoadEmission = stored.trim().length > 0;
  }

  loaded(): void {
    this.mountedAt = this.now();
  }

  inputSeen(): void {
    this.userInput = true;
  }

  get hadInput(): boolean {
    return this.userInput;
  }

  /** Text that arrived from elsewhere (peers' edits in a shared doc): the new baseline, not an edit. */
  adopt(markdown: string): void {
    this.baseline = markdown;
    this.awaitingLoadEmission = false;
  }

  /** A `change` from the editor: persist it, adopt it as the baseline, or nothing. */
  change(markdown: string): ChangeOutcome {
    const d = decideEditorChange({
      value: markdown,
      baseline: this.baseline,
      awaitingLoadEmission: this.awaitingLoadEmission,
      userInputSinceMount: this.userInput,
      msSinceMount: this.mountedAt === null ? 0 : this.now() - this.mountedAt,
    });
    this.awaitingLoadEmission = false;
    if (d.adoptBaseline) {
      this.baseline = markdown;
      return "adopt";
    }
    if (d.persist) {
      this.baseline = markdown;
      return "persist";
    }
    // Back on the baseline: still written, so a queued save of the undone
    // edit carries the text the user sees (the web drops the pending save).
    return d.backToBaseline && this.userInput ? "persist" : "unchanged";
  }
}
