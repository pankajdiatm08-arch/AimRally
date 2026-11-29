/**
 * Shapes the harness asserts against.
 *
 * Hand-written rather than generated: generating Supabase types is a Sprint-2
 * task, and a test suite that silently accepts `any` from the database cannot
 * catch a column rename — which is exactly what these tests exist to catch.
 */

export type ApiOk<T> = { ok: true; data: T };
export type ApiErr = { ok: false; error: { code: string; message: string; field?: string } };
export type ApiEnvelope<T = unknown> = ApiOk<T> | ApiErr;

export type Role = "learner" | "mentor" | "admin";
export type MembershipStatus = "active" | "pending" | "suspended" | "revoked";

export type ProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  phone_verified: boolean;
  preferred_language: string;
  timezone: string;
  active_role: string | null;
  is_internal: boolean;
};

export type MembershipRow = {
  user_id: string;
  role: Role;
  status: MembershipStatus;
  onboarded_at: string | null;
  granted_by: string | null;
  status_reason: string | null;
};

export type LearnerProfileRow = {
  user_id: string;
  education_stage: string | null;
  background: string | null;
  goal: string | null;
};

export type LearnerInterestRow = {
  user_id: string;
  vertical_key: string;
  sub_vertical: string | null;
  priority: number;
};

export type MentorProfileRow = {
  user_id: string;
  verified_title: string | null;
  display_title: string | null;
  domain: string | null;
  service_status: string | null;
  kyc_status: string;
};

export type AuditRow = {
  id: number;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type FlagAuditRow = {
  id: number;
  scope: string;
  target_key: string;
  old_value: boolean | null;
  new_value: boolean | null;
  changed_by: string | null;
  reason: string;
};

export type VerticalRow = {
  key: string;
  label: string;
  category: string;
  enabled: boolean;
  sort_order: number;
};

export type FlagRow = { key: string; enabled: boolean; description: string | null };

/** The /api/config payload. Dormant verticals are absent, never disabled. */
export type ConfigPayload = {
  flags: Record<string, boolean>;
  verticals: Array<{ key: string; label: string; category: string; sortOrder: number }>;
  degraded: boolean;
};

/** The /api/me payload, narrowed to what the suite asserts on. */
export type MePayload = {
  user: { id: string; email: string | null; timezone: string; phoneVerified: boolean };
  roles: Array<{ role: Role; status: MembershipStatus; onboardedAt: string | null }>;
  activeRole: Role | null;
  canSwitch: boolean;
};

export function isErrEnvelope(body: unknown): body is ApiErr {
  if (typeof body !== "object" || body === null) return false;
  const candidate = body as { ok?: unknown; error?: unknown };
  if (candidate.ok !== false) return false;
  return typeof candidate.error === "object" && candidate.error !== null;
}

export function isOkEnvelope<T>(body: unknown): body is ApiOk<T> {
  if (typeof body !== "object" || body === null) return false;
  return (body as { ok?: unknown }).ok === true;
}
