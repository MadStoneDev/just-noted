// The app's notebook cover upload runs the web's R2 action as the bearer user.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tableFake } from "@/lib/table-fake.testutil";

const U = "3f1c2b9a-1111-4222-8333-444455556666";
const NB = "9a1c2b9a-1111-4222-8333-444455556666";
let auth: ReturnType<typeof tableFake>;
const actions = vi.hoisted(() => ({ uploadNotebookCoverR2: vi.fn() }));
vi.mock("@/lib/redis", () => ({ redis: {} }));
vi.mock("@/utils/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 1, resetAt: 0 }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => auth.client }));
vi.mock("@/utils/supabase/server", () => ({ runAsBearer: (_: unknown, fn: () => unknown) => fn() }));
vi.mock("@/app/actions/notebookCoverActions", () => actions);

import * as route from "./route";

const ctx = (id = NB) => ({ params: Promise.resolve({ id }) });
function upload(token: string | null = "tok") {
  const form = new FormData();
  form.append("file", new File([new Uint8Array([1, 2, 3])], "c.jpg", { type: "image/jpeg" }));
  return new Request(`https://x.test/api/v1/notebooks/${NB}/cover`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://sb.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  auth = tableFake({}, { userId: U });
  Object.values(actions).forEach((f) => f.mockReset());
});

describe("/api/v1/notebooks/:id/cover", () => {
  it("401 without a token; 400 for a bad id", async () => {
    expect((await route.POST(upload(null), ctx())).status).toBe(401);
    expect((await route.POST(upload(), ctx("nope"))).status).toBe(400);
  });

  it("passes the form to the web's upload and returns the URL", async () => {
    actions.uploadNotebookCoverR2.mockResolvedValue({ success: true, url: "https://r2/c?v=1" });
    const res = await route.POST(upload(), ctx());
    expect(res.status).toBe(200);
    expect((await res.json()).url).toBe("https://r2/c?v=1");
    const [id, form] = actions.uploadNotebookCoverR2.mock.calls[0];
    expect(id).toBe(NB);
    expect((form as FormData).get("file")).toBeInstanceOf(File);
  });

  it("maps the web's refusals to statuses", async () => {
    actions.uploadNotebookCoverR2.mockResolvedValue({ success: false, error: "Image is too large (max 2MB)." });
    expect((await route.POST(upload(), ctx())).status).toBe(400);
    actions.uploadNotebookCoverR2.mockResolvedValue({ success: false, error: "Notebook not found or access denied." });
    expect((await route.POST(upload(), ctx())).status).toBe(404);
  });
});
