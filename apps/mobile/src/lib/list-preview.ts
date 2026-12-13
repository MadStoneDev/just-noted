// The excerpt under a note's title in the app's lists (notes panel, notebook
// cards, trash): the shared notePreview (packages/core), given the note's
// title so a first heading repeating it is left out. Blocks are separated
// by " · ", as on the website.
import { notePreview, type CombinedNote } from "@justnoted/core";

export function listPreview(note: Pick<CombinedNote, "content" | "contentFormat" | "title">, maxLength: number): string {
  return notePreview(note.content, { format: note.contentFormat, maxLength, title: note.title });
}
