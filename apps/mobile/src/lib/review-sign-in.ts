// Store reviewer sign-in (the website's lib/review-login.ts): App Store and
// Google Play reviewers can't receive an emailed code, so a listed address may
// sign in with a fixed review code instead. The website checks the code and
// returns a normal Supabase session; the sign-in screen then sets it on its
// sign-in client and carries on as after verifyOtp. No email is sent to a
// reviewer address (the website's send-email hook drops it).

export type ReviewSignInResult =
  | { ok: true; accessToken: string; refreshToken: string }
  | { ok: false; error: string };

const GENERIC = "Verification failed. Please try again.";

export async function requestReviewSession(
  apiUrl: string,
  email: string,
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ReviewSignInResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${apiUrl}/api/auth/review-sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email.trim().toLowerCase(), code: code.trim() }),
    });
  } catch {
    return { ok: false, error: "Can't reach JustNoted. Check your connection and try again." };
  }
  let body: { access_token?: unknown; refresh_token?: unknown; error?: unknown } = {};
  try {
    body = await res.json();
  } catch {
    // fall through to the status-based message
  }
  if (res.ok && typeof body.access_token === "string" && typeof body.refresh_token === "string") {
    return { ok: true, accessToken: body.access_token, refreshToken: body.refresh_token };
  }
  if (res.status === 429) return { ok: false, error: "Too many attempts. Please wait a few minutes before trying again." };
  if (res.status === 400) return { ok: false, error: "That code isn't right. Double-check and try again." };
  return { ok: false, error: typeof body.error === "string" && res.status < 500 ? body.error : GENERIC };
}
