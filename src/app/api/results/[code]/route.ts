import { ok, failFromError } from "@/lib/api/response";
import { store } from "@/lib/db";

export async function GET(_request: Request, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  try { return ok({ result: await store().assessments.publicResult(code) }); }
  catch (error) { return failFromError(error); }
}
