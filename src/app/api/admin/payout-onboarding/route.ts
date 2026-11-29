import { fail, failFromError, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET(request: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const status = new URL(request.url).searchParams.get("status");
  try { return ok({ requests: await store().payments.adminListPayoutOnboarding(status, 100) }); }
  catch (error) { return failFromError(error); }
}
