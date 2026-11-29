import { DataError, store, type AdvisoryRequest } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";

/**
 * Patterns that are never useful for a career-readiness conversation and
 * are high-signal indicators of a secret accidentally pasted into the box.
 * This is a guardrail, not a promise that software can classify confidential
 * information perfectly; the explicit acknowledgement remains mandatory.
 */
const SECRET_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i, label: "private key" },
  { pattern: /\b(?:password|passwd|api[_ -]?key|access[_ -]?token|client[_ -]?secret)\s*[:=]\s*\S+/i, label: "credential or secret" },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, label: "cloud access key" },
  { pattern: /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/, label: "source-control token" },
  { pattern: /\b(?:postgres|mysql|mongodb(?:\+srv)?):\/\/[^\s]+/i, label: "database connection string" },
  { pattern: /\b(?:https?:\/\/)?(?:jira|confluence)\.[^\s]+/i, label: "internal workspace link" },
];

const DISALLOWED_SCOPE = /\b(?:confidential|proprietary|client secret|customer data|production credential|internal source code|non-public roadmap)\b/i;

export function advisorySafetyIssue(...texts: Array<string | null | undefined>): string | null {
  const combined = texts.filter(Boolean).join("\n");
  for (const entry of SECRET_PATTERNS) {
    if (entry.pattern.test(combined)) return `Remove the ${entry.label} before continuing.`;
  }
  if (DISALLOWED_SCOPE.test(combined)) {
    return "Reframe the request around skills, public information and your own experience. Do not include confidential employer, client or project details.";
  }
  return null;
}

type CreateInput = Parameters<ReturnType<typeof store>["advisory"]["create"]>[0];
type AcceptInput = Parameters<ReturnType<typeof store>["advisory"]["accept"]>[0];

export async function createAdvisory(input: CreateInput): Promise<string> {
  if (!(await isEnabled("enableCareerAdvisory"))) throw new DataError("FEATURE_DISABLED");
  const issue = advisorySafetyIssue(input.title, input.goal, input.contextSummary);
  if (issue) throw new DataError("SENSITIVE_CONTEXT", issue);
  return store().advisory.create(input);
}

export async function acceptAdvisory(input: AcceptInput) {
  if (!(await isEnabled("enableCareerAdvisory"))) throw new DataError("FEATURE_DISABLED");
  const issue = advisorySafetyIssue(input.partnerNote);
  if (issue) throw new DataError("SENSITIVE_CONTEXT", issue);
  return store().advisory.accept(input);
}

export async function listAdvisory(): Promise<AdvisoryRequest[]> {
  if (!(await isEnabled("enableCareerAdvisory"))) return [];
  return store().advisory.listMine();
}
