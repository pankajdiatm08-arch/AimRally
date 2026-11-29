import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { issueCertificatesSchema } from "@/lib/api/validation";
import { getIdentity, requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * F43 — certificates.
 *
 * `?code=` verifies one publicly and needs no account. Everything else
 * returns the caller's own.
 *
 * ⚠️  THE PUBLIC BRANCH RETURNS THE CLAIM AND NOTHING ELSE. No user id, no
 *     other certificates by the same holder, and an unknown code returns
 *     `null` rather than a 404 — a distinct status would let somebody
 *     enumerate which codes exist.
 */
export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code");
  const data = store();

  if (code) {
    return ok({ certificate: await data.discovery.verifyCertificate(code) });
  }

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  return ok({ certificates: await data.discovery.myCertificates(identity.userId) });
}

/**
 * Issue certificates for a completed session.
 *
 * Mentor-only, and the database additionally refuses unless the session is
 * `completed`. Idempotent by the unique constraint, so re-running after a
 * late attendance correction issues only the new ones.
 */
export async function POST(req: Request) {
  const guard = await requireRole(["mentor", "admin"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  if (!(await isEnabled("enableCertificates"))) {
    return failDisabled();
  }

  const parsed = issueCertificatesSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const issued = await store().discovery.issueCertificates(parsed.data.sessionId);
    return ok({ issued });
  } catch (e) {
    return failFromError(e);
  }
}
