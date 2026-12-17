/**
 * Snake_case row shapes, exactly as the migrations declare them.
 *
 * These exist because no generated Supabase types are checked in, so every
 * `.select()` would otherwise come back as `any` — and `any` is banned in
 * auth, identity, verification and payment code (rule 5). Repositories cast
 * the driver's untyped result to one of these ONCE, then map to the
 * camelCase domain types in ./types. Nothing outside src/lib/db sees them.
 */
import type {
  CampaignStatus, InviteStatus, Language, LinkStatus, MembershipStatus,
  NotificationStatus, PaymentStatus, ReportCategory, Role, SeatStatus,
  ServiceStatus, SessionMode, SessionStatus, SessionVisibility, VerificationStatus,
  WaitlistStatus,
} from "./types";

export type ProfileRow = {
  id: string;
  username: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  phone_verified: boolean;
  preferred_language: Language;
  timezone: string;
  active_role: Role | null;
  is_internal: boolean;
};

export type MembershipRow = {
  user_id: string;
  role: Role;
  status: MembershipStatus;
  onboarded_at: string | null;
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
  bio: string | null;
  service_status: ServiceStatus | null;
  kyc_status: "not_started" | "pending" | "verified" | "rejected";
  rating_avg: number | null;
  rating_count: number;
  sessions_completed: number;
  learners_taught: number | null;
};

export type VerticalRow = {
  key: string;
  label: string;
  category: string;
  enabled: boolean;
  sort_order: number;
  creator_reach_eligible?: boolean;
  config?: Record<string, unknown> | null;
};

export type LearningCategoryRow = {
  key: string;
  label: string;
  sort_order: number;
  active: boolean;
};

export type FeatureFlagRow = {
  key: string;
  label: string | null;
  enabled: boolean;
  /** Absent on a database still on 124, hence nullable. */
  rollout: string | null;
  learner_enabled: boolean | null;
  mentor_enabled: boolean | null;
  anonymous_enabled: boolean | null;
  description: string | null;
  category: string | null;
  risk_level: string | null;
  lifecycle: string | null;
  is_guardrail: boolean | null;
  is_connected: boolean | null;
  /** Added by 160. Nullable at the root, and `""` on the CSV driver. */
  parent_key: string | null;
  updated_at: string | null;
  updated_by: string | null;
};
export type EffectiveFeatureFlagRow = { key: string; enabled: boolean; source: string };
export type FeatureFlagOverrideRow = {
  user_id: string; username: string | null; full_name: string | null; email: string | null;
  enabled: boolean; reason: string; updated_at: string;
};

export type AuditRow = {
  id: number;
  actor_id: string | null;
  /** 218. A gate-verified operator name, never a platform identity. */
  actor_label: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export type NotificationRow = {
  id: number;
  user_id: string;
  event_type: string;
  entity_id: string;
  channel: "whatsapp" | "email" | "in_app";
  status: NotificationStatus;
  payload: Record<string, unknown> | null;
  failure_reason: string | null;
  read_at: string | null;
  sent_at: string | null;
  created_at: string;
};

export type NotificationPreferencesRow = {
  user_id: string;
  preferred_channel: "whatsapp" | "email";
  marketing_opt_in: boolean;
  feed_opt_in: boolean;
  /** 251; absent on a pre-251 row or a mock row, which reads as not paused. */
  optional_paused?: boolean;
};

export type SupportConversationRow = {
  id: string; user_id: string | null; guest_name: string | null; guest_email: string | null;
  category: string; subject: string; status: string; priority: string;
  context: Record<string, unknown> | null; assigned_to: string | null;
  last_message_at: string; created_at: string; updated_at: string;
};
export type SupportMessageRow = {
  id: string; conversation_id: string; sender_kind: string; sender_id: string | null;
  body: string; created_at: string;
  email_delivery_status: string | null; email_delivery_error: string | null;
  email_delivery_attempted_at: string | null;
  email_delivery_attempt_count: number | null;
  email_delivery_provider_id: string | null;
  email_delivery_next_retry_at: string | null;
  email_delivery_last_event_at: string | null;
};
export type SupportFaqRow = {
  key: string; category: string; question: string; answer: string;
  keywords: string[] | null; href: string | null; enabled: boolean; sort_order: number;
};

export type AdvisoryRequestRow = {
  id: string; learner_id: string; learner_name: string | null;
  preferred_partner_id: string | null; preferred_partner_name: string | null;
  accepted_by: string | null; accepted_partner_name: string | null;
  session_id: string | null; kind: import("./types").AdvisoryKind;
  title: string; goal: string; context_summary: string | null;
  joining_date: string | null; desired_start_at: string | null;
  timezone: string; language: import("./types").Language;
  mode: import("./types").SessionMode; duration_minutes: number;
  budget_max_paise: number; visibility: "selected_partner" | "verified_partners";
  partner_note: string | null; status: import("./types").AdvisoryStatus;
  created_at: string; updated_at: string;
};

export type CampaignRow = {
  id: string;
  originator_id: string;
  title: string;
  vertical_key: string;
  description: string | null;
  per_learner_paise: number;
  viability_paise: number;
  floor_learners: number;
  status: CampaignStatus;
  mentor_id: string | null;
  mentor_outline: string | null;
  expires_at: string;
  created_at: string;
  /** 148. Optional: rows written before that migration have no column. */
  visibility?: SessionVisibility;
  /** 014. 'learner' | 'mentor'. Optional: older mock CSVs have no column. */
  origin?: string | null;
  extension_count?: number;
  campaign_owner_id?: string | null;
  teaching_lead_id?: string | null;
  mentor_slots?: number;
};

export type CampaignMemberRow = {
  campaign_id: string;
  user_id: string;
  invited_by: string | null;
  invite_depth: number;
  joined_at: string;
};

export type CampaignInviteRow = {
  id: string;
  campaign_id: string;
  token: string;
  inviter_id: string;
  invitee_id: string | null;
  invitee_contact: string | null;
  status: InviteStatus;
  depth: number;
  expires_at: string;
  created_at: string;
};

export type SessionRow = {
  id: string;
  campaign_id: string | null;
  mentor_id: string;
  title: string;
  vertical_key: string;
  description: string | null;
  price_paise: number;
  mode: SessionMode;
  language: Language;
  scheduled_at: string;
  duration_minutes: number;
  timezone: string;
  floor_learners: number;
  capacity: number;
  status: SessionStatus;
  meeting_link: string | null;
  completed_at: string | null;
  /** Added by migration 015 and unmapped until Sprint 8. See `Session`. */
  mentor_joined_at: string | null;
  created_at: string;
  /** Migration 032. Null for an ordinary, non-series session. */
  series_id: string | null;
  series_index: number | null;
  /**
   * Migration 148. Optional on the row type, not on the domain type: a mock
   * CSV written before 148 has no such column, and the mapper substitutes
   * the column default rather than letting `undefined` reach a filter.
   */
  visibility?: SessionVisibility;
  engagement_kind: "class" | import("./types").AdvisoryKind;
  advisory_request_id: string | null;
  experience_type?: import("./types").ExpertiseExperienceType | null;
};

export type SessionParticipantRow = {
  session_id: string;
  user_id: string;
  seat_status: SeatStatus;
  attended: boolean;
  joined_at: string | null;
  enrolled_at: string;
  response: "pending" | "accepted" | "withdrawn" | null;
  refund_required: boolean | null;
  /** 188. When a hold lapses; null on a confirmed or released seat. */
  reserved_until: string | null;
};

export type PaymentOrderRow = {
  id: string;
  session_id: string | null;
  campaign_id: string | null;
  learner_id: string;
  /** Migration 024. Null on rows written before it. */
  payer_user_id: string | null;
  mentor_id: string;
  gateway_order_id: string | null;
  gateway_payment_id: string | null;
  gateway: string;
  amount_paise: number;
  platform_fee_paise: number;
  mentor_amount_paise: number;
  status: PaymentStatus;
  refunded_paise: number;
  paid_at: string | null;
  released_at: string | null;
  created_at: string;
};

export type RefundRow = {
  id: string;
  order_id: string;
  gateway_refund_id: string | null;
  amount_paise: number;
  reason: string;
  status: "pending" | "processed" | "failed";
  created_at: string;
  // 267: `awaiting_payment_id` — owed, still reserved, waiting for the
  // order's captured payment id before it can be sent.
  gateway_submit_state?: "queued" | "retry_due" | "submitted" | "completed" | "exhausted" | "awaiting_payment_id";
  gateway_submit_attempts?: number;
  gateway_submit_max_attempts?: number;
  last_gateway_submit_at?: string | null;
  next_gateway_submit_at?: string | null;
  gateway_submit_error?: string | null;
};

export type PaymentOrderPayerFields = {
  /** Null on rows written before migration 024. */
  payer_user_id: string | null;
};

export type PayoutRow = {
  id: string;
  mentor_id: string;
  session_id: string | null;
  /** The order this tranche is drawn from. Null only on rows predating 020. */
  order_id: string | null;
  /** GROSS. What the aggregator actually sends is net_paise. */
  amount_paise: number;
  tranche: number;
  status: "pending" | "processing" | "paid" | "failed";
  created_at: string;
  paid_at: string | null;
  failure_reason: string | null;
  attempts: number | null;
  max_attempts: number | null;
  next_retry_at: string | null;
  tds_paise: number | null;
  net_paise: number | null;
  /** 283. NOT NULL in Postgres; absent only on a mock CSV row written before 283. */
  payout_method?: string | null;
};

export type InvoiceRow = {
  id: string;
  order_id: string;
  invoice_number: string;
  learner_id: string;
  amount_paise: number;
  platform_fee_paise: number;
  issued_at: string;
  /** Null on invoices issued before tax configuration existed. */
  taxable_value_paise: number | null;
  tax_rate_bps: number | null;
  tax_amount_paise: number | null;
  sac_code: string | null;
  gstin: string | null;
  /** 284. Stamped at issue; may be absent on an older mock row. */
  business_model?: string | null;
};

export type PayoutAccountRow = {
  user_id: string;
  gateway_account_ref: string;
  gateway: string;
  kyc_status: "pending" | "verified" | "rejected";
  kyc_note: string | null;
  payouts_held: boolean | null;
  hold_reason: string | null;
};

export type PayoutOnboardingRequestRow = {
  id: string;
  mentor_id: string;
  provider: "razorpay";
  status: import("./types").PayoutOnboardingStatus;
  mentor_note: string | null;
  gateway_account_ref: string | null;
  kyc_status: "pending" | "verified" | "rejected" | null;
  operator_note: string | null;
  requested_at: string;
  updated_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
};

// ── Disputes, chargebacks, recovery (migration 020) ───────────────────
export type SessionDisputeRow = {
  id: string;
  session_id: string;
  tranche: number;
  deliverable_id: string | null;
  status: "gathering" | "open" | "upheld_mentor" | "upheld_learners" | "withdrawn" | "expired";
  paid_learners: number;
  votes: number;
  opened_at: string | null;
  resolved_by: string | null;
  resolution: string | null;
  resolved_at: string | null;
  created_at: string;
};

export type DisputeVoteRow = {
  dispute_id: string;
  user_id: string;
  reason: string;
  created_at: string;
};

export type ChargebackRow = {
  id: string;
  order_id: string;
  gateway_chargeback_id: string;
  amount_paise: number;
  reason: string;
  status: "received" | "representing" | "won" | "lost";
  after_release: boolean;
  evidence: Record<string, unknown> | null;
  evidence_submitted_at: string | null;
  received_at: string;
  resolved_at: string | null;
};

export type RecoveryCaseRow = {
  id: string;
  mentor_id: string;
  chargeback_id: string;
  amount_paise: number;
  status: "open" | "recovered" | "written_off" | "waived";
  exposure_paise: number;
  note: string | null;
  resolved_at: string | null;
  created_at: string;
};

export type SessionDeliverableRow = {
  id: string;
  session_id: string;
  label: string;
  sort_order: number;
  tranche: number | null;
  completed_at: string | null;
  completed_by: string | null;
  /** 258. Optional in the row type: a CSV or a pre-258 row may not carry it. */
  chapter_id?: string | null;
};

// ── Tax and reconciliation (migration 021) ────────────────────────────
export type TaxRateRow = {
  id: string;
  kind: "gst" | "tds";
  code: string;
  label: string;
  rate_bps: number;
  threshold_paise: number | null;
  effective_from: string;
  effective_to: string | null;
  note: string | null;
};

export type TaxIdentityRow = {
  legal_name: string | null;
  gstin: string | null;
  address: string | null;
  place_of_supply_state_code: string | null;
};

export type TdsLedgerRow = {
  id: string;
  mentor_id: string;
  payout_id: string | null;
  financial_year: string;
  gross_paise: number;
  tds_paise: number;
  section: string;
  rate_bps: number;
  cumulative_gross_paise: number;
  created_at: string;
};

export type ReconciliationRunRow = {
  id: string;
  run_date: string;
  gateway: string;
  compared: number;
  matched: number;
  discrepancies: number;
  status: "running" | "clean" | "discrepancies_found" | "failed";
  started_at: string;
  finished_at: string | null;
};

// ── Credentials and topics (migration 026) ────────────────────────────
export type MentorCredentialRow = {
  id: string;
  user_id: string;
  domain: string;
  verified_title: string;
  evidence_class: "document" | "digilocker" | "legacy";
  approved_at: string;
};

export type TopicRow = {
  slug: string;
  label: string;
  usage_count: number;
  status: "active" | "merged" | "blocked";
  merged_into: string | null;
  created_by: string | null;
  created_at: string;
  // ── I1 moderation columns (migration 032) ──
  blocked_by: string | null;
  blocked_at: string | null;
  blocked_reason: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

// ── Payer, seats, recovery (migrations 024-025) ───────────────────────
export type PaymentRequestRow = {
  id: string;
  token: string;
  session_id: string;
  requested_by: string;
  note: string | null;
  status: "pending" | "claimed" | "paid" | "expired" | "cancelled";
  order_id: string | null;
  /** Opened the payment sheet. NOT a statement that they paid (185). */
  claimed_by: string | null;
  claimed_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  expires_at: string;
  created_at: string;
};

export type OrderBeneficiaryRow = {
  order_id: string;
  user_id: string;
};

export type AccountRecoveryRow = {
  id: string;
  user_id: string;
  channel: "phone" | "admin";
  status: "pending" | "verified" | "completed" | "rejected" | "expired";
  new_email: string | null;
  approved_by: string | null;
  evidence: string | null;
  expires_at: string;
  created_at: string;
};

export type MentorFollowRow = {
  follower_id: string;
  mentor_id: string;
  created_at: string;
};

// ── Refund policy tiers (migration 022) ───────────────────────────────
export type RefundPolicyRow = {
  id: string;
  tier: "flexible" | "standard" | "strict";
  label: string;
  description: string;
  far_hours: number;
  near_hours: number;
  refund_bps_far: number;
  refund_bps_mid: number;
  refund_bps_near: number;
  refund_bps_no_show: number;
  /** Always 10000, pinned by a CHECK constraint. */
  non_delivery_bps: number;
  version: number;
  effective_from: string;
  effective_to: string | null;
};

export type RefundPolicySettingsRow = {
  default_tier: string;
  allowed_tiers: string[];
};

export type UserPolicyOverrideRow = {
  user_id: string;
  allowed_tiers: string[];
  granted_by: string;
  reason: string;
  created_at: string;
};

export type SessionRefundPolicyRow = {
  session_id: string;
  tier: string;
  policy_id: string;
  set_at: string;
};

export type OrderRefundPolicyRow = {
  order_id: string;
  tier: string;
  policy_id: string;
  acknowledged_at: string;
};

export type ReconciliationDiscrepancyRow = {
  id: string;
  run_id: string;
  order_id: string | null;
  gateway_order_id: string | null;
  kind: "missed_webhook" | "phantom_order" | "amount_mismatch" | "unrecorded_refund";
  our_state: string | null;
  their_state: string | null;
  our_amount_paise: number | null;
  their_amount_paise: number | null;
  status: "open" | "escalated" | "resolved";
  resolution: string | null;
  resolved_at: string | null;
  escalated_at: string | null;
  created_at: string;
};

export type SessionWaitlistRow = {
  id: string;
  session_id: string;
  user_id: string;
  status: WaitlistStatus;
  position: number;
  offered_at: string | null;
  offer_expires_at: string | null;
  created_at: string;
};

export type SessionJoinWindowRow = {
  id: string;
  session_id: string;
  mode: "auto" | "manual";
  opens_at: string;
  closes_at: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SessionJoinRequestRow = {
  id: string;
  session_id: string;
  learner_id: string;
  status: "pending" | "approved" | "declined" | "auto_admitted" | "cancelled";
  requested_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decline_reason: string | null;
  created_at: string;
};

export type IdentityFlagRow = {
  id: string;
  submission_id: string;
  user_id: string;
  kind: string;
  detail: string;
  status: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export type SafetyReportRow = {
  id: string;
  reporter_id: string;
  reported_id: string;
  session_id: string | null;
  category: ReportCategory;
  detail: string;
  status: "open" | "upheld" | "dismissed";
  resolution: string | null;
  resolved_at: string | null;
  created_at: string;
};

export type UserBlockRow = {
  blocker_id: string;
  blocked_id: string;
  reason: string | null;
  created_at: string;
};

export type SessionScheduleChangeRow = {
  id: string;
  session_id: string;
  changed_by: string;
  kind: "reschedule" | "cancel";
  old_starts_at: string;
  new_starts_at: string | null;
  reason: string;
  notice_hours: number | string;
  late: boolean;
  created_at: string;
};

export type SessionRatingRow = {
  id: string;
  session_id: string;
  rater_id: string;
  mentor_id: string;
  stars: number;
  review: string | null;
  created_at: string;
  // ── F32 moderation columns (migration 030) ──
  mentor_reply: string | null;
  hidden_at: string | null;
};

export type ProfileLinkRow = {
  id: string;
  user_id: string;
  platform: "linkedin" | "youtube" | "github" | "x";
  url: string;
  hostname: string;
  status: LinkStatus;
  reviewer_id: string | null;
  reviewer_note: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export type VerificationSubmissionRow = {
  id: string;
  user_id: string;
  claimed_title: string;
  exam: string;
  stage: string;
  vertical_key: string;
  service_status: ServiceStatus;
  status: VerificationStatus;
  reviewer_id: string | null;
  reviewer_note: string | null;
  conduct_acknowledged_by: string | null;
  conduct_acknowledged_at: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export type VerificationDocumentRow = {
  id: number;
  submission_id: string;
  kind: "result" | "government_id" | "sanction_letter" | "admit_card" | "work_proof" | "certificate" | "degree";
  storage_path: string;
  sha256: string | null;
  uploaded_at: string;
};

// ── Phase D (migration 028) ───────────────────────────────────────────

/** Every field is a snapshot taken at issue. Nothing here is joined. */
export type CertificateRow = {
  id: string;
  session_id: string;
  learner_id: string;
  code: string;
  learner_name: string;
  session_title: string;
  mentor_name: string;
  mentor_title: string;
  vertical_key: string;
  session_date: string;
  duration_minutes: number | null;
  issued_at: string;
};

export type ReferralRow = {
  id: string;
  referrer_id: string;
  referred_id: string;
  status: "pending" | "qualified" | "rewarded" | "void";
  reward_paise: number | null;
  qualified_at: string | null;
  rewarded_at: string | null;
  created_at: string;
};

// ── Learner credential wallet and public proof (070) ─────────────────
export type LearnerCredentialProfileRow = {
  user_id: string;
  headline: string | null;
  summary: string | null;
  public_enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type LearnerCredentialRow = {
  id: string;
  learner_id: string;
  kind: import("./types").LearnerCredentialKind;
  title: string;
  issuer_name: string;
  field_of_study: string | null;
  result_summary: string | null;
  credential_id: string | null;
  evidence_source: import("./types").LearnerCredentialEvidenceSource;
  evidence_url: string | null;
  evidence_host: string | null;
  started_on: string | null;
  completed_on: string | null;
  expires_on: string | null;
  instructor_user_id: string | null;
  instructor_name: string | null;
  duration_months: number | null;
  public_enabled: boolean;
  verification_status: import("./types").LearnerCredentialVerificationStatus;
  verification_method: import("./types").LearnerCredentialVerificationMethod | null;
  verified_by: string | null;
  verified_at: string | null;
  reviewer_note: string | null;
  created_at: string;
  updated_at: string;
};

export type LearnerCredentialEndorsementRow = {
  id: string;
  credential_id: string;
  partner_id: string;
  status: "pending" | "accepted" | "declined" | "revoked";
  request_note: string | null;
  response_note: string | null;
  requested_at: string;
  responded_at: string | null;
};

export type LearnerDigiLockerRequestRow = {
  id: string;
  learner_id: string;
  credential_id: string;
  document_uri: string;
  issuer_id: string | null;
  document_type: string | null;
  consented_at: string;
  status: "pending" | "verified" | "rejected" | "cancelled";
  provider_reference: string | null;
  provider_metadata: Record<string, unknown>;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export type LearnerProfileLinkRow = {
  id: string;
  learner_id: string;
  kind: import("./types").LearnerProfileLinkKind;
  label: string;
  url: string;
  host: string;
  public_enabled: boolean;
  verification_status: import("./types").LearnerCredentialVerificationStatus;
  verified_by: string | null;
  verified_at: string | null;
  reviewer_note: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * 184 - moderated media. One row per uploaded image, of any kind.
 *
 * `storage_path` is an opaque object key, never a URL: the seam resolves a
 * short-lived signed URL at render time, so an expired link can never be
 * baked into a row and the bucket host can change without a migration.
 */
export type MediaAssetRow = {
  id: string;
  owner_user_id: string;
  kind: import("./types").MediaKind;
  storage_path: string;
  moderation_status: import("./types").MediaModerationStatus;
  content_type: string;
  width: number | null;
  height: number | null;
  file_size: number;
  created_at: string;
  moderated_at: string | null;
  moderated_by: string | null;
  rejection_reason: string | null;
};
