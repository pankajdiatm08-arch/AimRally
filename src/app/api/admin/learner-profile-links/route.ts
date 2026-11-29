import { fail, failFromError, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET(request: Request) {
  const guard = await requireScope("verification");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const url = new URL(request.url);
  const status = url.searchParams.get("status") || "pending";
  try { return ok({ links: await store().learnerCredentials.adminListLinks(status, 100) }); }
  catch (error) { return failFromError(error); }
}
