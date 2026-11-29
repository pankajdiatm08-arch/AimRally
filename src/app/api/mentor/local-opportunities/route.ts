import { z } from "zod";
import { fail, failFromError, failValidation, ok,failDisabled } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

const preferenceSchema = z.object({
  enabled: z.boolean(),
  cityCode: z.string().trim().min(2).max(40).regex(/^[a-z0-9][a-z0-9_-]+$/i),
  cityLabel: z.string().trim().min(2).max(80),
  areaLabel: z.string().trim().min(2).max(80).nullable().optional(),
  topicSlugs: z.array(z.string().trim().min(1).max(80).regex(/^[a-z0-9][a-z0-9_-]*$/i)).min(1).max(20),
  languages: z.array(z.string().trim().min(2).max(40)).min(1).max(12),
  acceptsOnline: z.boolean(),
  acceptsInPerson: z.boolean(),
  availabilityNote: z.string().trim().max(240).nullable().optional(),
  consent: z.literal(true),
}).superRefine((value, ctx) => {
  if (!value.acceptsOnline && !value.acceptsInPerson) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["acceptsOnline"], message: "Choose online, in-person, or both." });
  }
});

async function gate() {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return { response: fail(guard.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN", guard.message, guard.status) };
  if (!(await isEnabled("enableNearbyPartnerDiscovery"))) {
    return { response: failDisabled() };
  }
  return { identity: guard.identity };
}

export async function GET(req: Request) {
  const access = await gate();
  if ("response" in access) return access.response;
  const url = new URL(req.url);
  const requested = Number(url.searchParams.get("limit") ?? 24);
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(Math.trunc(requested), 50)) : 24;
  try {
    const data = store();
    const [preference, radar] = await Promise.all([
      data.partnerLocalDiscovery.currentPreference(),
      data.partnerLocalDiscovery.radar(limit).catch(() => []),
    ]);
    return ok({ preference, radar });
  } catch (error) {
    return failFromError(error);
  }
}

export async function PUT(req: Request) {
  const access = await gate();
  if ("response" in access) return access.response;
  const parsed = preferenceSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().partnerLocalDiscovery.save({
      ...parsed.data,
      areaLabel: parsed.data.areaLabel ?? null,
      availabilityNote: parsed.data.availabilityNote ?? null,
      topicSlugs: [...new Set(parsed.data.topicSlugs.map((v) => v.toLowerCase()))],
      languages: [...new Set(parsed.data.languages.map((v) => v.toLowerCase()))],
    });
    return ok({ updated: true });
  } catch (error) {
    return failFromError(error);
  }
}
