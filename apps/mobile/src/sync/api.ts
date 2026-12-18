import { createApiClient, type ApiClient } from "@justnoted/api-client";
import { env } from "@/lib/env";
import { accountClient } from "@/lib/supabase";
import { tokenFor } from "./token-guard";

/** For the public routes (GET /config): no account, no token. */
export const publicApi: ApiClient = createApiClient({
  baseUrl: env.apiUrl,
  fetch: (url, init) => fetch(url, init),
  accessToken: async () => null,
});

/**
 * The /api/v1 client for ONE account, sending only that account's own access
 * token: each account's outbox is sent through its own client, so a queued
 * write can never go out under another account (the web's B7 guard, made
 * structural; tokenFor checks it once more).
 */
export function accountApi(userId: string): ApiClient {
  return createApiClient({
    baseUrl: env.apiUrl,
    fetch: (url, init) => fetch(url, init),
    accessToken: async () => tokenFor(userId, (await accountClient(userId).auth.getSession()).data.session),
  });
}
