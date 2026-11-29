import { fail, failFromError, ok } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export async function GET() {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try { return ok({ requests: await store().learnerCredentials.endorsementRequests() }); }
  catch (error) { return failFromError(error); }
}
