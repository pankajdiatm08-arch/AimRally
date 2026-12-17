import { fail, failFromError, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { readJsonObject } from "@/lib/api/body";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().campaigns.controlSettings());
  } catch (error) {
    return failFromError(error);
  }
}

export async function PATCH(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const body = await readJsonObject(req);
  const number = (key: string, fallback: number) => {
    const value = Number(body[key] ?? fallback);
    return Number.isInteger(value) ? value : NaN;
  };
  const input = {
    maxMentorSlots: number("maxMentorSlots", 3),
    maxReplacementRequests: number("maxReplacementRequests", 3),
    maxExtensions: number("maxExtensions", 2),
    extensionDays: number("extensionDays", 14),
    reason: String(body.reason ?? "").trim(),
  };
  if (!input.reason || input.reason.length < 5) return fail("REASON_REQUIRED", "Give a short audit reason.", 422);
  if (input.maxMentorSlots < 1 || input.maxMentorSlots > 10) return fail("VALIDATION_FAILED", "Mentor slots must be 1–10.", 422);
  if (input.maxReplacementRequests < 0 || input.maxReplacementRequests > 20) return fail("VALIDATION_FAILED", "Replacement requests must be 0–20.", 422);
  if (input.maxExtensions < 0 || input.maxExtensions > 10) return fail("VALIDATION_FAILED", "Extensions must be 0–10.", 422);
  if (input.extensionDays < 1 || input.extensionDays > 90) return fail("VALIDATION_FAILED", "Extension days must be 1–90.", 422);
  try {
    return ok(await store().campaigns.updateControlSettings(input));
  } catch (error) {
    return failFromError(error);
  }
}
