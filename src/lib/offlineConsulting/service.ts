import { DataError, store, type OfflineConsultingRequest } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";

function requireSafeText(...values: Array<string | null | undefined>) {
  const text = values.filter(Boolean).join(" ");
  if (/https?:\/\/|www\.|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|(?:\+?91[- .]?)?[6-9]\d{9}|\b(?:whatsapp|telegram|signal|instagram|dm me|call me|text me|home address|residence)\b/i.test(text)) {
    throw new DataError("OFFPLATFORM_CONTACT_NOT_ALLOWED");
  }
}

type CreateInput = Parameters<ReturnType<typeof store>["offlineConsulting"]["create"]>[0];

export async function listOfflineConsulting(): Promise<OfflineConsultingRequest[]> {
  if (!(await isEnabled("enableOfflineConsulting"))) return [];
  return store().offlineConsulting.listMine();
}

export async function createOfflineConsulting(input: CreateInput): Promise<string> {
  if (!(await isEnabled("enableOfflineConsulting"))) throw new DataError("FEATURE_DISABLED");
  const costPlannerEnabled = await isEnabled("enableOfflineCostPlanner");
  const quotedCost = input.professionalFeePaise + input.transportPaise + input.accommodationPaise
    + input.venuePaise + input.equipmentRentalPaise + input.consumablesPaise
    + input.maintenancePaise + input.contingencyPaise;
  if (!costPlannerEnabled && (quotedCost !== 0 || Boolean(input.costResponsibilityNote?.trim()))) {
    throw new DataError("FEATURE_DISABLED");
  }
  requireSafeText(input.title, input.outcome, input.areaLabel, input.costResponsibilityNote, input.logisticsNote);
  return store().offlineConsulting.create(input);
}
