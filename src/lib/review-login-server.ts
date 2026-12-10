// Server wiring for reviewer sign-in (lib/review-login.ts): the real rate
// limiter and the admin API. Kept apart so review-login.ts stays testable
// without Redis or Supabase.

import { checkRateLimit } from "@/utils/rate-limit";
import { createServiceRoleClient } from "@/utils/supabase/server";
import type { ReviewDeps } from "@/lib/review-login";

export function reviewDeps(): ReviewDeps {
  return {
    rateLimit: checkRateLimit,
    mintTokenHash: async (email) => {
      const { data, error } = await createServiceRoleClient().auth.admin.generateLink({ type: "magiclink", email });
      if (error || !data?.properties?.hashed_token) {
        console.error("[auth] reviewer sign-in: generateLink failed:", error?.message);
        return null;
      }
      return data.properties.hashed_token;
    },
  };
}

/** The caller's IP, as the other rate-limited routes read it. */
export function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip")?.trim() || "unknown";
}
