import { fail, failFromError, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET(request: Request) {
  const guard = await requireScope("verification");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const raw = new URL(request.url).searchParams.get("status");
  const status = raw === "all" ? null : raw || "pending";
  try { return ok({ credentials: await store().learnerCredentials.adminList(status, 100) }); }
  catch (error) { return failFromError(error); }
}
