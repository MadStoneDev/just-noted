import { createApiClient } from "@justnoted/api-client";
import { env } from "@/lib/env";
import { supabase } from "@/lib/supabase";

export const api = createApiClient({
  baseUrl: env.apiUrl,
  fetch: (url, init) => fetch(url, init),
  accessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
});
