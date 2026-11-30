// User-facing text for Supabase OTP errors, matching the website's wording
// (src/app/get-access/actions.ts). Raw messages are never shown.

export function otpErrorMessage(raw: string | undefined, stage: "send" | "verify"): string {
  const m = (raw ?? "").toLowerCase();
  if (m.includes("captcha")) return "Verification failed. Please complete the check again.";
  if (m.includes("rate limit") || m.includes("too many")) {
    return "Too many attempts. Please wait a few minutes before trying again.";
  }
  if (m.includes("network") || m.includes("fetch")) {
    return "Can't reach JustNoted. Check your connection and try again.";
  }
  if (stage === "send") {
    if (m.includes("invalid email")) return "Please enter a valid email address.";
    return "Authentication failed. Please try again.";
  }
  if (m.includes("expired")) return "This code has expired. Please request a new one.";
  if (m.includes("invalid") || m.includes("otp")) return "That code isn't right. Double-check and try again.";
  return "Verification failed. Please try again.";
}
