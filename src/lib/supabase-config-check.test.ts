import { afterEach, describe, expect, it } from "vitest";
import { configErrorMessage, keyProblems, reportSupabaseConfig, resetConfigReportForTests, supabaseConfigProblems, urlProblems } from "./supabase-config-check";

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (payload: object) => `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${b64(payload)}.${"s".repeat(43)}`;
const ANON = jwt({ role: "anon", iss: "supabase", iat: 1, exp: 4_000_000_000 });
const SERVICE = jwt({ role: "service_role", iss: "supabase", iat: 1, exp: 4_000_000_000 });
const good = { NEXT_PUBLIC_SUPABASE_URL: "https://supabase.example.app", NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE };

afterEach(() => resetConfigReportForTests());

describe("Supabase settings check", () => {
  it("a real-looking configuration passes", () => {
    expect(supabaseConfigProblems(good)).toEqual([]);
    expect(configErrorMessage([], "x")).toBeNull();
    expect(keyProblems("sb_publishable_" + "a".repeat(30), "anon")).toEqual([]);
  });

  it("the 2026-12-03 outage: an anon key of 'this is' is called out plainly, without the value", () => {
    const problems = supabaseConfigProblems({ ...good, NEXT_PUBLIC_SUPABASE_ANON_KEY: "this is" });
    expect(problems).toEqual([
      {
        name: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
        problems: [
          "it contains spaces or line breaks",
          "it's only 7 characters long (a Supabase key is a JWT of 150+)",
          "it isn't a JWT (three dot-separated parts starting with eyJ)",
        ],
      },
    ]);
    const msg = configErrorMessage(problems, "server start")!;
    expect(msg).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    expect(msg).not.toContain("this is");
  });

  it("wrong role, quotes, swapped keys, expiry", () => {
    expect(keyProblems(SERVICE, "anon")).toEqual(['its role is "service_role", not "anon" (the service key must never be public)']);
    expect(keyProblems(`"${ANON}"`, "anon")[0]).toBe("it starts or ends with a quote mark");
    expect(keyProblems(jwt({ role: "anon", exp: 1 }), "anon")).toEqual(["it has expired"]);
    expect(keyProblems("", "anon")).toEqual(["it isn't set"]);
    expect(supabaseConfigProblems({ ...good, SUPABASE_SERVICE_ROLE_KEY: ANON }).map((p) => p.name)).toEqual(["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SERVICE_ROLE_KEY"]);
    // A missing service key isn't this check's business.
    expect(supabaseConfigProblems({ ...good, SUPABASE_SERVICE_ROLE_KEY: undefined })).toEqual([]);
  });

  it("URL problems", () => {
    expect(urlProblems("https://supabase.example.app")).toEqual([]);
    expect(urlProblems("supabase.example.app")).toEqual(["it isn't a URL"]);
    expect(urlProblems("https://x.app/rest/v1")).toEqual(["it includes an API path (use the project's base URL)"]);
    expect(urlProblems(" https://x.app")).toContain("it contains spaces or line breaks");
  });

  it("logs once per process, and only when something's wrong", () => {
    const logs: string[] = [];
    const saved = { ...process.env };
    try {
      Object.assign(process.env, good);
      expect(reportSupabaseConfig("t", (m) => logs.push(m))).toBe(false);
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "this is";
      expect(reportSupabaseConfig("t", (m) => logs.push(m))).toBe(true);
      expect(reportSupabaseConfig("t", (m) => logs.push(m))).toBe(true);
      expect(logs).toHaveLength(1);
    } finally {
      process.env = saved;
    }
  });
});
