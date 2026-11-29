import { ok, fail, failFromError } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { cancelPoolRequest } from "@/lib/pooling/service";

export async function DELETE(_request: Request, { params }: { params: Promise<{ signalId: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const { signalId } = await params;
  try {
    await cancelPoolRequest(signalId);
    return ok(null);
  } catch (error) { return failFromError(error); }
}
