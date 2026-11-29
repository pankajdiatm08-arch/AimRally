import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { adminUpsertSearchSynonymSchema, adminDeleteSearchSynonymSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().recommendations.searchSynonyms());
  } catch (error) { return failFromError(error); }
}

export async function POST(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = adminUpsertSearchSynonymSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().recommendations.adminUpsertSearchSynonym(parsed.data);
    return ok(null);
  } catch (error) { return failFromError(error); }
}

export async function DELETE(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = adminDeleteSearchSynonymSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().recommendations.adminDeleteSearchSynonym(parsed.data.term, parsed.data.reason);
    return ok(null);
  } catch (error) { return failFromError(error); }
}
