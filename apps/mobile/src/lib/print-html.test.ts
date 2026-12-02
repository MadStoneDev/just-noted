import { describe, expect, it } from "vitest";
import { pdfFileName, printableHtml } from "./print-html";

describe("printable note", () => {
  it("puts the (escaped) title above the editor's HTML", () => {
    const html = printableHtml("Plans <draft> & ideas", "<p>Hello</p>");
    expect(html).toContain("<title>Plans &lt;draft&gt; &amp; ideas</title>");
    expect(html).toContain('<h1 class="jn-title">Plans &lt;draft&gt; &amp; ideas</h1><p>Hello</p>');
    expect(printableHtml("  ", "")).toContain('<h1 class="jn-title">Untitled</h1>');
  });

  it("names the PDF after the note", () => {
    expect(pdfFileName("Q3: plan/review?")).toBe("Q3 plan review.pdf");
    expect(pdfFileName("")).toBe("Untitled.pdf");
  });
});
