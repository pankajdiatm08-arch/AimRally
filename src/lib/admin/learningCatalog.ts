/**
 * The administrative taxonomy is deliberately separate from release controls.
 * A category or track can be prepared here, but a track remains dormant until
 * the existing release controls publish it. Keeping this boundary explicit
 * makes a taxonomy edit reversible without accidentally changing what a
 * learner is offered.
 */
import { store } from "@/lib/db";

export const ADMIN_MANAGED_TAXONOMY_FLAG = "enableAdminManagedTaxonomy";

export type LearningCategory = {
  key: string;
  label: string;
  sortOrder: number;
  active: boolean;
};

export type LearningTrack = {
  key: string;
  label: string;
  category: string;
  sortOrder: number;
  enabled: boolean;
  /** Explicit staff approval for anonymous aggregate campaign reach only. */
  creatorReachEligible: boolean;
};

export type LearningCategoryInput = LearningCategory & { reason: string };
export type LearningTrackInput = Omit<LearningTrack, "enabled" | "creatorReachEligible"> & { reason: string };

/**
 * The database-facing methods are introduced with the taxonomy migration.
 * Keeping them optional here lets the guarded route fail clearly if somebody
 * enables the flag before that migration reaches the environment, rather than
 * turning a missing method into an opaque 500.
 */
export type LearningCatalogBackend = {
  listLearningCategories?: (includeInactive: boolean) => Promise<unknown[]>;
  upsertLearningCategory?: (input: LearningCategoryInput) => Promise<unknown>;
  createLearningTrack?: (input: LearningTrackInput) => Promise<unknown>;
  setLearningTrackCreatorReachEligible?: (input: { key: string; eligible: boolean; reason: string }) => Promise<{ key: string; creatorReachEligible: boolean }>;
};

export function learningCatalogBackend(): LearningCatalogBackend {
  return store().config as unknown as LearningCatalogBackend;
}

/**
 * This is a control-plane switch, not a per-person product experiment. The
 * database accepts taxonomy writes only when the root flag is globally live,
 * so a listed rollout or a user override must not expose a UI which it will
 * then refuse. Checking the stored rollout also makes the answer independent
 * of a dual-role admin's active browser role.
 */
export async function adminManagedTaxonomyEnabled(): Promise<boolean> {
  try {
    const flag = (await store().config.listFlags())
      .find((item) => item.key === ADMIN_MANAGED_TAXONOMY_FLAG);
    return flag?.enabled === true && flag.rollout === "all" && flag.parentKey === null;
  } catch {
    return false;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function order(value: unknown): number {
  const numberValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numberValue) ? Math.trunc(numberValue) : 100;
}

/** Normalize the boundary payload so the client never needs database shapes. */
export function learningCategoryFrom(value: unknown): LearningCategory | null {
  const row = record(value);
  const key = text(row?.key);
  const label = text(row?.label);
  if (!key || !label) return null;
  return {
    key,
    label,
    sortOrder: order(row?.sortOrder ?? row?.sort_order),
    active: row?.active === true,
  };
}

/** `verticals` existed before this console and uses `enabled`, not `active`. */
export function learningTrackFrom(value: unknown): LearningTrack | null {
  const row = record(value);
  const key = text(row?.key);
  const label = text(row?.label);
  const category = text(row?.category);
  if (!key || !label || !category) return null;
  return {
    key,
    label,
    category,
    sortOrder: order(row?.sortOrder ?? row?.sort_order),
    enabled: row?.enabled === true,
    creatorReachEligible: row?.creatorReachEligible === true || row?.creator_reach_eligible === true,
  };
}
