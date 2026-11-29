import { z } from "zod";
import { readJsonObject } from "@/lib/api/body";
import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import {
  adminManagedTaxonomyEnabled,
  learningCatalogBackend,
  learningCategoryFrom,
  learningTrackFrom,
} from "@/lib/admin/learningCatalog";
import { invalidateConfigCache } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

const keySchema = z.string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{2,39}$/, "Use a 3–40 character lower-case key: letters, numbers and underscores only.");
const labelSchema = z.string().trim().min(3).max(80);
const sortOrderSchema = z.coerce.number().int().min(0).max(100_000);
const reasonSchema = z.string().trim().min(3, "Give a short audit reason.").max(500);

const mutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("category"),
    key: keySchema,
    label: labelSchema,
    sortOrder: sortOrderSchema,
    active: z.boolean(),
    reason: reasonSchema,
  }),
  z.object({
    action: z.literal("track"),
    key: keySchema,
    label: labelSchema,
    category: keySchema,
    sortOrder: sortOrderSchema,
    reason: reasonSchema,
  }),
  z.object({
    action: z.literal("trackReach"),
    key: keySchema,
    eligible: z.boolean(),
    reason: reasonSchema,
  }),
]);

/**
 * Scope is checked before the release state, so nobody can use this route as
 * an oracle for a platform-only configuration. The flag is checked again on
 * every request; server-rendering the page is not an authorisation boundary.
 */
async function gate(): Promise<Response | null> {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  if (!(await adminManagedTaxonomyEnabled())) return failDisabled();
  return null;
}

function backendUnavailable() {
  return fail(
    "NOT_IMPLEMENTED",
    "The learning catalog is not ready in this environment yet.",
    501,
  );
}

/**
 * The response is deliberately just taxonomy metadata. Publishing remains at
 * /admin/flags, where an existing vertical can be enabled with its own audit
 * reason and release controls.
 */
export async function GET() {
  const blocked = await gate();
  if (blocked) return blocked;

  const catalog = learningCatalogBackend();
  if (!catalog.listLearningCategories) return backendUnavailable();

  try {
    const [categoryRows, verticalRows] = await Promise.all([
      catalog.listLearningCategories(true),
      store().config.listVerticals(true),
    ]);
    return ok({
      categories: categoryRows.map(learningCategoryFrom).filter((row): row is NonNullable<typeof row> => row !== null),
      verticals: verticalRows.map(learningTrackFrom).filter((row): row is NonNullable<typeof row> => row !== null),
    });
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(request: Request) {
  const blocked = await gate();
  if (blocked) return blocked;

  const parsed = mutationSchema.safeParse(await readJsonObject(request));
  if (!parsed.success) return failValidation(parsed.error);

  const catalog = learningCatalogBackend();
  try {
    if (parsed.data.action === "category") {
      if (!catalog.upsertLearningCategory) return backendUnavailable();
      const saved = await catalog.upsertLearningCategory({
        key: parsed.data.key,
        label: parsed.data.label,
        sortOrder: parsed.data.sortOrder,
        active: parsed.data.active,
        reason: parsed.data.reason,
      });
      // A category label appears in the runtime config payload. Clear its
      // short cache so the next navigation cannot carry a stale label.
      invalidateConfigCache();
      return ok({
        category: learningCategoryFrom(saved) ?? {
          key: parsed.data.key,
          label: parsed.data.label,
          sortOrder: parsed.data.sortOrder,
          active: parsed.data.active,
        },
      });
    }

    if (parsed.data.action === "trackReach") {
      if (!catalog.setLearningTrackCreatorReachEligible) return backendUnavailable();
      const saved = await catalog.setLearningTrackCreatorReachEligible({
        key: parsed.data.key,
        eligible: parsed.data.eligible,
        reason: parsed.data.reason,
      });
      invalidateConfigCache();
      return ok({
        reach: {
          key: parsed.data.key,
          creatorReachEligible: saved.creatorReachEligible,
        },
      });
    }

    if (!catalog.createLearningTrack) return backendUnavailable();
    const saved = await catalog.createLearningTrack({
      key: parsed.data.key,
      label: parsed.data.label,
      category: parsed.data.category,
      sortOrder: parsed.data.sortOrder,
      reason: parsed.data.reason,
    });
    invalidateConfigCache();
    return ok({
      track: learningTrackFrom(saved) ?? {
        key: parsed.data.key,
        label: parsed.data.label,
        category: parsed.data.category,
        sortOrder: parsed.data.sortOrder,
        // New tracks are deliberately dormant. Existing release controls are
        // the one place that may publish a track to learners.
        enabled: false,
        creatorReachEligible: false,
      },
    }, 201);
  } catch (error) {
    return failFromError(error);
  }
}
