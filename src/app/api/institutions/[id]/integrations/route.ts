import { fail, failFromError, failValidation, ok,failDisabled } from "@/lib/api/response";
import {
  setInstitutionIntegrationSchema,
  upsertInstitutionIntegrationSchema,
} from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

async function allowed() {
  const identity = await getIdentity();
  if (!identity) return { response: fail("UNAUTHENTICATED", "Sign in required.", 401) };
  if (!(await isEnabled("enableLmsConnectors"))) {
    return { response: failDisabled() };
  }
  return { identity };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await allowed();
  if ("response" in access) return access.response;
  const { id } = await params;
  try {
    const data = store();
    const [integrations, outbox] = await Promise.all([
      data.integrations.list(id),
      data.integrations.outbox(id, 100),
    ]);
    return ok({ integrations, outbox });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await allowed();
  if ("response" in access) return access.response;
  const { id } = await params;
  const parsed = upsertInstitutionIntegrationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok(await store().integrations.upsert({ institutionId: id, ...parsed.data }), 201);
  } catch (error) {
    return failFromError(error);
  }
}

export async function PATCH(req: Request) {
  const access = await allowed();
  if ("response" in access) return access.response;
  const parsed = setInstitutionIntegrationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().integrations.setEnabled(parsed.data.integrationId, parsed.data.enabled);
    return ok({ enabled: parsed.data.enabled });
  } catch (error) {
    return failFromError(error);
  }
}
