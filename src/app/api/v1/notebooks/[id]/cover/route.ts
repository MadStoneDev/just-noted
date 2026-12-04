// POST   /api/v1/notebooks/:id/cover  multipart/form-data with `file` (JPEG,
//        PNG or WebP, at most 2 MB) → {success, url}: the web's own upload
//        (uploadNotebookCoverR2, run as the bearer user): stored in R2 under
//        the notebook, and the notebook's cover set to it ("custom").
import { uploadNotebookCoverR2 } from "@/app/actions/notebookCoverActions";
import { fail, isNoteId, json, withUserScope } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function statusFor(error: string | undefined): number {
  const e = error ?? "";
  if (/not found|access denied/i.test(e)) return 404;
  if (/JPEG|too large|No image/i.test(e)) return 400;
  if (/isn't configured/i.test(e)) return 503;
  return 500;
}

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid notebook id");
  return withUserScope(req, "notebooks:cover", async () => {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return fail(400, "No image provided.");
    }
    const r = await uploadNotebookCoverR2(id, form);
    if (!r.success || !r.url) return fail(statusFor(r.error), r.error ?? "Failed to upload the cover.");
    return json({ success: true, url: r.url });
  });
}
