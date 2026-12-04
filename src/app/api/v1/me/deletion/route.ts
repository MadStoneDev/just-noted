// The app's in-app account deletion (store requirement), running the web's own
// code (app/actions/accountActions) as the bearer user:
// GET    {success, pending, purgeAt}             the account's scheduled deletion, if any
// POST   {confirm: "<account email>"}            schedule it (30-day grace; Stripe is cancelled first)
//        → {success, purgeAt} | 400 {error}
// DELETE                                         restore the account (cancel the deletion)
// A store subscription (App Store / Google Play) can't be cancelled from here:
// the app warns the user before they confirm, as the web does.
import { cancelAccountDeletion, getAccountDeletionState, requestAccountDeletion } from "@/app/actions/accountActions";
import { fail, json, readJson, withUserScope } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withUserScope(req, "me:deletion", async () => json({ success: true, ...(await getAccountDeletionState()) }));
}

export async function POST(req: Request) {
  return withUserScope(req, "me:deletion", async () => {
    const body = await readJson(req);
    const confirm = typeof body?.confirm === "string" ? body.confirm : "";
    const r = await requestAccountDeletion(confirm);
    if (!r.success) return fail(/email/i.test(r.error ?? "") ? 400 : 500, r.error ?? "Couldn't schedule the deletion.");
    return json({ success: true, purgeAt: r.purgeAt ?? null });
  });
}

export async function DELETE(req: Request) {
  return withUserScope(req, "me:deletion", async () => {
    const r = await cancelAccountDeletion();
    return r.success ? json({ success: true }) : fail(500, "Couldn't restore your account. Please try again.");
  });
}
