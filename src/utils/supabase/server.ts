import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The mobile API (/api/v1, bearer token, no cookies) runs some of the web's
 * server-action code as is (sharing, for one). Inside `runAsBearer`, the
 * client below is the caller's bearer client (acting as them, under RLS, and
 * answering `auth.getUser()` with the verified user) instead of the cookie
 * client. Outside it, nothing changes.
 */
const bearerScope = new AsyncLocalStorage<{ client: unknown }>();

export function runAsBearer<T>(client: unknown, fn: () => Promise<T>): Promise<T> {
  return bearerScope.run({ client }, fn);
}

export async function createClient() {
  const scoped = bearerScope.getStore();
  if (scoped) return scoped.client as ReturnType<typeof createServerClient>;
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    },
  );
}

/**
 * Creates a Supabase client with service role privileges.
 * Use this ONLY for server-side operations that need to bypass RLS:
 * - Webhook handlers (Stripe)
 * - Admin cleanup tasks
 * - Background jobs
 *
 * NEVER expose this client to client-side code or use for user-initiated requests.
 */
export function createServiceRoleClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Missing Supabase URL or service role key");
  }

  return createSupabaseJsClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
