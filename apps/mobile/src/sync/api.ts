import { createApiClient } from "@justnoted/api-client";
import { env } from "@/lib/env";
import { supabase } from "@/lib/supabase";

export const api = createApiClient({
  baseUrl: env.apiUrl,
  fetch: (url, init) => fetch(url, init),
  accessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
  // Local notes never leave the device (standalone): no guest API calls.
  guest: async () => {
    throw new Error("local notes don't use the guest API");
  },
});
