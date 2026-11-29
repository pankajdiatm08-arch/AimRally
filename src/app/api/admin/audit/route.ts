import { ok, fail } from "@/lib/api/response";
import { requireAdmin } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const url = new URL(req.url);
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Number(url.searchParams.get("pageSize") ?? 25));
  const action = url.searchParams.get("action");

  const { entries, total } = await store().audit.list({ action, page, pageSize });
  return ok({
    entries,
    page, pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}
