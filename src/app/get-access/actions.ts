"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/utils/supabase/server";
import { isReviewEmail, reviewSendAllowed, reviewSignIn, TOO_MANY_MESSAGE } from "@/lib/review-login";
import { clientIp, reviewDeps } from "@/lib/review-login-server";

type AuthResponse = {
  error: string | null;
  success: boolean;
  redirectTo?: string;
};
export async function handleAuth(formData: FormData): Promise<AuthResponse> {
  const email = formData.get("email") as string;
  const captchaToken = (formData.get("captchaToken") as string) || undefined;

  if (!email) {
    return {
      error: "Please enter your email.",
      success: false,
    };
  }

  // Store reviewer address (lib/review-login.ts): no email. The answer is the
  // same as a sent code, so the address isn't revealed as a reviewer one.
  if (isReviewEmail(email)) {
    const allowed = await reviewSendAllowed(clientIp(await headers()), reviewDeps().rateLimit);
    return allowed ? { error: null, success: true } : { error: TOO_MANY_MESSAGE, success: false };
  }

  try {
    const supabase = await createClient();

    const siteUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3045";

    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
        emailRedirectTo: `${siteUrl}/auth/confirm`,
        ...(captchaToken ? { captchaToken } : {}),
      },
    });

    if (error) {
      // Server-side only — surface the real cause; the client still gets a generic message.
      console.error("[auth] signInWithOtp failed:", {
        message: error.message,
        status: (error as { status?: number }).status,
        code: (error as { code?: string }).code,
      });

      if (error.message.includes("Invalid email")) {
        return {
          error: "Please enter a valid email address.",
          success: false,
        };
      }

      if (error.message.includes("rate limit")) {
        return {
          error:
            "Too many attempts. Please wait a few minutes before trying again.",
          success: false,
        };
      }

      // Return generic error message to client
      return {
        error: "Authentication failed. Please try again.",
        success: false,
      };
    }

    revalidatePath("/");

    return {
      error: null,
      success: true,
    };
  } catch (error: any) {
    console.error("[auth] signInWithOtp threw:", error?.message || error);
    return {
      error: "Authentication failed. Please try again.",
      success: false,
    };
  }
}

export async function verifyOtp(formData: FormData): Promise<AuthResponse> {
  const email = formData.get("email") as string;
  const otp = formData.get("otp") as string;

  if (!email || !otp) {
    return {
      error: "Missing email or verification code",
      success: false,
    };
  }

  try {
    const supabase = await createClient();

    const { error } = await supabase.auth.verifyOtp({
      email,
      token: otp,
      type: "email",
    });

    if (error) {
      console.error("[auth] verifyOtp failed:", {
        message: error.message,
        status: (error as { status?: number }).status,
        code: (error as { code?: string }).code,
      });

      if (error.message.includes("Invalid OTP")) {
        return {
          error: "That code isn't right. Double-check and try again.",
          success: false,
        };
      }

      if (error.message.includes("expired")) {
        return {
          error: "This code has expired. Please request a new one.",
          success: false,
        };
      }

      return {
        error: "Verification failed. Please try again.",
        success: false,
      };
    }

    revalidatePath("/");

    // Redirect to user profile after successful verification
    return {
      error: null,
      success: true,
      redirectTo: "/",
    };
  } catch (error: any) {
    console.error("[auth] verifyOtp threw:", error?.message || error);
    return {
      error: "Verification failed. Please try again.",
      success: false,
    };
  }
}

/**
 * Store reviewer sign-in (lib/review-login.ts): the fixed review code in place
 * of an emailed one. Creates the session cookie like verifyOtp.
 */
export async function verifyReviewCode(formData: FormData): Promise<AuthResponse> {
  const email = (formData.get("email") as string) || "";
  const code = (formData.get("code") as string) || "";
  if (!email || !code) return { error: "Missing email or code", success: false };

  try {
    const result = await reviewSignIn({ email, code, ip: clientIp(await headers()) }, reviewDeps());
    if (!result.ok) return { error: result.error, success: false };

    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ token_hash: result.tokenHash, type: "magiclink" });
    if (error) {
      console.error("[auth] reviewer sign-in: verifyOtp failed:", error.message);
      return { error: "Verification failed. Please try again.", success: false };
    }
    revalidatePath("/");
    return { error: null, success: true, redirectTo: "/" };
  } catch (error: any) {
    console.error("[auth] verifyReviewCode threw:", error?.message || error);
    return { error: "Verification failed. Please try again.", success: false };
  }
}
