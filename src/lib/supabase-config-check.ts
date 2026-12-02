// Is the Supabase configuration plausible? Checked when the server starts
// (src/instrumentation.ts), at build time (next.config.ts), and whenever the
// API can't verify a sign-in, so a broken value shows up in the logs as what it
// is. On 2026-12-03 the anon key in Coolify was overwritten with the text
// "this is": every sign-in and every API call failed, and the logs only said
// "User not authenticated".
//
// Never logs a value: only which setting is wrong and why (its length, its
// shape). Pure, so it's tested.

export interface ConfigProblem {
  /** The setting's name, e.g. NEXT_PUBLIC_SUPABASE_ANON_KEY. */
  name: string;
  /** What's wrong with it, without the value. */
  problems: string[];
}

function decodeJwtPayload(part: string): Record<string, unknown> | null {
  try {
    const json = Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const v = JSON.parse(json);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** What's wrong with a Supabase API key (anon or service role), or [] when it looks right. */
export function keyProblems(value: string | undefined, expectedRole: "anon" | "service_role"): string[] {
  if (value === undefined || value === "") return ["it isn't set"];
  const out: string[] = [];
  if (/\s/.test(value)) out.push("it contains spaces or line breaks");
  if (/^["']|["']$/.test(value)) out.push("it starts or ends with a quote mark");
  // Supabase's newer key format (sb_publishable_… / sb_secret_…) isn't a JWT.
  const newFormat = expectedRole === "anon" ? /^sb_publishable_[A-Za-z0-9_-]{20,}$/ : /^sb_secret_[A-Za-z0-9_-]{20,}$/;
  if (newFormat.test(value)) return out;
  if (value.length < 100) out.push(`it's only ${value.length} characters long (a Supabase key is a JWT of 150+)`);
  const parts = value.trim().split(".");
  if (parts.length !== 3 || !parts[0].startsWith("eyJ")) {
    out.push("it isn't a JWT (three dot-separated parts starting with eyJ)");
    return out;
  }
  const payload = decodeJwtPayload(parts[1]);
  if (!payload) {
    out.push("its JWT payload can't be decoded");
    return out;
  }
  if (payload.role !== expectedRole) {
    out.push(`its role is ${JSON.stringify(payload.role ?? null)}, not "${expectedRole}"${payload.role === "service_role" ? " (the service key must never be public)" : ""}`);
  }
  if (typeof payload.exp === "number" && payload.exp * 1000 < Date.now()) out.push("it has expired");
  return out;
}

/** What's wrong with the Supabase URL, or [] when it looks right. */
export function urlProblems(value: string | undefined): string[] {
  if (value === undefined || value === "") return ["it isn't set"];
  const out: string[] = [];
  if (/\s/.test(value)) out.push("it contains spaces or line breaks");
  let u: URL | null = null;
  try {
    u = new URL(value.trim());
  } catch {
    out.push("it isn't a URL");
  }
  if (u && u.protocol !== "https:" && u.protocol !== "http:") out.push("it isn't http(s)");
  if (u && /\/(rest|auth|realtime)\/v1/.test(u.pathname)) out.push("it includes an API path (use the project's base URL)");
  return out;
}

/**
 * Every Supabase setting that looks wrong. `env` defaults to process.env; the
 * NEXT_PUBLIC_* values are read literally so Next inlines what this build has.
 */
export function supabaseConfigProblems(env?: Record<string, string | undefined>): ConfigProblem[] {
  const e = env ?? {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const out: ConfigProblem[] = [];
  const add = (name: string, problems: string[]) => problems.length && out.push({ name, problems });
  add("NEXT_PUBLIC_SUPABASE_URL", urlProblems(e.NEXT_PUBLIC_SUPABASE_URL));
  add("NEXT_PUBLIC_SUPABASE_ANON_KEY", keyProblems(e.NEXT_PUBLIC_SUPABASE_ANON_KEY, "anon"));
  // The service key is server-only and optional in some environments (a missing
  // one is reported by the features that need it); a wrong-looking one isn't.
  if (e.SUPABASE_SERVICE_ROLE_KEY !== undefined && e.SUPABASE_SERVICE_ROLE_KEY !== "") {
    add("SUPABASE_SERVICE_ROLE_KEY", keyProblems(e.SUPABASE_SERVICE_ROLE_KEY, "service_role"));
    if (e.SUPABASE_SERVICE_ROLE_KEY === e.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      out.push({ name: "SUPABASE_SERVICE_ROLE_KEY", problems: ["it's the same as the anon key"] });
    }
  }
  return out;
}

/** The log message for problems (no values), or null when everything looks right. */
export function configErrorMessage(problems: ConfigProblem[], where: string): string | null {
  if (!problems.length) return null;
  const lines = problems.map((p) => `  - ${p.name}: ${p.problems.join("; ")}`);
  return [
    `[config] SUPABASE CONFIGURATION LOOKS WRONG (${where}). Sign-in, sync and the app's /api/v1 will fail until it's fixed:`,
    ...lines,
    "  Fix it in Coolify (NEXT_PUBLIC_* are build variables: redeploy with a rebuild), then check /api/health.",
  ].join("\n");
}

let reported = false;
/** Log the problems once per process (start-up, or the first failed sign-in check). True when something is wrong. */
export function reportSupabaseConfig(where: string, log: (msg: string) => void = (m) => console.error(m)): boolean {
  const msg = configErrorMessage(supabaseConfigProblems(), where);
  if (msg && !reported) {
    reported = true;
    log(msg);
  }
  return !!msg;
}

/** Tests only. */
export function resetConfigReportForTests(): void {
  reported = false;
}
