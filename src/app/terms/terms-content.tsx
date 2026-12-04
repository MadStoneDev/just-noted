// The Terms of Service text, kept apart from the page so it can be replaced in
// one place. PLACEHOLDER until the real terms are supplied: TERMS_PLACEHOLDER
// is true, and the page shows a clear "not final" notice. When the terms
// arrive, replace TERMS_SECTIONS with them, set TERMS_LAST_UPDATED, and set
// TERMS_PLACEHOLDER to false (src/app/terms/terms.test.ts checks the notice
// follows the flag).

export const TERMS_PLACEHOLDER = true;
export const TERMS_LAST_UPDATED: string | null = null;

export interface TermsSection {
  heading: string;
  paragraphs: string[];
}

export const TERMS_SECTIONS: TermsSection[] = [
  {
    heading: "Placeholder",
    paragraphs: [
      "The Terms of Service for JustNoted are being finalised and will be published on this page.",
      "Until then, your use of JustNoted is covered by our Privacy Policy and, for purchases made in the iOS app, Apple's standard licensed application end user licence agreement.",
      "Questions in the meantime? Get in touch through the contact page.",
    ],
  },
];
