import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

const nullableUuid = z.string().uuid().nullable().optional().default(null);
const nullableInt = (min = 0) => z.number().int().min(min).nullable().optional().default(null);

const saveSchema = z.object({
  id: nullableUuid,
  name: z.string().trim().min(3).max(120),
  priority: z.number().int().min(-100000).max(100000),
  enabled: z.boolean(),
  feeBps: z.number().int().min(0).max(3000),
  sessionId: nullableUuid,
  mentorId: nullableUuid,
  verticalKey: z.string().trim().min(1).max(80).nullable().optional().default(null),
  minAmountPaise: nullableInt(0),
  maxAmountPaise: nullableInt(1),
  minSeriesIndex: nullableInt(1),
  maxSeriesIndex: nullableInt(1),
  minSeriesOccurrences: nullableInt(2),
  maxSeriesOccurrences: nullableInt(2),
  mentorIncidentKind: z.enum(["cancelled", "no_show", "cancelled_or_no_show"]).nullable().optional().default(null),
  minMentorIncidents: nullableInt(1),
  incidentLookbackDays: z.number().int().min(1).max(3650).nullable().optional().default(null),
  reason: z.string().trim().min(5).max(500),
}).superRefine((value, ctx) => {
  if (value.minAmountPaise != null && value.maxAmountPaise != null && value.minAmountPaise >= value.maxAmountPaise) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["maxAmountPaise"], message: "Maximum amount must be above the minimum." });
  }
  if (value.minSeriesIndex != null && value.maxSeriesIndex != null && value.minSeriesIndex > value.maxSeriesIndex) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["maxSeriesIndex"], message: "Maximum series index must be at least the minimum." });
  }
  if (value.minSeriesOccurrences != null && value.maxSeriesOccurrences != null && value.minSeriesOccurrences > value.maxSeriesOccurrences) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["maxSeriesOccurrences"], message: "Maximum series size must be at least the minimum." });
  }
  const anyIncident = value.mentorIncidentKind != null || value.minMentorIncidents != null || value.incidentLookbackDays != null;
  if (anyIncident && (value.mentorIncidentKind == null || value.minMentorIncidents == null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["mentorIncidentKind"], message: "Incident kind and minimum incidents are required together." });
  }
});

const retireSchema = z.object({ id: z.string().uuid(), reason: z.string().trim().min(5).max(500) });

export async function GET() {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok({ rules: await store().finance.platformFeeRules() });
  } catch (e) { return failFromError(e); }
}

export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = saveSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try { return ok(await store().finance.savePlatformFeeRule(parsed.data)); }
  catch (e) { return failFromError(e); }
}

export async function DELETE(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = retireSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().finance.retirePlatformFeeRule(parsed.data.id, parsed.data.reason);
    return ok({ retired: true });
  } catch (e) { return failFromError(e); }
}
