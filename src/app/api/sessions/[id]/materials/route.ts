import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { attachMaterialSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { SIGNED_URL_TTL_SECONDS, storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

const MATERIALS_BUCKET = "session-materials";

/**
 * F35 — list materials, or sign one for download.
 *
 * ⚠️  RLS DECIDES VISIBILITY, not this route. `session_materials` is
 *     readable by attendees and the mentor; a learner who withdrew and was
 *     refunded has no continuing claim on the files.
 *
 * ⚠️  THE SIGNED URL IS RETURNED ONLY FOR AN EXPLICIT `materialId`, and is
 *     never included in the list. Signing every file on every page load
 *     mints URLs nobody asked for and leaves them in caches and history.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const materialId = new URL(req.url).searchParams.get("materialId");

  try {
    const data = store();
    const materials = await data.materials.forSession(id);

    if (!materialId) {
      const milestones = await data.disputes.milestones(id).catch(() => []);
      return ok({
        materials,
        // Sent to BOTH sides. Declared-but-undelivered is what makes a
        // dispute answerable, so it is not hidden from the learner.
        outstanding: data.materials.outstanding(milestones, materials),
      });
    }

    // RLS already filtered the list, so a material absent from it is one the
    // caller may not read — 404 rather than 403, which would confirm it
    // exists.
    const wanted = materials.find((m) => m.id === materialId);
    if (!wanted) return fail("NOT_FOUND", "No such file.", 404);

    return ok({
      url: await storage(MATERIALS_BUCKET).signedUrl(
        wanted.storagePath, SIGNED_URL_TTL_SECONDS
      ),
      title: wanted.title,
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Attach a file to the session, optionally against a declared milestone.
 *
 * Takes a storage PATH — the bytes went through the storage seam already, so
 * no file content passes through this handler.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = attachMaterialSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    const session = await data.sessions.summary(id);
    if (!session) return fail("NOT_FOUND", "No such class.", 404);
    if (session.mentorId !== identity.userId) {
      return fail("FORBIDDEN", "Only the mentor who runs this class can add files.", 403);
    }

    const materialId = await data.materials.attach({
      sessionId: id,
      deliverableId: parsed.data.deliverableId ?? null,
      title: parsed.data.title,
      storagePath: parsed.data.storagePath,
      contentType: parsed.data.contentType ?? null,
      sizeBytes: parsed.data.sizeBytes ?? null,
    });

    return ok({ materialId }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
