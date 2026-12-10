import { NextResponse } from "next/server";
import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import { reviewSignIn } from "@/lib/review-login";
import { clientIp, reviewDeps } from "@/lib/review-login-server";

// POST /api/auth/review-sign-in  {email, code} → {access_token, refresh_token}
//
// The app's reviewer sign-in (lib/review-login.ts). The app sets the returned
// session on its sign-in client, as it does after verifyOtp. Any address
// that isn't a reviewer address, the feature being off and a wrong code all
// answer 400 with the same message as a wrong emailed code.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { email?: unknown; code?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const email = typeof body.email === "string" ? body.email : "";
  const code = typeof body.code === "string" ? body.code : "";

  const result = await reviewSignIn({ email, code, ip: clientIp(req.headers) }, reviewDeps());
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  // Verify the token hash on a throwaway anon client: the session goes back
  // to the app, nothing is stored here.
  const anon = createSupabaseJsClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await anon.auth.verifyOtp({ token_hash: result.tokenHash, type: "magiclink" });
  if (error || !data.session) {
    console.error("[auth] reviewer sign-in: verifyOtp failed:", error?.message);
    return NextResponse.json({ error: "Verification failed. Please try again." }, { status: 500 });
  }
  return NextResponse.json(
    { access_token: data.session.access_token, refresh_token: data.session.refresh_token },
    { headers: { "Cache-Control": "no-store" } },
  );
}
