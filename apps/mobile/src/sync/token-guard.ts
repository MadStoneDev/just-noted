// The last check before a write leaves the phone: the token must belong to the
// account whose outbox the write is in. Otherwise no token (the write stays
// queued and is retried), never another account's. Pure, so it's tested.
export function tokenFor(
  accountId: string,
  session: { access_token?: string; user?: { id?: string } } | null | undefined,
): string | null {
  if (!session?.access_token || session.user?.id !== accountId) return null;
  return session.access_token;
}
