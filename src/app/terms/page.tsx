import Link from "next/link";
import React from "react";
import GlobalHeader from "@/components/global-header";
import GlobalFooter from "@/components/global-footer";
import { createClient } from "@/utils/supabase/server";
import { TERMS_LAST_UPDATED, TERMS_PLACEHOLDER, TERMS_SECTIONS } from "./terms-content";

// /terms: the Terms of Service (linked from the app's About and Scribe screens
// and the footer). The text lives in ./terms-content.tsx.
export const metadata = {
  title: "Terms of Service | JustNoted",
  description: "The terms for using JustNoted.",
};

const H2 = "mt-8 pb-2 border-b border-[var(--color-border-primary)] font-semibold text-base";
const A = "text-[var(--color-accent)] font-medium hover:underline";

export default async function TermsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <>
      <GlobalHeader user={user} />
      <main className="flex-grow w-full pt-14">
        <div className="max-w-3xl mx-auto px-6 py-10 font-light leading-[1.65] text-[15px]">
          <h1 className="text-2xl font-semibold">
            Terms of Service for{" "}
            <span className="p-1 bg-[var(--color-accent)]">
              Just<span className="text-white">Noted</span>
            </span>
          </h1>
          {TERMS_LAST_UPDATED ? (
            <p className="mt-3 text-[var(--color-text-secondary)]">
              <span className="font-medium">Last updated:</span> {TERMS_LAST_UPDATED}
            </p>
          ) : null}
          {TERMS_PLACEHOLDER ? (
            <div
              role="note"
              data-testid="terms-placeholder"
              className="mt-6 rounded-md border-2 border-dashed border-[var(--color-danger-strong)] px-4 py-3 text-[14px] font-normal"
            >
              <strong>Placeholder, not the final terms.</strong> This page is a stand-in until the Terms of Service are published.
            </div>
          ) : null}
          {TERMS_SECTIONS.map((sec) => (
            <section key={sec.heading}>
              <h2 className={H2}>{sec.heading}</h2>
              {sec.paragraphs.map((p, i) => (
                <p key={i} className="mt-3">
                  {p}
                </p>
              ))}
            </section>
          ))}
          <p className="mt-8 text-[var(--color-text-secondary)]">
            See also the{" "}
            <Link href="/privacy-policy" className={A}>
              Privacy Policy
            </Link>{" "}
            and{" "}
            <Link href="/contact" className={A}>
              contact us
            </Link>
            .
          </p>
        </div>
      </main>
      <GlobalFooter />
    </>
  );
}
