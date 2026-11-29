import { fail, failFromError, ok } from "@/lib/api/response";
import { dispatchInstitutionIntegrations } from "@/lib/integrations/dispatch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function runDispatch(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return fail("FORBIDDEN", "Invalid cron credentials.", 403);
  }
  try {
    return ok(await dispatchInstitutionIntegrations());
  } catch (error) {
    return failFromError(error);
  }
}


export async function GET(req: Request) { return runDispatch(req); }
export async function POST(req: Request) { return runDispatch(req); }
