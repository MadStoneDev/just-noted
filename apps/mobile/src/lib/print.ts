// PDF and print from the "…" menu (milestone e): the note as the editor
// renders it (editor/html-bus.ts), printed by the OS (expo-print: its print
// dialog also offers "Save as PDF"), or written to a PDF file and handed to
// the share sheet (expo-sharing).
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { noteHtml } from "@/editor/html-bus";
import { printableHtml } from "./print-html";

async function page(noteId: string, title: string): Promise<string | null> {
  const body = await noteHtml(noteId);
  return body === null ? null : printableHtml(title, body);
}

export async function printNote(noteId: string, title: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const html = await page(noteId, title);
  if (!html) return { ok: false, error: "Open the note first, then print it." };
  try {
    await Print.printAsync({ html });
    return { ok: true };
  } catch (e) {
    // Cancelling the dialog isn't a failure.
    if (/cancel/i.test(String(e))) return { ok: true };
    return { ok: false, error: String(e instanceof Error ? e.message : e) };
  }
}

export async function shareNotePdf(noteId: string, title: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const html = await page(noteId, title);
  if (!html) return { ok: false, error: "Open the note first, then export it." };
  try {
    const { uri } = await Print.printToFileAsync({ html });
    if (!(await Sharing.isAvailableAsync())) return { ok: false, error: "Sharing files isn't available on this phone." };
    await Sharing.shareAsync(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: `${title.trim() || "Untitled"}.pdf` });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e instanceof Error ? e.message : e) };
  }
}
