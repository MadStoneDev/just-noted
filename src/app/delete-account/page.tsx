import Link from "next/link";
import React from "react";
import GlobalHeader from "@/components/global-header";
import GlobalFooter from "@/components/global-footer";
import { createClient } from "@/utils/supabase/server";

// /delete-account: the public page for account deletion requests (Google
// Play's "delete account URL"; also linked from the app's Delete account
// screen). Says how to delete from the app or the website, how to ask without
// either, and what is deleted and kept (as in the Privacy Policy).
export const metadata = {
  title: "Delete your account | JustNoted",
  description: "How to delete your JustNoted account and data, and what happens when you do.",
};

const H2 = "mt-8 pb-2 border-b border-[var(--color-border-primary)] font-semibold text-base";
const A = "text-[var(--color-accent)] font-medium hover:underline";

export default async function DeleteAccountPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const mail = (
    <a href="mailto:privacy@justnoted.app?subject=Delete%20my%20JustNoted%20account" className={A}>
      privacy@justnoted.app
    </a>
  );

  return (
    <>
      <GlobalHeader user={user} />
      <main className="flex-grow w-full pt-14">
        <div className="max-w-3xl mx-auto px-6 py-10 font-light leading-[1.65] text-[15px]">
          <h1 className="text-2xl font-semibold">Delete your JustNoted account</h1>
          <p className="mt-3">
            JustNoted (the website and the JustNoted app for Android and iPhone) is run by RAVENCI Solutions. You can delete your
            account and its data at any time, in any of these ways.
          </p>

          <h2 className={H2}>In the app</h2>
          <ol className="mt-3 space-y-1 list-decimal pl-5">
            <li>Open JustNoted and sign in to the account.</li>
            <li>
              Go to <span className="font-medium">Settings › Account › Delete account</span>.
            </li>
            <li>Type your account email to confirm, then tap Delete my account.</li>
          </ol>

          <h2 className={H2}>On the website</h2>
          <ol className="mt-3 space-y-1 list-decimal pl-5">
            <li>
              Sign in at{" "}
              <Link href="/settings?section=Account" className={A}>
                justnoted.app
              </Link>
              .
            </li>
            <li>
              Go to <span className="font-medium">Settings › Account › Delete account</span>.
            </li>
            <li>Type your account email to confirm.</li>
          </ol>

          <h2 className={H2}>Without signing in</h2>
          <p className="mt-3">
            Email {mail} from the email address of the account, with the subject &ldquo;Delete my JustNoted account&rdquo;. We reply to
            confirm it&apos;s you, then schedule the deletion, usually within 7 days.
          </p>

          <h2 className={H2}>What happens</h2>
          <ul className="mt-3 space-y-2 list-disc pl-5">
            <li>
              Your account is scheduled for deletion and closed straight away. For <span className="font-medium">30 days</span> you can
              restore it by signing in; after that it can&apos;t be undone.
            </li>
            <li>
              Then we permanently delete your account details, notes, notebooks, tags, version history, shares, uploaded files and
              settings. Chat messages you sent in other people&apos;s shared notes stay, shown as &ldquo;Deleted user&rdquo;; files you
              uploaded to them are deleted.
            </li>
            <li>
              A subscription bought on the website is cancelled when you ask. A subscription bought in the App Store or Google Play
              isn&apos;t: cancel it in the store, or it keeps renewing.
            </li>
            <li>
              Kept afterwards: a minimal deletion record (your user id and dates, no email) for 12 months; billing records for as long
              as tax law requires (usually 5 years in Australia). Deleted data can stay in backups for about 30 days until they&apos;re
              overwritten.
            </li>
            <li>Notes kept only on a device (not in your account) aren&apos;t on our servers: uninstalling the app deletes them.</li>
          </ul>

          <p className="mt-8 text-[var(--color-text-secondary)]">
            More in the{" "}
            <Link href="/privacy-policy" className={A}>
              Privacy Policy
            </Link>
            .
          </p>
        </div>
      </main>
      <GlobalFooter />
    </>
  );
}
