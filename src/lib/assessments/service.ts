import { DataError, store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";

export async function requireAssessmentsEnabled() {
  if (!(await isEnabled("enableAssessments"))) throw new DataError("FEATURE_DISABLED");
}

export async function learnerAssessments() {
  await requireAssessmentsEnabled();
  return store().assessments.listForLearner();
}

export async function creatorAssessments() {
  await requireAssessmentsEnabled();
  return store().assessments.listForCreator();
}
