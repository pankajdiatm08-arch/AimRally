import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { acceptAdvisorySchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { acceptAdvisory } from "@/lib/advisory/service";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = acceptAdvisorySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { id } = await params;
  try {
    return ok(await acceptAdvisory({
      requestId: id,
      scheduledAt: parsed.data.scheduledAt,
      pricePaise: parsed.data.pricePaise,
      partnerNote: parsed.data.partnerNote || null,
    }));
  } catch (error) {
    return failFromError(error);
  }
}
