// Dev-only: logs every Supabase Auth request the app makes (method, URL
// without its query string, status, time, which gateway answered) to the
// console, which Metro prints. For diagnosing "which backend did that sign-in
// code request actually go to". Never logs bodies, tokens or the email; for
// /otp it says only whether a captcha token was sent.
//
// Pure apart from the injected fetch and logger, so it's tested.

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return (input as Request).url;
}

function captchaNote(path: string, body: unknown): string {
  if (!/\/otp$/.test(path) || typeof body !== "string") return "";
  try {
    const token = (JSON.parse(body) as { gotrue_meta_security?: { captcha_token?: string } }).gotrue_meta_security?.captcha_token;
    return token ? " captcha=sent" : " captcha=none";
  } catch {
    return "";
  }
}

/** A refused localhost connection on a phone almost always means the adb reverse rule is missing. */
function localhostHint(url: string, msg: string): string {
  let host = "";
  let port = "";
  try {
    const u = new URL(url);
    host = u.hostname;
    port = u.port;
  } catch {
    return "";
  }
  if (!/^(localhost|127\.0\.0\.1)$/.test(host) || !/connect|refused/i.test(msg)) return "";
  return ` (nothing listens on the phone's localhost:${port}: is \`adb reverse tcp:${port} tcp:${port}\` set? \`npm run mobile:local-stack\` sets it and puts it back after a USB reset)`;
}

export function authDebugFetch(inner: FetchLike, log: (line: string) => void, now: () => number = Date.now): FetchLike {
  return async (input, init) => {
    const raw = urlOf(input);
    if (!raw.includes("/auth/v1/")) return inner(input, init);
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? (input as Request).method : "GET")).toUpperCase();
    const clean = raw.split("?")[0];
    const path = clean.replace(/^.*\/auth\/v1/, "");
    const extra = captchaNote(path, init?.body);
    const t0 = now();
    try {
      const res = await inner(input, init);
      const ms = now() - t0;
      const via = res.headers.get("via") ?? res.headers.get("server") ?? "?";
      let detail = "";
      if (!res.ok) {
        try {
          const j = (await res.clone().json()) as { error_code?: string; code?: string | number; msg?: string; message?: string; error_description?: string };
          detail = ` ${j.error_code ?? j.code ?? ""} ${(j.msg ?? j.message ?? j.error_description ?? "").slice(0, 160)}`.trimEnd();
        } catch {
          // not JSON
        }
      }
      log(`[auth] ${method} ${clean} → ${res.status} (${ms} ms, via ${via})${extra}${detail}`);
      return res;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log(`[auth] ${method} ${clean} → FAILED after ${now() - t0} ms: ${msg}${extra}${localhostHint(clean, msg)}`);
      throw e;
    }
  };
}
