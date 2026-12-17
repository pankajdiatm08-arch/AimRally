/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MOCK DATA STORE — offline dev only
 * ═══════════════════════════════════════════════════════════════════════
 *  In-memory tables mirroring the exact table/column names in
 *  supabase/migrations/002-008, persisted to mock-data/<table>.csv so the
 *  data survives a dev-server restart and can be opened directly in Excel.
 *
 *  On first run (no CSV files yet) each table is seeded with the same rows
 *  migration 003 inserts, plus three demo identities, and immediately
 *  written to disk. On every later run, whatever is on disk — including
 *  anything you've edited by hand in Excel — is loaded instead of the seed.
 *
 *  What this does NOT do: enforce Row Level Security, run the append-only
 *  audit trigger, or check any real Postgres constraint beyond the one
 *  uniqueness rule notification_log actually depends on (see query.ts).
 *  It exists so routes and pages have something realistic to read and
 *  write while working fully offline — not as a substitute for the real
 *  RLS-backed Postgres the e2e suite already requires.
 * ═══════════════════════════════════════════════════════════════════════
 */
import {
  ADMIN_ID, ADMIN_STAFF_DOMAIN, DUAL_ROLE_ID, LEARNER_ID, MENTOR3_ID,
} from "./ids";
import { isStale, loadTable, saveTable } from "./persist";
import * as DEMO from "./seed-demo";
import { terms } from "@/config/terminology";

export type Row = Record<string, unknown>;
export type ColumnType = "string" | "number" | "boolean" | "json";
export type ColumnSchema = { name: string; type: ColumnType };

const TABLES = [
  "profiles",
  "role_memberships",
  "learner_profiles",
  "learner_interests",
  "mentor_profiles",
  "admin_profiles",
  "admin_email_domains",
  // 290. The durable, admin-managed field taxonomy. Tracks still live in
  // `verticals`; this table owns only the category names and their order.
  "learning_categories",
  "verticals",
  // 306
  "partner_onboarding_settings",
  "partner_checks",
  "feature_flags",
  "flag_audit",
  "audit_log",
  "notification_log",
  "notification_preferences",
  "notification_settings",
  "campaigns",
  "campaign_control_settings",
  "campaign_control_transfers",
  "campaign_control_offers",
  "campaign_mentor_replacement_requests",
  "campaign_members",
  "campaign_invites",
  "campaign_waiting_resources",
  "campaign_waiting_questions",
  "campaign_waiting_votes",
  // 265. A partner's offer to teach a pool, and the creator's invitation to
  // make one. Reached only through src/lib/db/mock/poolPartnerChoiceRpc.ts.
  "campaign_partner_offers",
  "campaign_partner_invites",
  // 292. Private, short-lived de-duplication ledger for a pool creator's
  // aggregate reach. No mock page reads raw rows; only its RPC mirror does.
  "campaign_creator_view_events",
  // 214. Creator-authored FAQ, on a pool OR a class - one table, one
  // `kind`-free discriminator (exactly one of the two parent ids is set).
  "faq_entries",
  "partner_live_availability",
  "partner_availability_queue",
  "verification_submissions",
  "verification_documents",
  "mentor_profile_links",
  "mentor_publishing_restrictions",
  "mentor_restriction_settings",
  "mentor_standby",
  "session_replacements",
  "replacement_responses",
  "phone_verifications",
  "sessions",
  "session_participants",
  "session_ratings",
  "session_reconfirmations",
  "session_schedule_changes",
  "session_waitlist",
  "session_scratchpads",
  "session_scratchpad_revisions",
  "session_action_items",
  "safety_reports",
  "user_blocks",
  "session_deliverables",
  "session_materials",
  "policy_versions",
  "policy_acceptances",
  "deletion_requests",
  "payout_accounts",
  "payout_onboarding_requests",
  "payment_orders",
  "payment_events",
  "refunds",
  "payouts",
  "invoices",
  "credit_notes",
  "invoice_series",
  "dispute_settings",
  "session_disputes",
  "dispute_votes",
  "chargebacks",
  "recovery_cases",
  "tax_identity",
  "tax_rates",
  "tds_ledger",
  "reconciliation_runs",
  "reconciliation_discrepancies",
  "refund_policies",
  "refund_policy_settings",
  "user_policy_overrides",
  "session_refund_policy",
  "order_refund_policy",
  "admin_scopes",
  "order_beneficiaries",
  "payment_requests",
  "account_recovery_requests",
  "mentor_follows",
  "mentor_credentials",
  "topics",
  "mentor_topics",
  "learner_topics",
  "session_topics",
  // ── Phase D (migration 028) ──
  "session_questions",
  "session_live_recordings",
  "session_recording_grants",
  "session_question_settings",
  "question_votes",
  "certificates",
  "skill_credentials",
  "skill_credential_revocations",
  "referral_settings",
  "referral_codes",
  "referrals",
  "session_recordings",
  "session_recording_uploads",
  "recording_caption_tracks",
  "recording_playback_progress",
  "recording_retention_settings",
  "recording_storage_cleanup_jobs",
  // 294. A recording download is an optional, separate digital product —
  // never an extra state on class `payment_orders` or mentor payouts.
  "recording_download_settings",
  "recording_download_offers",
  "recording_download_orders",
  "recording_download_grants",
  "recording_download_gateway_events",
  "volume_tiers",
  "session_co_mentors",
  // ── V17 C1: the take rate as configuration (migration 107) ──
  "platform_fee_rates",
  "platform_fee_rules",
  // ── Live delivery (migration 029) ──
  "session_chapters",
  "order_chapters",
  "chapter_join_requests",
  "chapter_request_items",
  // 293. The provider destination is private: no general session read may
  // ever contain a bearer Zoom/Meet URL.
  "session_external_deliveries",
  // 302. Continuation meetings: as private as part 1.
  "session_external_delivery_parts",
  "live_rooms",
  "live_room_open_leases",
  "live_provider_participants",
  "media_budget_settings",
  "media_usage_reservations",
  "live_provider_usage_reservations",
  "live_attendance",
  "chat_settings",
  "chat_messages",
  "live_pulse",
  // ── Phase G (030) ──
  "review_reports",
  "commitment_settings",
  "identity_flags",
  // ── Phase H (031) ──
  "session_price_state",
  "tier_credits",
  // ── Phase I (032) ──
  "topic_creator_state",
  "topic_follows",
  "session_series",
  "series_enrolments",
  "fee_refund_policy",
  // ── J1 shared rate limits (033) ──
  "rate_limit_hits",
  "feature_flag_user_overrides",
  "support_conversations",
  "support_messages",
  "support_email_webhook_events",
  "support_faqs",
  // ── Learning-partner advisory (052) ──
  "advisory_requests",
  // ── Privacy-first nearby learning circles (066) ──
  "learning_circle_profiles",
  "learning_circle_interests",
  "partner_local_discovery_preferences",
  // ── Offline consulting, explainable recommendations and assessments (076–078) ──
  "offline_consulting_requests",
  "offline_consulting_attendees",
  "learner_search_signals",
  "pool_match_participants",
  "pool_request_settings",
  "search_synonyms",
  // ── Published notes: upvote, downvote, comment, share (113) ──
  "published_notes",
  "note_votes",
  "note_comments",
  "mentor_skill_endorsements",
  "assessment_templates",
  "assessment_questions",
  "assessment_answer_keys",
  "assessment_attempt_signals",
  "assessment_share_links",
  "assessment_share_redemptions",
  "assessment_runs",
  "assessment_assignments",
  "assessment_attempts",
  // ── Learner credential wallet and public proof (070) ──
  "learner_credential_profiles",
  "learner_credentials",
  "learner_credential_endorsements",
  "learner_digilocker_requests",
  "learner_profile_links",
  // ── Native product insights (054/059) ──
  "product_events",
  "analytics_settings",
  // ── Institution / LMS connectors (055) ──
  "institution_integrations",
  "integration_outbox",
  // ── Private cohort collaboration (056) ──
  "cohort_posts",
  "cohort_post_replies",
  "cohort_notes",
  // ── Institutions and cohorts (037) ──
  "institutions",
  "institution_admins",
  "cohorts",
  "cohort_members",
  "cohort_sessions",
  "cohort_admins",
  "cohort_join_policies",
  "cohort_join_events",
  "learner_credit_ledger",
  "institution_mentors",
  "refund_grants",
  "refund_subject_groups",
  "refund_subject_group_members",
  "refund_policy_delegation_requests",
  "cohort_class_terms",
  "institution_refund_policy",
  // ── Phone sign-in (041) ──
  "phone_signin_challenges",
  // ── Late join windows (043) ──
  "session_join_windows",
  "session_join_requests",
  // ── V13 expertise modes and quiet personalization (089–093) ──
  "workshop_settings",
  "webinar_settings",
  "webinar_presenters",
  "session_immersive_media",
  "research_studies",
  "research_screening_questions",
  "research_participation",
  "webinar_questions",
  "webinar_question_votes",
  "webinar_polls",
  "webinar_poll_responses",
  "recommendation_preferences",
  "search_exploration_settings",
  "session_timeout_settings",
  "recommendation_feedback",
  "hyper_lexicon",
  "hyper_query_expansions",
  "learner_schedule_preferences",
  "learning_affinity_edges",
  "recommendation_digest_state",
  "recommendation_digest_items",
  // ── V16 install/onboarding/personalized homes/seasonality (102–104) ──
  "onboarding_settings",
  "onboarding_questions",
  "learner_onboarding_answers",
  "learner_partner_discovery_preferences",
  "partner_learning_invites",
  "seasonal_events",
  // ── V15 runtime terminology + strict domain guardrails (098–099) ──
  "runtime_terminology",
  "runtime_branding",
  "live_device_claims",
  "learning_domain_terms",
  "learning_domain_transitions",
  // ── 119: how many parts auto-split may make, admin-configurable ──
  "milestone_auto_split_settings",
  // ── 184: one moderated media layer for every image the product shows ──
  "media_assets",
  // ── 188: how long one payment attempt may hold a seat ──
  "reservation_settings",
  // ── 197: evidence-backed public entities outside LearnRelay, and the
  //         sourced claims that put them in a result. See TABLE_SCHEMAS.
  "external_entities",
  "external_evidence",
  // ── 215: LeadOps. Growth-staff lead intelligence from AUTHORISED
  //         sources only — see the migration header for what it refuses
  //         to build and why. The mock cannot enforce the CHECK
  //         constraints that make provenance and suppression structural,
  //         so `probe:leadops` and the cucumber suite are the real proof.
  "lead_sources",
  "crm_leads",
  "lead_identities",
  "lead_contacts",
  "lead_activities",
  "lead_interests",
  "lead_scores",
  "lead_outreach",
  "lead_ingestion_runs",
  // ── 228: Promote. Reached only through src/lib/db/mock/promoteRpc.ts. ──
  "promotion_channels",
  "promotion_my_channels",
  "promotion_campaign_settings",
  "promotion_progress",
  "promotion_visits",
  // ── 246: Promote insights. Reached only through src/lib/db/mock/promoteRpc.ts. ──
  "promotion_place_facts",
  "promotion_place_topics",
  "promotion_insight_settings",
  // ── 237: Promote connections. Reached only through
  //         src/lib/db/mock/promoteConnectionsRpc.ts. ──
  "promotion_connection_platforms",
  "promotion_channel_connections",
  "promotion_connection_shares",
  // ── 241: AI understanding. Only the SETTINGS persist; the answer cache and
  //         daily usage are process memory on this driver (src/lib/db/mock/
  //         aiRpc.ts), so no fixture ever carries a spent budget. ──
  "ai_settings",
  // ── 262: the landing page's featured field. One row, read by everyone,
  //         written only through admin_set_landing_featured_category. ──
  "landing_settings",
  // ── 235: campaign demand signals. Reached only through
  //         src/lib/db/mock/demandSignalsRpc.ts. The three vocabulary tables
  //         load from mock-data/demand_*.csv, exported from the migration's
  //         seed by scripts/export-demand-vocabulary.ts — never typed here. ──
  "demand_topic_concepts",
  "demand_topic_terms",
  "demand_lexicon_terms",
  "campaign_demand_imports",
  "campaign_demand_signals",
  // ── 284: the published contact details. One row, read by everyone,
  //         written only through admin_set_contact_settings. ──
  "contact_settings",
  // ── 283: how a released payout reaches the partner. Reached only through
  //         src/lib/db/mock/payoutMethodsRpc.ts. Two singletons, the partner's
  //         UPI ID, and the append-only record of payments made by hand. ──
  "payout_method_settings",
  "partner_payout_upi",
  "manual_payout_payments",
  "gst_limit_settings",
] as const;

export type TableName = (typeof TABLES)[number];

const col = (name: string, type: ColumnType = "string"): ColumnSchema => ({ name, type });

export const TABLE_SCHEMAS: Record<TableName, ColumnSchema[]> = {
  profiles: [
    col("id"), col("full_name"), col("email"), col("phone"), col("phone_verified", "boolean"),
    col("preferred_language"), col("timezone"), col("active_role"), col("is_internal", "boolean"),
    col("created_at"), col("updated_at"), col("username"),
    // 184. Null is the normal, permanent-if-they-like state: no photograph.
    col("avatar_asset_id"),
  ],
  role_memberships: [
    col("user_id"), col("role"), col("status"), col("onboarded_at"), col("granted_by"),
    col("status_reason"), col("created_at"), col("updated_at"),
  ],
  // ⚠️  New columns go at the END of an existing table's list. The CSV
  //     reader matches by header name, but a file written before a rename
  //     still falls back to position — appending keeps both readings the
  //     same and keeps a hand-edited mock-data file loadable.
  learner_profiles: [
    col("user_id"), col("education_stage"), col("background"), col("goal"), col("created_at"), col("updated_at"),
    col("upheld_chargebacks", "number"), col("enrolment_requires_approval", "boolean"),
    col("primary_vertical_key"), col("current_level", "number"), col("current_goal_code"),
    col("institution_name"), col("area_of_study"), col("onboarding_completed_at"),
  ],
  learner_interests: [
    col("id", "number"), col("user_id"), col("vertical_key"), col("sub_vertical"), col("priority", "number"), col("created_at"),
  ],
  mentor_profiles: [
    col("user_id"), col("verified_title"), col("display_title"), col("domain"), col("bio"), col("demo_path"),
    col("service_status"), col("payout_account_ref"), col("kyc_status"), col("rating_avg", "number"),
    col("rating_count", "number"), col("sessions_completed", "number"), col("learners_taught", "number"),
    col("abandonment_flags", "number"), col("created_at"), col("updated_at"),
  ],
  admin_profiles: [col("user_id"), col("granted_by"), col("granted_at"), col("scopes", "json"), col("created_at")],
  admin_email_domains: [col("domain"), col("note"), col("created_at")],
  learning_categories: [
    col("key"), col("label"), col("sort_order", "number"), col("active", "boolean"),
    col("created_at"), col("updated_at"),
  ],
  verticals: [
    col("key"), col("label"), col("category"), col("enabled", "boolean"), col("sort_order", "number"),
    col("config", "json"), col("created_at"), col("updated_at"),
    // 292. Track discovery alone is not enough to make it an anonymous
    // creator-reach segment; platform staff approve this separately.
    col("creator_reach_eligible", "boolean"),
    // 306. Off by default: teaching here needs no proof unless switched on.
    col("teaching_proof_required", "boolean"),
  ],
  // 306. How a new tutor joins; ships as 'documents' (today's rule).
  partner_onboarding_settings: [col("id", "boolean"), col("mode"), col("updated_by"), col("updated_at")],
  // 306. What a reviewer checked — kinds and evidence, never a document.
  partner_checks: [
    col("id"), col("user_id"), col("kind"), col("evidence"), col("note"), col("checked_by"), col("checked_at"),
    col("revoked_at"), col("revoked_by"), col("revoke_reason"),
  ],
  feature_flags: [
    col("key"), col("enabled", "boolean"), col("description"), col("updated_by"), col("updated_at"),
    col("label"), col("category"), col("risk_level"), col("lifecycle"),
    col("learner_enabled", "boolean"), col("mentor_enabled", "boolean"),
    col("anonymous_enabled", "boolean"), col("is_guardrail", "boolean"),
    col("is_connected", "boolean"),
    // 160. The flag this one sits underneath. A child is off when any
    // ancestor is off — declared here so the mock can reproduce it rather
    // than each child remembering to check its own parent.
    col("parent_key"),
    // 125. Absent in a CSV written before that migration, which is why every
    // reader goes through rolloutOf() rather than touching this directly.
    col("rollout"),
  ],
  flag_audit: [
    col("id", "number"), col("scope"), col("target_key"), col("old_value", "boolean"), col("new_value", "boolean"),
    col("changed_by"), col("reason"), col("changed_at"),
  ],
  audit_log: [
    // 218. `actor_label` is a gate-verified operator NAME (today only the
    // /sales credential). Declared here or `persist()` drops it on write,
    // which would make the audit row look unattributed again.
    col("id", "number"), col("actor_id"), col("actor_label"), col("actor_role"),
    col("action"), col("entity_type"),
    col("entity_id"), col("reason"), col("metadata", "json"), col("created_at"),
  ],
  notification_log: [
    col("id", "number"), col("user_id"), col("event_type"), col("entity_id"), col("channel"), col("status"),
    col("payload", "json"), col("failure_reason"), col("read_at"), col("sent_at"),
    // 118: hides the row from the bell while keeping it as the idempotency claim.
    col("dismissed_at"),
    col("created_at"), col("updated_at"),
  ],
  notification_preferences: [
    col("user_id"), col("preferred_channel"), col("marketing_opt_in", "boolean"), col("feed_opt_in", "boolean"),
    // 251. An explicit pause silences optional notices without requiring a
    // person to undo every interest or follow. Keep it in the mock schema so
    // optional in-app alerts obey the same boundary as Postgres.
    col("optional_paused", "boolean"),
    col("created_at"), col("updated_at"),
  ],
  // ── 116: a notification is deleted when read; this is only its lifespan ──
  notification_settings: [
    col("id", "number"), col("retention_days", "number"), col("max_per_user", "number"), col("updated_by"), col("updated_at"),
  ],
  campaigns: [
    col("id"), col("originator_id"), col("title"), col("vertical_key"), col("description"),
    col("per_learner_paise", "number"), col("viability_paise", "number"), col("floor_learners", "number"),
    col("status"), col("mentor_id"), col("mentor_outline"), col("expires_at"),
    col("created_at"), col("updated_at"),
    // 148. Admin-settable only on a pool: a pool is discoverable on purpose,
    // since that visibility is what attracts a partner.
    col("visibility"),
    // 014 + 265. Who started it: 'learner' or 'mentor'. Declared, or
    // `persist()` would drop the value the app now writes.
    col("origin"),
    col("extension_count", "number"),
    col("campaign_owner_id"), col("teaching_lead_id"), col("mentor_slots", "number"),
  ],
  campaign_control_settings: [
    col("id", "number"), col("enabled", "boolean"), col("max_mentor_slots", "number"),
    col("max_replacement_requests", "number"), col("max_extensions", "number"),
    col("extension_days", "number"), col("updated_by"), col("updated_at"),
  ],
  campaign_control_transfers: [
    col("id"), col("campaign_id"), col("from_user_id"), col("to_user_id"),
    col("transfer_kind"), col("reason"), col("created_by"), col("created_at"),
  ],
  campaign_control_offers: [
    col("id"), col("campaign_id"), col("from_user_id"), col("to_user_id"),
    col("transfer_kind"), col("reason"), col("status"), col("expires_at"),
    col("created_at"), col("responded_at"),
  ],
  campaign_mentor_replacement_requests: [
    col("id"), col("campaign_id"), col("requested_by"), col("replacing_user_id"),
    col("requested_slots", "number"), col("reason"), col("status"), col("created_at"), col("resolved_at"),
  ],
  campaign_partner_offers: [
    col("id"), col("campaign_id"), col("partner_id"), col("outline"), col("status"),
    col("created_at"), col("updated_at"), col("decided_at"),
  ],
  campaign_partner_invites: [
    col("campaign_id"), col("partner_id"), col("invited_by"), col("created_at"),
  ],
  campaign_creator_view_events: [
    col("campaign_id"), col("viewer_id"), col("viewer_kind"), col("viewer_segment"),
    col("viewed_on"), col("created_at"),
  ],
  campaign_members: [
    col("campaign_id"), col("user_id"), col("invited_by"), col("invite_depth", "number"), col("joined_at"),
  ],
  campaign_invites: [
    col("id"), col("campaign_id"), col("token"), col("inviter_id"), col("invitee_id"), col("invitee_contact"),
    col("status"), col("depth", "number"), col("expires_at"), col("created_at"), col("updated_at"),
  ],
  campaign_waiting_resources: [
    col("id"), col("campaign_id"), col("created_by"), col("kind"), col("title"), col("url"), col("note"),
    col("sort_order", "number"), col("created_at"),
  ],
  campaign_waiting_questions: [
    col("id"), col("campaign_id"), col("asked_by"), col("body"), col("hidden_at"), col("hidden_by"), col("created_at"),
  ],
  campaign_waiting_votes: [col("question_id"), col("user_id"), col("created_at")],
  // 214. Every column the RPCs write is declared, or `persist()` drops it
  // on the way to CSV and the row comes back missing a field it had in
  // memory - the same reload gap the session_ratings note above records.
  faq_entries: [
    col("id"), col("campaign_id"), col("session_id"), col("question"), col("answer"),
    col("sort_order", "number"), col("review_status"), col("review_reason"),
    col("author_id"), col("author_role"), col("created_at"), col("updated_at"),
  ],
  partner_live_availability: [
    col("mentor_id"), col("available_until"), col("last_heartbeat_at"), col("quick_call_minutes", "number"), col("note"), col("updated_at"),
  ],
  partner_availability_queue: [
    col("id"), col("mentor_id"), col("learner_id"), col("status"), col("requested_at"), col("expires_at"), col("notified_at"), col("updated_at"),
  ],
  verification_submissions: [
    col("id"), col("user_id"), col("claimed_title"), col("exam"), col("stage"), col("vertical_key"),
    col("service_status"), col("status"), col("reviewer_id"), col("reviewer_note"),
    col("conduct_acknowledged_by"), col("conduct_acknowledged_at"), col("reviewed_at"),
    col("created_at"), col("updated_at"),
  ],
  verification_documents: [
    col("id", "number"), col("submission_id"), col("kind"), col("storage_path"), col("sha256"), col("uploaded_at"),
  ],
  mentor_profile_links: [
    col("id"), col("user_id"), col("platform"), col("url"), col("hostname"), col("status"),
    col("reviewer_id"), col("reviewer_note"), col("reviewed_at"), col("created_at"), col("updated_at"),
  ],
  // Migration 129: blocks NEW work only, never role suspension.
  mentor_publishing_restrictions: [
    col("id"), col("user_id"), col("restricted_at"), col("restricted_by"), col("reason"),
    col("ghosts_at_restriction", "number"), col("delivered_at_restriction", "number"),
    col("reliability_bps_at_restriction", "number"),
    col("lifted_at"), col("lifted_by"), col("lifted_reason"), col("created_at"),
  ],
  mentor_restriction_settings: [
    col("id", "boolean"), col("min_ghosts", "number"),
    col("max_reliability_bps", "number"), col("updated_by"), col("updated_at"),
  ],
  // Migration 130: cover pool + substitution, with learner consent.
  mentor_standby: [
    col("user_id"), col("vertical_key"), col("min_notice_hours", "number"),
    col("active", "boolean"), col("note"), col("created_at"), col("updated_at"),
  ],
  session_replacements: [
    col("id"), col("session_id"), col("original_mentor_id"), col("status"),
    col("proposed_mentor_id"), col("proposed_at"), col("proposed_by"),
    col("accepted_at"), col("expires_at"), col("reason"),
    col("created_at"), col("updated_at"),
  ],
  replacement_responses: [
    col("replacement_id"), col("learner_id"), col("response"),
    col("responded_at"), col("refund_paise", "number"),
  ],
  phone_verifications: [
    col("id"), col("user_id"), col("phone"), col("code_hash"), col("attempts", "number"),
    col("consumed_at"), col("expires_at"), col("created_at"),
  ],
  sessions: [
    col("id"), col("campaign_id"), col("mentor_id"), col("title"), col("vertical_key"),
    col("description"), col("price_paise", "number"), col("mode"), col("language"),
    col("scheduled_at"), col("duration_minutes", "number"), col("timezone"),
    col("floor_learners", "number"), col("capacity", "number"), col("status"),
    col("meeting_link"), col("completed_at"), col("cancelled_reason"),
    col("created_at"), col("updated_at"),
    // 032. Appended rather than inserted in place — new columns go at the
    // end so a file written before this still loads (see the note above).
    col("series_id"), col("series_index", "number"),
    col("engagement_kind"), col("advisory_request_id"), col("experience_type"),
    // 148. public | unlisted | roster. Appended, per the note above.
    col("visibility"),
  ],
  session_participants: [
    col("session_id"), col("user_id"), col("seat_status"), col("attended", "boolean"),
    col("joined_at"), col("enrolled_at"),
    // 188. When a hold lapses. Null on a confirmed seat — it is theirs — and
    // on a released one. Appended, per the note above.
    col("reserved_until"),
  ],
  session_ratings: [
    col("id"), col("session_id"), col("rater_id"), col("mentor_id"), col("stars", "number"),
    col("review"), col("created_at"), col("updated_at"),
    // ── F32 moderation columns (migration 030) — see rpc.ts's
    // replyToReview/reportReview/moderateReview, which set these on the
    // in-memory row. Without them here, persisting to CSV silently dropped
    // a reply or a hide the moment a different module instance reloaded.
    col("mentor_reply"), col("mentor_replied_at"),
    col("hidden_at"), col("hidden_by"), col("hidden_reason"),
    col("report_count", "number"),
  ],
  // Migration 128: T-24h / T-2h reconfirmation rungs.
  session_reconfirmations: [
    col("id"), col("session_id"), col("stage"), col("due_at"),
    col("confirmed_at"), col("confirmed_by"), col("at_risk_at"),
    col("notified_at"), col("created_at"),
  ],
  session_schedule_changes: [
    col("id"), col("session_id"), col("changed_by"), col("kind"), col("old_starts_at"),
    col("new_starts_at"), col("reason"), col("notice_hours", "number"), col("late", "boolean"),
    col("created_at"),
  ],
  session_waitlist: [
    col("id"), col("session_id"), col("user_id"), col("status"), col("position", "number"),
    col("offered_at"), col("offer_expires_at"), col("created_at"), col("updated_at"),
  ],
  session_scratchpads: [col("session_id"), col("body"), col("version", "number"), col("updated_by"), col("updated_at")],
  session_scratchpad_revisions: [col("id", "number"), col("session_id"), col("version", "number"), col("body"), col("edited_by"), col("created_at")],
  session_action_items: [col("id"), col("session_id"), col("learner_id"), col("assigned_by"), col("title"), col("note"), col("due_at"), col("completed_at"), col("created_at"), col("updated_at")],
  safety_reports: [
    col("id"), col("reporter_id"), col("reported_id"), col("session_id"), col("category"),
    col("detail"), col("status"), col("resolved_by"), col("resolution"), col("resolved_at"),
    col("created_at"), col("updated_at"),
  ],
  user_blocks: [col("blocker_id"), col("blocked_id"), col("reason"), col("created_at")],
  session_deliverables: [
    col("id"), col("session_id"), col("label"), col("sort_order", "number"), col("created_at"),
    col("tranche", "number"), col("completed_at"), col("completed_by"),
    // 258. The part this milestone covers; null = the per-class rule (255).
    col("chapter_id"),
  ],
  session_materials: [
    col("id"), col("session_id"), col("deliverable_id"), col("title"), col("storage_path"),
    col("content_type"), col("size_bytes", "number"), col("uploaded_by"), col("created_at"),
  ],
  policy_versions: [
    col("id"), col("kind"), col("version"), col("summary"), col("effective_at"), col("created_at"),
  ],
  policy_acceptances: [
    col("id"), col("user_id"), col("policy_kind"), col("version"), col("accepted_at"),
  ],
  deletion_requests: [
    col("id"), col("user_id"), col("requested_at"), col("completed_at"), col("outcome", "json"),
    col("status"), col("blockers", "json"), col("earliest_completion"), col("last_checked_at"),
  ],
  payout_accounts: [
    col("user_id"), col("gateway_account_ref"), col("gateway"), col("kyc_status"),
    col("kyc_note"), col("created_at"), col("updated_at"),
    col("payouts_held", "boolean"), col("hold_reason"),
  ],
  payout_onboarding_requests: [
    col("id"), col("mentor_id"), col("provider"), col("status"), col("mentor_note"),
    col("gateway_account_ref"), col("kyc_status"), col("operator_note"),
    col("requested_at"), col("updated_at"), col("resolved_at"), col("resolved_by"),
  ],
  payment_orders: [
    col("id"), col("session_id"), col("campaign_id"), col("learner_id"), col("mentor_id"),
    col("gateway_order_id"), col("gateway"), col("amount_paise", "number"),
    col("platform_fee_paise", "number"), col("mentor_amount_paise", "number"),
    col("platform_fee_bps", "number"), col("platform_fee_rule_id"),
    col("status"), col("refunded_paise", "number"), col("paid_at"), col("released_at"),
    col("created_at"), col("updated_at"),
    col("payer_user_id"),
    col("gateway_payment_id"),
    // 188. Money captured, seat already gone. The order is owed a refund and
    // nobody attends on it.
    col("unseated_at"), col("unseated_reason"),
  ],
  payment_events: [
    col("id", "number"), col("external_event_id"), col("order_id"), col("gateway"),
    col("event_type"), col("amount_paise", "number"), col("signature_valid", "boolean"),
    col("payload", "json"), col("processed_at"), col("error"), col("created_at"),
  ],
  refunds: [
    col("id"), col("order_id"), col("gateway_refund_id"), col("amount_paise", "number"),
    col("reason"), col("status"), col("requested_by"), col("created_at"), col("processed_at"),
    col("reason_code"), col("payee_user_id"),
    // ── Migration 138's submission-recovery columns, plus 139's intent key.
    // Appended, per the note above. The mock RPC has been setting all seven
    // on the in-memory row since those migrations landed, but none were
    // declared here, so every one of them was dropped the moment the row was
    // written to CSV — the same reload gap as session_ratings and topics
    // above, on the money path this time.
    //
    // What that cost: `gateway_submit_attempts` reset to 0 on reload, so the
    // bounded retry budget in 138 could never actually be exhausted, and
    // `intent_key` vanished, so 139's replay guard could not recognise a
    // repeated intent. Both are the mechanisms that stop one refund being
    // submitted to the aggregator twice.
    col("gateway_submit_state"), col("gateway_submit_attempts", "number"),
    col("gateway_submit_max_attempts", "number"), col("last_gateway_submit_at"),
    col("next_gateway_submit_at"), col("gateway_submit_error"), col("intent_key"),
    // 267: the payment a SECOND capture's refund goes back against. Appended.
    col("gateway_payment_id"),
  ],
  payouts: [
    col("id"), col("mentor_id"), col("session_id"), col("gateway_payout_id"),
    col("amount_paise", "number"), col("tranche", "number"), col("status"),
    col("failure_reason"), col("created_at"), col("paid_at"),
    col("attempts", "number"), col("max_attempts", "number"),
    col("last_attempt_at"), col("next_retry_at"),
    col("tds_paise", "number"), col("net_paise", "number"),
    col("order_id"),
    // 283. Empty on a row written before 283, which reads as route.
    col("payout_method"),
  ],
  invoices: [
    col("id"), col("order_id"), col("financial_year"), col("number", "number"),
    col("invoice_number"), col("learner_id"), col("amount_paise", "number"),
    col("platform_fee_paise", "number"), col("issued_at"),
    col("taxable_value_paise", "number"), col("tax_rate_bps", "number"),
    col("tax_amount_paise", "number"), col("sac_code"), col("gstin"),
    col("billed_to_user_id"),
    // 284. Stamped at issue by trg_invoices_business_model; mirrored in rpc.ts.
    col("business_model"),
  ],
  credit_notes: [
    col("id"), col("invoice_id"), col("refund_id"), col("financial_year"),
    col("number", "number"), col("note_number"), col("amount_paise", "number"),
    col("reason"), col("issued_at"),
    col("taxable_value_paise", "number"), col("tax_rate_bps", "number"),
    col("tax_amount_paise", "number"),
  ],
  invoice_series: [col("financial_year"), col("last_number", "number")],

  // ── Disputes, chargebacks, recovery (migration 020) ─────────────────
  dispute_settings: [
    col("id", "boolean"), col("window_hours", "number"), col("majority_bps", "number"),
    col("escalate_after_hours", "number"), col("updated_at"),
  ],
  session_disputes: [
    col("id"), col("session_id"), col("tranche", "number"), col("deliverable_id"),
    col("status"), col("paid_learners", "number"), col("votes", "number"),
    col("opened_at"), col("resolved_by"), col("resolution"), col("resolved_at"),
    col("created_at"), col("updated_at"),
  ],
  dispute_votes: [
    col("dispute_id"), col("user_id"), col("reason"), col("created_at"),
  ],
  chargebacks: [
    col("id"), col("order_id"), col("gateway_chargeback_id"),
    col("amount_paise", "number"), col("reason"), col("status"),
    col("after_release", "boolean"), col("evidence", "json"),
    col("evidence_submitted_at"), col("received_at"), col("resolved_at"), col("updated_at"),
  ],
  recovery_cases: [
    col("id"), col("mentor_id"), col("chargeback_id"), col("amount_paise", "number"),
    col("status"), col("exposure_paise", "number"), col("note"),
    col("resolved_by"), col("resolved_at"), col("created_at"), col("updated_at"),
  ],

  // ── Tax and reconciliation (migration 021) ──────────────────────────
  tax_identity: [
    col("id", "boolean"), col("legal_name"), col("gstin"), col("address"),
    col("place_of_supply_state_code"), col("updated_at"),
  ],
  tax_rates: [
    col("id"), col("kind"), col("code"), col("label"), col("rate_bps", "number"),
    col("threshold_paise", "number"), col("effective_from"), col("effective_to"),
    col("note"), col("created_at"),
  ],
  tds_ledger: [
    col("id"), col("mentor_id"), col("payout_id"), col("financial_year"),
    col("gross_paise", "number"), col("tds_paise", "number"), col("section"),
    col("rate_bps", "number"), col("cumulative_gross_paise", "number"), col("created_at"),
  ],
  reconciliation_runs: [
    col("id"), col("run_date"), col("gateway"), col("compared", "number"),
    col("matched", "number"), col("discrepancies", "number"), col("status"),
    col("error"), col("started_at"), col("finished_at"),
  ],
  reconciliation_discrepancies: [
    col("id"), col("run_id"), col("order_id"), col("gateway_order_id"), col("kind"),
    col("our_state"), col("their_state"), col("our_amount_paise", "number"),
    col("their_amount_paise", "number"), col("status"), col("resolved_by"),
    col("resolution"), col("resolved_at"), col("escalated_at"), col("created_at"),
  ],

  // ── Refund policy tiers (migration 022) ─────────────────────────────
  refund_policies: [
    col("id"), col("tier"), col("label"), col("description"),
    col("far_hours", "number"), col("near_hours", "number"),
    col("refund_bps_far", "number"), col("refund_bps_mid", "number"),
    col("refund_bps_near", "number"), col("refund_bps_no_show", "number"),
    col("non_delivery_bps", "number"), col("version", "number"),
    col("effective_from"), col("effective_to"), col("created_at"),
  ],
  refund_policy_settings: [
    col("id", "boolean"), col("default_tier"), col("allowed_tiers", "json"),
    col("updated_at"),
  ],
  user_policy_overrides: [
    col("user_id"), col("allowed_tiers", "json"), col("granted_by"),
    col("reason"), col("created_at"), col("updated_at"),
  ],
  session_refund_policy: [
    col("session_id"), col("tier"), col("policy_id"), col("set_by"),
    col("set_at"), col("updated_at"),
  ],
  order_refund_policy: [
    col("order_id"), col("tier"), col("policy_id"), col("acknowledged_at"),
    col("created_at"),
  ],

  // ── Admin scopes (migration 023) ────────────────────────────────────
  admin_scopes: [
    col("scope"), col("label"), col("description"), col("sort_order", "number"),
  ],

  // ── Payer / beneficiary and multi-seat (migration 024) ──────────────
  order_beneficiaries: [
    col("order_id"), col("user_id"), col("created_at"),
  ],
  payment_requests: [
    col("id"), col("token"), col("session_id"), col("requested_by"), col("note"),
    col("status"), col("order_id"), col("paid_by"), col("paid_at"),
    col("expires_at"), col("created_at"),
    // 185. Opening the payment sheet is a claim, not a payment. `paid_by`
    // and `paid_at` are written only by a captured gateway event.
    col("claimed_by"), col("claimed_at"),
  ],

  // ── Recovery and follows (migration 025) ────────────────────────────
  account_recovery_requests: [
    col("id"), col("user_id"), col("channel"), col("status"), col("new_email"),
    col("approved_by"), col("evidence"), col("code_hash"), col("attempts", "number"),
    col("verified_at"), col("completed_at"), col("expires_at"), col("created_at"),
  ],
  mentor_follows: [
    col("follower_id"), col("mentor_id"), col("created_at"),
  ],

  // ── Credentials and topics (migration 026) ──────────────────────────
  mentor_credentials: [
    col("id"), col("user_id"), col("domain"), col("verified_title"),
    col("evidence_class"), col("submission_id"), col("approved_by"),
    col("approved_at"), col("created_at"),
    // Migration 145. Declared here or `persist()` drops them on write —
    // a revocation that survives in memory and vanishes on restart is
    // worse than one that never applied, because it looks like it worked.
    col("revoked_at"), col("revoked_by"), col("revoked_reason"),
  ],
  topics: [
    col("slug"), col("label"), col("created_by"), col("usage_count", "number"),
    col("status"), col("merged_into"), col("created_at"),
    // ── I1 moderation columns (migration 032) — see rpc.ts's blockTopic/
    // unblockTopic, which set these on the in-memory row. Same reload gap
    // as session_ratings above without them declared here.
    col("blocked_by"), col("blocked_at"), col("blocked_reason"),
    col("reviewed_at"), col("reviewed_by"),
  ],
  mentor_topics: [col("user_id"), col("topic_slug"), col("created_at")],
  learner_topics: [col("user_id"), col("topic_slug"), col("created_at")],
  session_topics: [col("session_id"), col("topic_slug"), col("created_at")],

  // ── Phase D (migration 028) ──
  session_questions: [
    col("id"), col("session_id"), col("asked_by"), col("body"),
    col("anonymous", "boolean"), col("upvotes", "number"),
    col("answered_at"), col("answer"), col("created_at"),
    col("question_kind"), col("moderation_status"), col("body_fingerprint"),
    col("hidden_at"), col("hidden_by"), col("hidden_reason"),
    // 201. Which anonymity promise the question was asked under.
    col("anonymous_locked", "boolean"),
  ],
  session_live_recordings: [
    col("id"), col("session_id"), col("started_by"), col("started_at"),
    col("stopped_by"), col("stopped_at"), col("provider"),
    col("provider_can_record", "boolean"), col("created_at"),
  ],
  session_recording_grants: [
    col("session_id"), col("user_id"), col("granted_by"), col("granted_at"),
    col("requested_at"), col("reason"),
  ],
  session_question_settings: [
    col("session_id"), col("prejoin_enabled", "boolean"),
    col("max_open_per_learner", "number"), col("updated_by"), col("updated_at"),
  ],
  question_votes: [col("question_id"), col("user_id"), col("created_at")],
  certificates: [
    col("id"), col("session_id"), col("learner_id"), col("code"),
    col("learner_name"), col("session_title"), col("mentor_name"),
    col("mentor_title"), col("vertical_key"), col("session_date"),
    col("duration_minutes", "number"), col("issued_at"),
  ],
  skill_credentials: [
    col("id"), col("code"), col("learner_id"), col("session_id"), col("assessment_attempt_id"), col("issued_by"),
    col("learner_name"), col("skill_name"), col("session_title"), col("assessment_title"),
    col("mentor_name"), col("mentor_title"), col("vertical_key"), col("score_bps", "number"),
    col("pass_bps", "number"), col("project_title"), col("evidence_url"), col("criteria_text"),
    col("mentor_endorsement"), col("issued_at"),
  ],
  skill_credential_revocations: [col("credential_id"), col("revoked_by"), col("reason"), col("revoked_at")],
  referral_settings: [
    col("id", "number"), col("reward_paise", "number"),
    col("max_rewards_per_user", "number"), col("updated_at"),
  ],
  referral_codes: [col("user_id"), col("code"), col("created_at")],
  referrals: [
    col("id"), col("referrer_id"), col("referred_id"), col("status"),
    col("reward_paise", "number"), col("qualified_at"), col("rewarded_at"),
    col("created_at"),
  ],
  session_recordings: [
    col("id"), col("session_id"), col("storage_path"),
    col("duration_seconds", "number"), col("available_until"), col("created_at"),
    // 029 added these four; 045 adds captions_path. All five were missing
    // from this schema until now, which meant persist() silently dropped
    // them on every write — harmless by luck (every reader treats a
    // missing `visible` as "not false", i.e. still visible) but worth
    // fixing in the same edit that touches this array anyway.
    col("uploaded_by"), col("removal_requested_at"), col("removal_reason"),
    col("visible", "boolean"), col("captions_path"),
  ],
  session_recording_uploads: [
    col("id"), col("session_id"), col("uploaded_by"), col("purpose"),
    col("storage_path"), col("content_type"), col("size_bytes", "number"),
    col("status"), col("created_at"), col("uploaded_at"), col("published_at"),
    col("abandoned_at"), col("deleted_at"),
  ],
  recording_caption_tracks: [
    col("id"), col("recording_id"), col("language_code"), col("label"),
    col("storage_path"), col("is_default", "boolean"), col("uploaded_by"), col("created_at"),
  ],
  recording_playback_progress: [
    col("recording_id"), col("user_id"), col("position_seconds", "number"),
    col("duration_seconds", "number"), col("completed", "boolean"), col("updated_at"),
  ],
  recording_retention_settings: [
    col("id", "boolean"), col("retention_days", "number"), col("updated_by"), col("updated_at"),
  ],
  recording_storage_cleanup_jobs: [
    col("id"), col("recording_id"), col("storage_path"), col("artifact_kind"),
    col("available_until_snapshot"), col("status"), col("attempts", "number"), col("available_at"),
    col("locked_at"), col("lock_token"), col("deleted_at"), col("last_error"),
    col("created_at"), col("updated_at"),
  ],
  // 294. These tables are RPC-only in production. The mock keeps them in
  // CSV solely so offline screens can exercise the same state machine.
  recording_download_settings: [
    col("id", "boolean"), col("default_price_paise", "number"), col("default_license"),
    col("updated_by"), col("updated_at"),
  ],
  recording_download_offers: [
    col("id"), col("recording_id"), col("session_id"), col("mentor_id"), col("status"),
    col("suggested_price_paise", "number"), col("price_paise", "number"), col("license_version"),
    col("rights_confirmed_at"), col("rights_confirmed_by"), col("submitted_at"),
    col("reviewed_at"), col("reviewed_by"), col("review_reason"), col("created_at"), col("updated_at"),
  ],
  recording_download_orders: [
    col("id"), col("offer_id"), col("recording_id"), col("buyer_id"),
    col("amount_paise", "number"), col("license_version"), col("status"), col("gateway"),
    col("gateway_order_id"), col("gateway_payment_id"), col("captured_at"),
    col("created_at"), col("updated_at"),
  ],
  recording_download_grants: [
    col("id"), col("order_id"), col("recording_id"), col("buyer_id"), col("granted_at"),
    col("revoked_at"), col("revoked_by"), col("revoke_reason"),
  ],
  recording_download_gateway_events: [
    col("id"), col("gateway"), col("external_event_id"), col("gateway_order_id"),
    col("event_type"), col("amount_paise", "number"), col("order_id"), col("received_at"),
  ],
  volume_tiers: [
    col("id"), col("min_learners", "number"), col("discount_bps", "number"),
    col("active", "boolean"), col("created_at"),
  ],
  session_co_mentors: [
    col("session_id"), col("mentor_id"), col("share_bps", "number"),
    col("accepted_at"), col("created_at"),
  ],

  // ── Live delivery (migration 029) ──
  session_chapters: [
    col("id"), col("session_id"), col("title"), col("description"),
    col("sort_order", "number"), col("price_paise", "number"),
    col("duration_minutes", "number"), col("created_at"),
  ],
  order_chapters: [col("order_id"), col("chapter_id")],
  chapter_join_requests: [
    col("id"), col("session_id"), col("learner_id"), col("amount_paise", "number"),
    col("status"), col("order_id"), col("expires_at"), col("created_at"),
  ],
  chapter_request_items: [col("request_id"), col("chapter_id")],
  // 293. This is deliberately a separate, RPC-only table rather than the
  // public `sessions.meeting_link` column. The mock mirrors the production
  // shape so a local UI cannot accidentally depend on a leaked URL.
  session_external_deliveries: [
    col("session_id"), col("provider"), col("join_url"), col("time_limit_minutes", "number"), col("version", "number"),
    col("created_by"), col("updated_by"), col("created_at"), col("updated_at"),
  ],
  session_external_delivery_parts: [
    col("session_id"), col("part_no", "number"), col("join_url"), col("created_by"), col("created_at"),
  ],
  live_rooms: [
    col("session_id"), col("provider"), col("room_ref"),
    col("opened_at"), col("closed_at"), col("created_at"),
  ],
  live_room_open_leases: [
    col("session_id"), col("token"), col("claimed_by"), col("expires_at"),
    col("created_at"), col("updated_at"),
  ],
  live_provider_participants: [
    col("session_id"), col("provider"), col("user_id"),
    col("provider_participant_id"), col("custom_participant_id"),
    col("created_at"), col("updated_at"),
  ],
  media_budget_settings: [
    col("id", "number"), col("monthly_budget_microusd", "number"),
    col("video_microusd_per_minute", "number"), col("audio_microusd_per_minute", "number"),
    col("video_soft_limit_bps", "number"), col("max_reserved_minutes_per_person", "number"),
    col("updated_by"), col("updated_at"),
  ],
  media_usage_reservations: [
    col("id"), col("billing_month"), col("session_id"), col("user_id"),
    col("provider"), col("media_mode"), col("reserved_minutes", "number"),
    col("reserved_microusd", "number"), col("created_at"),
  ],
  live_provider_usage_reservations: [
    col("id"), col("session_id"), col("provider"), col("period_key"),
    col("reserved_minutes", "number"), col("actual_minutes", "number"),
    col("created_at"), col("reconciled_at"),
  ],
  live_attendance: [
    col("session_id"), col("user_id"), col("first_joined_at"),
    col("last_seen_at"), col("seconds_present", "number"),
  ],
  chat_settings: [
    col("session_id"), col("enabled", "boolean"), col("posting_enabled", "boolean"),
    col("replies_enabled", "boolean"), col("cooldown_seconds", "number"),
    col("updated_by"), col("updated_at"),
  ],
  chat_messages: [
    col("id"), col("session_id"), col("author_id"), col("body"), col("reply_to"),
    col("hidden_at"), col("hidden_by"), col("hidden_reason"), col("created_at"),
  ],
  live_pulse: [
    col("session_id"), col("user_id"), col("signal"), col("updated_at"),
  ],

  // ── Phase G (030) ──
  review_reports: [
    col("id"), col("rating_id"), col("reporter_id"), col("reason"), col("detail"),
    col("status"), col("resolved_by"), col("resolved_at"), col("created_at"),
  ],
  commitment_settings: [
    col("id", "number"), col("base_concurrent", "number"),
    col("per_clean_delivery", "number"), col("max_concurrent", "number"),
    col("buffer_minutes", "number"), col("updated_at"),
  ],
  identity_flags: [
    col("id"), col("submission_id"), col("user_id"), col("kind"), col("detail"),
    col("status"), col("reviewed_by"), col("reviewed_at"), col("created_at"),
  ],

  // ── Phase H (031) ──
  session_price_state: [
    col("session_id"), col("effective_price_paise", "number"),
    col("achieved_at_learners", "number"), col("updated_at"),
  ],
  tier_credits: [
    col("id"), col("session_id"), col("order_id"), col("learner_id"),
    col("amount_paise", "number"), col("from_price_paise", "number"),
    col("to_price_paise", "number"), col("refund_id"), col("created_at"),
  ],

  // ── Phase I (032) ──
  topic_creator_state: [
    col("user_id"), col("blocked_in_window", "number"),
    col("requires_review", "boolean"), col("updated_at"),
  ],
  topic_follows: [
    col("user_id"), col("topic_slug"), col("notified_at"), col("created_at"),
  ],
  session_series: [
    col("id"), col("mentor_id"), col("title"), col("vertical_key"), col("cadence"),
    col("occurrences", "number"), col("price_paise", "number"), col("created_at"),
    // 148. Every occurrence inherits this, so a private batch is set once
    // rather than 52 times with one miss exposing the lot.
    col("visibility"),
  ],
  series_enrolments: [
    col("id"), col("series_id"), col("learner_id"), col("order_id"),
    col("sessions_covered", "number"), col("created_at"),
  ],
  fee_refund_policy: [
    col("id", "number"), col("reverse_on_non_delivery", "boolean"),
    col("reverse_on_withdrawal", "boolean"), col("updated_by"), col("updated_at"),
  ],
  // ⚠️  V17 FIX: missing from TABLE_SCHEMAS entirely — migration 107 added
  //     this table but the mock schema was never updated to match.
  platform_fee_rates: [
    col("id"), col("vertical_key"), col("fee_bps", "number"),
    col("effective_from"), col("effective_to"), col("note"), col("set_by"), col("created_at"),
  ],
  platform_fee_rules: [
    col("id"), col("name"), col("priority", "number"), col("enabled", "boolean"), col("fee_bps", "number"),
    col("session_id"), col("mentor_id"), col("vertical_key"),
    col("min_amount_paise", "number"), col("max_amount_paise", "number"),
    col("min_series_index", "number"), col("max_series_index", "number"),
    col("min_series_occurrences", "number"), col("max_series_occurrences", "number"),
    col("mentor_incident_kind"), col("min_mentor_incidents", "number"), col("incident_lookback_days", "number"),
    col("effective_from"), col("effective_to"), col("note"), col("set_by"), col("created_at"),
  ],
  rate_limit_hits: [
    col("id", "number"), col("bucket"), col("subject"), col("created_at"),
  ],
  feature_flag_user_overrides: [
    col("flag_key"), col("user_id"), col("enabled", "boolean"), col("reason"),
    col("updated_by"), col("created_at"), col("updated_at"),
  ],
  support_conversations: [
    col("id"), col("user_id"), col("guest_name"), col("guest_email"), col("category"),
    col("subject"), col("status"), col("priority"), col("context", "json"), col("assigned_to"),
    col("last_message_at"), col("created_at"), col("updated_at"),
  ],
  support_messages: [
    col("id"), col("conversation_id"), col("sender_kind"), col("sender_id"), col("body"), col("created_at"),
    col("email_delivery_status"), col("email_delivery_error"), col("email_delivery_attempted_at"),
    col("email_delivery_attempt_count", "number"), col("email_delivery_provider_id"),
    col("email_delivery_next_retry_at"), col("email_delivery_last_event_at"),
  ],
  support_email_webhook_events: [
    col("svix_id"), col("provider_message_id"), col("event_type"),
    col("event_created_at"), col("received_at"), col("matched_message_id"),
    col("processing_result"), col("metadata", "json"),
  ],
  support_faqs: [col("key"), col("category"), col("question"), col("answer"), col("keywords", "json"), col("href"), col("enabled", "boolean"), col("sort_order", "number"), col("updated_by"), col("updated_at")],
  advisory_requests: [
    col("id"), col("learner_id"), col("preferred_partner_id"), col("accepted_by"),
    col("session_id"), col("kind"), col("title"), col("goal"), col("context_summary"),
    col("joining_date"), col("desired_start_at"), col("timezone"), col("language"),
    col("mode"), col("duration_minutes", "number"), col("budget_max_paise", "number"),
    col("visibility"), col("confidentiality_acknowledged_at"), col("partner_note"),
    col("status"), col("created_at"), col("updated_at"),
  ],
  learning_circle_profiles: [
    col("user_id"), col("display_alias"), col("city_code"), col("city_label"),
    col("area_label"), col("radius_km", "number"), col("online_ok", "boolean"),
    col("in_person_ok", "boolean"), col("languages", "json"), col("topic_slugs", "json"),
    col("availability_summary"), col("intro"), col("adult_confirmed_at"),
    col("enabled", "boolean"), col("created_at"), col("updated_at"),
  ],
  learning_circle_interests: [
    col("id"), col("requester_id"), col("recipient_id"), col("status"),
    col("matched_at"), col("created_at"), col("updated_at"),
  ],
  partner_local_discovery_preferences: [
    col("partner_id"), col("enabled", "boolean"), col("city_code"), col("city_label"),
    col("area_label"), col("topic_slugs", "json"), col("languages", "json"),
    col("accepts_online", "boolean"), col("accepts_in_person", "boolean"),
    col("availability_note"), col("consented_at"), col("created_at"), col("updated_at"),
  ],
  offline_consulting_requests: [
    col("id"), col("requester_id"), col("preferred_partner_id"), col("accepted_by"),
    col("title"), col("outcome"), col("city_code"), col("city_label"), col("area_label"),
    col("venue_type"), col("starts_at"), col("timezone"), col("duration_minutes", "number"),
    col("capacity", "number"), col("visibility"), col("status"),
    col("professional_fee_paise", "number"), col("transport_paise", "number"),
    col("accommodation_paise", "number"), col("venue_paise", "number"),
    col("equipment_rental_paise", "number"), col("consumables_paise", "number"),
    col("maintenance_paise", "number"), col("contingency_paise", "number"),
    col("quote_total_paise", "number"), col("cost_responsibility_note"), col("logistics_note"),
    col("safety_acknowledged_at"), col("accepted_at"), col("cancelled_at"), col("completed_at"),
    col("created_at"), col("updated_at"),
  ],
  offline_consulting_attendees: [
    col("request_id"), col("user_id"), col("attendee_role"), col("status"), col("invited_by"),
    col("invited_at"), col("responded_at"),
  ],
  learner_search_signals: [
    col("id"), col("user_id"), col("query_text"), col("query_normalized"), col("query_fingerprint"),
    col("vertical_key"), col("language"), col("topic_tokens", "json"), col("visibility"),
    col("last_searched_at"), col("expires_at"), col("created_at"),
    // ── 110: promoting a signal into a standing pool-matching request ──
    col("is_pool_request", "boolean"), col("pool_status"), col("converted_campaign_id"),
    col("pool_expires_at"),
  ],
  pool_match_participants: [
    col("id"), col("anchor_signal_id"), col("participant_user_id"), col("matched_at"),
    col("anchor_notified_at"), col("participant_notified_at"),
  ],
  pool_request_settings: [
    col("id", "number"), col("default_expiry_days", "number"), col("allow_learner_override", "boolean"),
    col("updated_by"), col("updated_at"),
  ],
  milestone_auto_split_settings: [
    col("id", "number"), col("min_parts", "number"), col("max_parts", "number"),
    col("updated_by"), col("updated_at"),
  ],
  // ── 188: tunable at runtime, because the right hold is an operational
  //     judgement that will change with real UPI data. ──
  reservation_settings: [
    col("id", "number"), col("hold_minutes", "number"),
    col("overage_seats", "number"), col("overage_min_capacity", "number"),
    col("updated_by"), col("updated_at"),
    // 265. Hours a pool member's seat is kept for them after confirmation.
    col("pool_member_window_hours", "number"),
  ],
  // ── 184: moderated media. One table, four kinds, one review queue. ──
  media_assets: [
    col("id"), col("owner_user_id"), col("kind"), col("storage_path"),
    col("moderation_status"), col("content_type"), col("width", "number"),
    col("height", "number"), col("file_size", "number"), col("created_at"),
    col("moderated_at"), col("moderated_by"), col("rejection_reason"),
  ],
  /*
   * ── 197: evidence-backed public entities outside LearnRelay ──
   *
   * ⚠️  A TABLE THE PGLITE LOADER CANNOT SEE IS A TABLE THAT SEEDS EMPTY.
   *
   *     `seedCsv.ts` iterates TABLE_SCHEMAS, not the contents of
   *     `mock-data/`. Both CSVs existed, both were correct, and the
   *     search returned nothing on every query because the loader never
   *     looked at a table it had no schema for — silently, with no
   *     warning, because an absent table is indistinguishable from an
   *     empty one once you are past the loader.
   *
   *     Note what is NOT here: no phone, no email, no address, no
   *     inferred attribute. The SQL has no such columns either (197); the
   *     two agreeing is the point.
   */
  external_entities: [
    col("id"), col("display_name"), col("kind"), col("headline"),
    col("claimed_by"), col("claimed_at"),
    col("withdrawn_at"), col("withdraw_reason"),
    col("created_at"), col("created_by"),
  ],
  external_evidence: [
    col("id"), col("entity_id"), col("claim"), col("source_url"),
    col("source_type"), col("observed_at"), col("confidence", "number"),
    col("created_at"),
  ],
  // ── 111: admin-curated term -> canonical phrase substitutions applied before tokenisation ──
  search_synonyms: [
    col("id"), col("term"), col("canonical"), col("updated_by"), col("updated_at"), col("created_at"),
  ],
  // ── 113: publish/upvote/downvote/comment ──
  published_notes: [
    col("id"), col("author_id"), col("vertical_key"), col("topic_slug"), col("title"), col("body"),
    col("attachment_path"), col("attachment_content_type"), col("status"),
    col("hidden_at"), col("hidden_by"), col("hidden_reason"), col("created_at"), col("updated_at"),
  ],
  note_votes: [
    col("note_id"), col("user_id"), col("vote", "number"), col("created_at"),
  ],
  note_comments: [
    col("id"), col("note_id"), col("author_id"), col("body"),
    col("hidden_at"), col("hidden_by"), col("hidden_reason"), col("created_at"),
  ],
  mentor_skill_endorsements: [
    col("id"), col("mentor_id"), col("endorser_id"), col("session_id"), col("skill_slug"),
    col("note"), col("visible", "boolean"), col("created_at"), col("updated_at"),
  ],
  assessment_templates: [
    col("id"), col("creator_id"), col("session_id"), col("cohort_id"), col("title"), col("description"),
    col("vertical_key"), col("language"), col("cadence"), col("next_run_at"), col("cadence_timezone"),
    col("window_minutes", "number"), col("duration_minutes", "number"), col("question_limit", "number"),
    col("randomize_questions", "boolean"), col("randomize_options", "boolean"), col("unannounced", "boolean"),
    col("pass_bps", "number"), col("max_attempts", "number"), col("status"),
    col("public_results_allowed", "boolean"), col("attendance_share_allowed", "boolean"),
    // 122: 'immediate' or 'on_release' — an exam with a long window cannot let
    // the first finisher brief everybody else.
    col("result_release"),
    col("created_at"), col("updated_at"),
  ],
  assessment_questions: [
    col("id"), col("template_id"), col("sequence_no", "number"), col("kind"), col("prompt"),
    col("options", "json"), col("points", "number"), col("explanation"), col("active", "boolean"),
    col("created_at"), col("updated_at"),
  ],
  assessment_answer_keys: [
    col("question_id"), col("correct_answers", "json"), col("created_at"), col("updated_at"),
  ],
  assessment_runs: [
    col("id"), col("template_id"), col("source"), col("opens_at"), col("closes_at"), col("status"),
    col("question_order", "json"), col("created_by"),
    // 122: when the creator released marks for this run, and who did it.
    col("results_released_at"), col("results_released_by"),
    col("created_at"), col("updated_at"),
  ],
  assessment_assignments: [
    col("run_id"), col("learner_id"), col("required", "boolean"), col("assigned_by"), col("status"),
    col("created_at"), col("updated_at"),
  ],
  assessment_attempts: [
    col("id"), col("run_id"), col("learner_id"), col("attempt_no", "number"), col("answers", "json"),
    // 120: this candidate's own paper, and the clock that is actually enforced.
    col("question_ids", "json"), col("deadline_at"),
    col("score_points", "number"), col("max_points", "number"), col("score_bps", "number"),
    col("passed", "boolean"), col("status"), col("started_at"), col("submitted_at"), col("graded_at"),
    col("public_enabled", "boolean"), col("public_code"), col("share_attendance", "boolean"),
    col("disclosure_text"), col("published_at"), col("created_at"), col("updated_at"),
  ],
  assessment_attempt_signals: [
    col("attempt_id"), col("kind"), col("occurrences", "number"), col("first_at"), col("last_at"),
  ],
  assessment_share_links: [
    col("id"), col("run_id"), col("token"), col("created_by"), col("label"),
    col("enabled", "boolean"), col("expires_at"), col("max_uses", "number"),
    col("uses", "number"), col("created_at"), col("updated_at"),
  ],
  assessment_share_redemptions: [
    col("link_id"), col("user_id"), col("redeemed_at"),
  ],
  product_events: [
    col("id", "number"), col("event_name"), col("actor_id"), col("entity_type"),
    col("entity_id"), col("properties", "json"), col("environment"), col("occurred_at"),
  ],
  analytics_settings: [
    col("id", "number"), col("retention_days", "number"), col("updated_by"), col("updated_at"),
  ],
  institution_integrations: [
    col("id"), col("institution_id"), col("kind"), col("display_name"),
    col("endpoint_url"), col("secret_key_ref"), col("event_types", "json"),
    col("enabled", "boolean"), col("created_by"), col("created_at"), col("updated_at"),
  ],
  integration_outbox: [
    col("id"), col("integration_id"), col("event_type"), col("entity_type"),
    col("entity_id"), col("dedupe_key"), col("payload", "json"), col("status"),
    col("attempts", "number"), col("available_at"), col("locked_at"), col("lock_token"),
    col("delivered_at"), col("last_error"), col("created_at"), col("updated_at"),
  ],
  cohort_posts: [
    col("id"), col("cohort_id"), col("author_id"), col("kind"), col("body"),
    col("resource_url"), col("pinned", "boolean"), col("hidden_at"), col("hidden_by"),
    col("hidden_reason"), col("created_at"), col("updated_at"),
  ],
  cohort_post_replies: [
    col("id"), col("post_id"), col("author_id"), col("body"), col("hidden_at"),
    col("hidden_by"), col("hidden_reason"), col("created_at"),
  ],
  cohort_notes: [
    col("id"), col("cohort_id"), col("title"), col("content"), col("version", "number"),
    col("note_format"), col("language"),
    col("created_by"), col("updated_by"), col("created_at"), col("updated_at"),
  ],
  institutions: [
    col("id"), col("name"), col("kind"), col("city"), col("state"), col("contact_email"),
    col("verified_at"), col("verified_by"), col("created_by"), col("created_at"), col("updated_at"),
  ],
  institution_admins: [
    col("institution_id"), col("user_id"), col("admin_role"), col("granted_by"), col("created_at"),
  ],
  cohorts: [
    col("id"), col("institution_id"), col("name"), col("description"), col("vertical_key"),
    col("starts_on"), col("ends_on"), col("status"), col("created_by"),
    col("created_at"), col("updated_at"),
  ],
  cohort_members: [
    col("cohort_id"), col("user_id"), col("member_role"), col("status"),
    col("invited_by"), col("invited_at"), col("joined_at"), col("leaderboard_opt_in", "boolean"),
  ],
  cohort_sessions: [
    col("cohort_id"), col("session_id"), col("attached_by"), col("attached_at"),
  ],
  // 154. Institution staff assigned to run ONE cohort. Owners need no row.
  cohort_admins: [
    col("cohort_id"), col("user_id"), col("assigned_by"), col("created_at"),
  ],
  // 159. Store credit. Append-only; the balance is the sum, never a column.
  learner_credit_ledger: [
    col("id"), col("user_id"), col("delta_paise", "number"), col("kind"),
    col("source_refund_id"), col("source_order_id"), col("spent_on_order_id"),
    col("reason"), col("created_by"), col("expires_at"), col("created_at"),
    /**
     * 163. Which credit entry an expiry entry cancels.
     *
     * ⚠️  DECLARING IT HERE IS HALF THE FIX, NOT PAPERWORK. The CSV writer is
     *     header-driven: an undeclared column is silently dropped on persist.
     *     `expire_lapsed_credit` is idempotent BECAUSE it reads this back, so
     *     leaving it undeclared would restore the exact 159 bug — the sweep
     *     re-expiring the same credit on every run — while every in-memory
     *     test still passed. Fifth occurrence of this class.
     */
    col("expires_entry_id"),
  ],
  // 158. A college's own teachers, WITH their consent.
  institution_mentors: [
    col("institution_id"), col("user_id"), col("status"),
    col("invited_by"), col("invited_at"), col("responded_at"),
  ],
  // 158. Staff capability matrix: who may refund, who may set terms, on
  // which rail. Most specific wins.
  refund_grants: [
    col("id"), col("scope"), col("subject_id"),
    col("can_initiate", "boolean"), col("can_set_policy", "boolean"),
    col("allowed_tiers"), col("default_refund_rail"),
    col("allow_learner_rail_choice", "boolean"),
    col("set_by"), col("reason"), col("created_at"), col("updated_at"),
  ],
  refund_subject_groups: [
    col("id"), col("kind"), col("name"), col("created_by"), col("reason"), col("created_at"),
  ],
  refund_subject_group_members: [
    col("group_id"), col("subject_id"), col("added_by"), col("created_at"),
  ],
  refund_policy_delegation_requests: [
    col("id"), col("institution_id"), col("mentor_id"), col("status"),
    col("requested_by"), col("request_reason"),
    col("decided_by"), col("decision_reason"), col("decided_at"),
    col("created_at"), col("updated_at"),
  ],
  cohort_class_terms: [
    col("cohort_id"), col("session_id"), col("proposed_tier"), col("proposed_by"),
    col("mentor_agreed_at"), col("institution_agreed_at"),
    col("escalated_at"), col("escalated_by"),
    col("arbitrated_tier"), col("arbitrated_by"), col("arbitration_reason"),
    col("created_at"), col("updated_at"),
  ],
  // 157. An institution's own refund terms — narrows the platform's list,
  // never widens it, and never reaches an order already sold.
  institution_refund_policy: [
    col("institution_id"), col("allowed_tiers"), col("required_tier"),
    col("set_by"), col("reason"), col("created_at"), col("updated_at"),
  ],
  // 156. How a cohort admits people, and who came in through which door.
  cohort_join_policies: [
    col("id"), col("cohort_id"), col("method"), col("member_role"), col("code"),
    col("max_uses", "number"), col("uses", "number"), col("expires_at"),
    col("active", "boolean"), col("created_by"), col("created_at"), col("updated_at"),
  ],
  cohort_join_events: [
    col("id"), col("cohort_id"), col("user_id"), col("policy_id"), col("method"),
    col("member_role"), col("outcome"), col("reason"), col("created_at"),
  ],
  phone_signin_challenges: [
    col("id"), col("phone"), col("code_hash"), col("attempts", "number"),
    col("consumed_at"), col("expires_at"), col("created_at"),
  ],
  session_join_windows: [
    col("id"), col("session_id"), col("mode"), col("opens_at"), col("closes_at"),
    col("created_by"), col("created_at"), col("updated_at"),
  ],
  session_join_requests: [
    col("id"), col("session_id"), col("learner_id"), col("status"), col("requested_at"),
    col("decided_at"), col("decided_by"), col("decline_reason"), col("created_at"),
  ],
  workshop_settings: [col("session_id"),col("preparation_instructions"),col("materials_json","json"),col("equipment_json","json"),col("safety_instructions"),col("learner_showcase_enabled","boolean"),col("second_camera_recommended","boolean"),col("created_at"),col("updated_at")],
  webinar_settings: [col("session_id"),col("presenter_limit","number"),col("audience_chat_enabled","boolean"),col("qna_enabled","boolean"),col("polls_enabled","boolean"),col("attendee_audio_mode"),col("attendee_video_mode"),col("created_at"),col("updated_at")],
  webinar_presenters: [col("session_id"),col("user_id"),col("role"),col("status"),col("invited_by"),col("created_at"),col("responded_at")],
  session_immersive_media: [col("id"),col("session_id"),col("created_by"),col("media_type"),col("title"),col("storage_path"),col("external_url"),col("mime_type"),col("sort_order","number"),col("visibility"),col("created_at")],
  research_studies: [col("id"),col("researcher_id"),col("title"),col("institution_name"),col("purpose"),col("study_mode"),col("eligibility_text"),col("participant_information"),col("ethics_reference"),col("language"),col("target_participants","number"),col("duration_minutes","number"),col("compensation_paise","number"),col("recording_policy"),col("retention_days","number"),col("status"),col("created_at"),col("updated_at")],
  research_screening_questions: [col("id"),col("study_id"),col("prompt"),col("response_type"),col("options_json","json"),col("required","boolean"),col("sort_order","number")],
  research_participation: [col("study_id"),col("user_id"),col("participant_code"),col("consented_at"),col("recording_consented_at"),col("screening_answers","json"),col("status"),col("created_at"),col("updated_at")],
  webinar_questions: [col("id"),col("session_id"),col("asked_by"),col("body"),col("status"),col("answer"),col("answered_by"),col("answered_at"),col("hidden_reason"),col("created_at"),col("updated_at")],
  webinar_question_votes: [col("question_id"),col("user_id"),col("created_at")],
  webinar_polls: [col("id"),col("session_id"),col("created_by"),col("question"),col("options_json","json"),col("status"),col("anonymous_results","boolean"),col("created_at"),col("opened_at"),col("closed_at")],
  webinar_poll_responses: [col("poll_id"),col("user_id"),col("option_index","number"),col("created_at")],
  recommendation_preferences: [col("user_id"),col("enabled","boolean"),col("behavior_signals_enabled","boolean"),col("digest_cadence"),col("max_cards","number"),col("quiet_mode","boolean"),col("explore_outside_focus","boolean"),col("updated_at"),
    // 227. Tri-state; an empty cell reads back as null, which is "never chosen".
    col("personalized","boolean")],
  // ── 117: search results mix in a configurable share of outside-your-field content ──
  search_exploration_settings: [col("id","number"),col("exploration_pct","number"),col("updated_by"),col("updated_at")],
  // 147. Both durations are runtime settings so an operator can shorten the
  // window the afternoon a shared-device complaint arrives.
  session_timeout_settings: [col("id","number"),col("idle_minutes","number"),col("grace_minutes","number"),col("updated_by"),col("updated_at")],
  recommendation_feedback: [col("id"),col("user_id"),col("entity_kind"),col("entity_id"),col("action"),col("query_fingerprint"),col("created_at"),
    // 239. Declared, or `persist()` drops the reason, the position and the surface on the way to CSV.
    col("reason"),col("shown_position","number"),col("surface")],
  // 239 + 245. Reached only through src/lib/db/mock/hyperRound3Rpc.ts (and `.from("hyper_lexicon")` for the console).
  hyper_lexicon: [col("id"),col("kind"),col("term"),col("value"),col("note"),col("active","boolean"),col("updated_by"),col("updated_at"),col("created_at")],
  hyper_query_expansions: [col("user_id"),col("query_norm"),col("related","json"),col("provider"),col("created_at"),col("expires_at")],
  learner_schedule_preferences: [col("user_id"),col("day_kind"),col("daypart"),col("signals","number"),col("last_signal_at")],
  learning_affinity_edges: [col("source_term"),col("target_term"),col("weight","number"),col("reason"),col("active","boolean"),col("created_at")],
  recommendation_digest_state: [col("user_id"),col("last_generated_at"),col("next_due_at"),col("updated_at")],
  recommendation_digest_items: [col("id"),col("user_id"),col("generated_at"),col("expires_at"),col("entity_kind"),col("entity_id"),col("title"),col("href"),col("reasons","json"),col("score","number")],
  onboarding_settings: [col("id","number"),col("require_institution","boolean"),col("require_area_of_study","boolean"),col("require_goal","boolean"),col("max_dynamic_questions","number"),col("updated_by"),col("updated_at")],
  onboarding_questions: [col("id"),col("key"),col("label"),col("help_text"),col("answer_type"),col("required","boolean"),col("applies_vertical_key"),col("applies_category"),col("applies_goal_code"),col("options_json","json"),col("active","boolean"),col("sort_order","number"),col("created_by"),col("updated_by"),col("created_at"),col("updated_at")],
  learner_onboarding_answers: [col("user_id"),col("question_id"),col("answer_json","json"),col("updated_at")],
  learner_partner_discovery_preferences: [col("user_id"),col("discoverable_to_partners","boolean"),col("allow_session_invites","boolean"),col("show_activity_band","boolean"),col("updated_at")],
  partner_learning_invites: [col("id"),col("mentor_id"),col("learner_id"),col("session_id"),col("message"),col("match_score","number"),col("status"),col("created_at"),col("expires_at"),col("responded_at")],
  seasonal_events: [col("id"),col("title"),col("summary"),col("event_type"),col("vertical_key"),col("domain_key"),col("source_url"),col("source_label"),col("official_source","boolean"),col("important_at"),col("visible_from"),col("visible_until"),col("priority","number"),col("cta_label"),col("cta_href"),col("status"),col("created_by"),col("updated_by"),col("created_at"),col("updated_at")],
  runtime_terminology: [col("key"), col("value"), col("updated_by"), col("updated_at")],
  runtime_branding: [col("key"), col("value"), col("updated_by"), col("updated_at")],
  live_device_claims: [col("session_id"), col("user_id"), col("device_id"), col("claimed_at"), col("last_seen_at")],
  learning_domain_terms: [col("term"), col("domain_key"), col("level", "number"), col("active", "boolean"), col("created_at")],
  learning_domain_transitions: [col("source_domain"), col("target_domain"), col("min_source_level", "number"), col("max_target_level", "number"), col("reason"), col("active", "boolean")],
  learner_credential_profiles: [
    col("user_id"), col("headline"), col("summary"), col("public_enabled", "boolean"),
    col("created_at"), col("updated_at"),
  ],
  learner_credentials: [
    col("id"), col("learner_id"), col("kind"), col("title"), col("issuer_name"),
    col("field_of_study"), col("result_summary"), col("credential_id"), col("evidence_source"),
    col("evidence_url"), col("evidence_host"), col("started_on"), col("completed_on"),
    col("expires_on"), col("instructor_user_id"), col("instructor_name"),
    col("duration_months", "number"), col("public_enabled", "boolean"),
    col("verification_status"), col("verification_method"), col("verified_by"),
    col("verified_at"), col("reviewer_note"), col("created_at"), col("updated_at"),
  ],
  learner_credential_endorsements: [
    col("id"), col("credential_id"), col("partner_id"), col("status"),
    col("request_note"), col("response_note"), col("requested_at"), col("responded_at"),
  ],
  learner_digilocker_requests: [
    col("id"), col("learner_id"), col("credential_id"), col("document_uri"),
    col("issuer_id"), col("document_type"), col("consented_at"), col("status"),
    col("provider_reference"), col("provider_metadata", "json"), col("reviewed_by"),
    col("reviewed_at"), col("created_at"),
  ],
  learner_profile_links: [
    col("id"), col("learner_id"), col("kind"), col("label"), col("url"), col("host"),
    col("public_enabled", "boolean"), col("verification_status"), col("verified_by"),
    col("verified_at"), col("reviewer_note"), col("created_at"), col("updated_at"),
  ],
  // ── 215: LeadOps ────────────────────────────────────────────────────
  lead_sources: [
    col("id"), col("platform"), col("connector"), col("auth_mode"), col("label"),
    col("persona_hint"), col("enabled", "boolean"), col("config", "json"),
    col("secret_ref"), col("authorisation_note"), col("retention_days", "number"),
    col("cursor_token"), col("last_run_at"), col("last_success_at"), col("last_error"),
    col("created_by"), col("created_at"), col("updated_at"),
  ],
  crm_leads: [
    col("id"), col("display_name"), col("platforms", "json"), col("dedupe_key"),
    col("persona"), col("stage"),
    col("owner_user_id"), col("retention_basis"), col("retention_until"),
    col("last_contacted_at"), col("suppressed", "boolean"), col("suppressed_at"),
    col("suppression_reason"), col("suppression_source"),
    col("positive_engagement", "number"), col("first_seen_at"), col("last_seen_at"),
    col("created_at"), col("updated_at"),
  ],
  lead_identities: [
    col("id"), col("lead_id"), col("platform"), col("identity_key"), col("handle"),
    col("profile_url"), col("first_seen_at"), col("last_seen_at"),
  ],
  lead_contacts: [
    col("id"), col("lead_id"), col("kind"), col("value"), col("consent_basis"),
    col("public_or_consented", "boolean"), col("dedupe_key"), col("source_url"),
    col("verified_at"), col("last_used_at"), col("created_at"),
  ],
  lead_activities: [
    col("id"), col("signal_key"), col("lead_id"), col("source_id"), col("run_id"),
    col("platform"), col("observed_at"), col("text_excerpt"), col("source_url"),
    col("metadata", "json"), col("created_at"),
  ],
  lead_interests: [
    col("lead_id"), col("domain"), col("confidence", "number"), col("evidence", "json"),
    col("first_observed_at"), col("last_observed_at"),
  ],
  lead_scores: [
    col("lead_id"), col("score", "number"), col("band"), col("model_version"),
    col("reasons", "json"), col("scored_at"),
  ],
  lead_outreach: [
    col("id"), col("lead_id"), col("actor_user_id"), col("channel"), col("direction"),
    col("outcome"), col("started_at"), col("ended_at"), col("notes"),
    col("next_action_at"), col("recording_url"), col("recording_consent_at"),
    col("created_at"),
  ],
  lead_ingestion_runs: [
    col("id"), col("source_ids", "json"), col("platforms", "json"),
    col("target_persona"), col("started_at"), col("finished_at"), col("status"),
    col("inserted_count", "number"), col("skipped_count", "number"),
    col("merged_count", "number"), col("error"), col("started_by"),
    // 218. The queue. `status` now also takes 'queued', and these four
    // are what a worker needs to claim a run exactly once and what the
    // console needs to say "queued" honestly rather than implying a run
    // that found nothing.
    col("claimed_at"), col("lock_token"), col("attempts", "number"),
    col("requested_by_label"),
  ],
  // ── 228: Promote. Every column the mock RPCs write is declared, or
  //     `persist()` drops it on the way to CSV.
  promotion_channels: [
    col("id"), col("name"), col("kind"), col("url"), col("vertical_tags", "json"), col("languages", "json"),
    col("join_mode"), col("join_instructions"), col("posting_notes"), col("post_templates", "json"),
    col("suggestion_note"), col("origin"), col("is_active", "boolean"), col("sort_weight", "number"),
    col("created_by"), col("approved_at"), col("approved_by"), col("rejected_at"), col("rejected_reason"),
    col("created_at"), col("updated_at"),
  ],
  promotion_my_channels: [
    col("id"), col("owner_id"), col("label"), col("url"), col("kind"),
    col("vertical_tags", "json"), col("languages", "json"), col("created_at"), col("updated_at"),
  ],
  promotion_campaign_settings: [col("campaign_id"), col("language"), col("updated_by"), col("updated_at")],
  promotion_progress: [
    col("id"), col("campaign_id"), col("channel_id"), col("my_channel_id"), col("channel_ref"), col("status"),
    col("discovered_at"), col("requested_at"), col("joined_at"), col("posted_at"), col("declined_at"),
    col("updated_by"), col("created_at"), col("updated_at"),
  ],
  promotion_visits: [col("id", "number"), col("campaign_id"), col("channel_ref"), col("visitor_id"), col("visited_at")],
  // ── 246: Promote insights. An empty `links_allowed` cell reads back as
  //     null ("not checked"), not false, so the three states survive CSV.
  promotion_place_facts: [
    col("channel_id"), col("links_allowed", "boolean"), col("member_count", "number"),
    col("last_activity_at"), col("last_verified_at"), col("activity_note"), col("updated_by"), col("updated_at"),
  ],
  promotion_place_topics: [col("channel_id"), col("concept_key")],
  promotion_insight_settings: [
    col("id", "boolean"), col("stale_after_days", "number"), col("stale_penalty", "number"),
    col("unknown_activity_penalty", "number"), col("min_sample_visits", "number"), col("prior_visits", "number"),
    col("history_boost_cap", "number"), col("full_boost_rate_bp", "number"), col("size_points_max", "number"),
    col("repeat_value_min_people", "number"), col("updated_by"), col("updated_at"),
  ],
  // ── 237: Promote connections. `secret_ref` is an opaque `aesgcm:<uuid>`
  //     here (the mock has no Vault); the credential itself is never stored.
  promotion_connection_platforms: [
    col("platform"), col("label"), col("description"), col("credential_label"), col("target_label"),
    col("help_text"), col("share_templates", "json"), col("updated_by"), col("updated_at"),
  ],
  promotion_channel_connections: [
    col("id"), col("owner_id"), col("platform"), col("label"), col("target"), col("target_title"),
    col("account_name"), col("my_channel_id"), col("secret_ref"), col("status"), col("last_error_code"),
    col("connected_at"), col("disconnected_at"), col("last_shared_at"), col("created_at"), col("updated_at"),
  ],
  promotion_connection_shares: [
    col("id"), col("connection_id"), col("campaign_id"), col("owner_id"), col("idempotency_key"), col("status"),
    col("dry_run", "boolean"), col("message_ref"), col("error_code"), col("created_at"), col("finished_at"),
  ],
  // ── 241: the daily AI call budget (one row).
  ai_settings: [col("id", "number"), col("daily_call_budget", "number"), col("updated_by"), col("updated_at")],
  // 262. `id` is the boolean singleton key, as in dispute_settings.
  landing_settings: [col("id", "boolean"), col("featured_category"), col("updated_by"), col("updated_at")],
  // 284. The boolean singleton again; NULL means "not shown on /contact".
  contact_settings: [
    col("id", "boolean"), col("support_email"), col("support_phone"), col("postal_address"),
    col("updated_by"), col("updated_at"),
  ],
  // ── 283. Two boolean singletons, the partner's UPI ID (a VPA only, rule 9)
  //     and the append-only payments recorded by hand.
  payout_method_settings: [
    col("id", "boolean"), col("method"), col("automatic_schedule"), col("automatic_weekday", "number"),
    col("automatic_days_after_class", "number"), col("updated_by"), col("updated_at"),
  ],
  partner_payout_upi: [col("user_id"), col("vpa"), col("created_at"), col("updated_at")],
  manual_payout_payments: [
    col("id"), col("payout_id"), col("reference"), col("amount_paise", "number"), col("paid_on"),
    col("paid_to_vpa"), col("note"), col("recorded_by"), col("recorded_at"),
  ],
  gst_limit_settings: [col("id", "boolean"), col("threshold_paise", "number"), col("updated_by"), col("updated_at")],
  // ── 235: campaign demand signals. No column holds the poster's identity.
  demand_topic_concepts: [
    col("key"), col("label"), col("kind"), col("families", "json"), col("implies", "json"), col("verticals", "json"),
    col("active", "boolean"), col("created_by"), col("updated_by"), col("created_at"), col("updated_at"),
  ],
  demand_topic_terms: [
    col("id"), col("concept_key"), col("term"), col("language_code"), col("active", "boolean"),
    col("created_by"), col("updated_by"), col("created_at"), col("updated_at"),
  ],
  demand_lexicon_terms: [
    col("id"), col("kind"), col("term"), col("value"), col("weight", "number"), col("language_code"),
    col("active", "boolean"), col("created_by"), col("updated_by"), col("created_at"), col("updated_at"),
  ],
  campaign_demand_imports: [
    col("id"), col("campaign_id"), col("method"), col("connector"), col("status"), col("received", "number"),
    col("added", "number"), col("duplicates", "number"), col("not_relevant", "number"), col("refused", "number"),
    col("source_results", "json"), col("run_by"), col("created_at"),
  ],
  campaign_demand_signals: [
    col("id"), col("campaign_id"), col("platform"), col("source_url"), col("source_host"), col("source_external_id"),
    col("text_key"), col("excerpt"), col("language"), col("language_confidence"), col("script"),
    col("requested_language"), col("intent"), col("matched_terms", "json"), col("score", "number"),
    col("score_parts", "json"), col("opt_out", "boolean"), col("posted_at"), col("entry_method"), col("connector"),
    col("import_id"), col("status"), col("status_changed_at"), col("status_changed_by"), col("source_status"),
    col("source_status_at"), col("added_by"), col("seen_count", "number"), col("last_seen_at"), col("created_at"),
    col("expires_at"),
  ],
};

export class MockStore {
  private tables = new Map<TableName, Row[]>(TABLES.map((t): [TableName, Row[]] => [t, []]));
  private idCounter = 1;

  /**
   * Whether to re-read a table another module instance has written.
   *
   * ⚠️  OFF BY DEFAULT, AND THAT DEFAULT MATTERS. Only the app's
   *     process-shared singleton needs to converge with the disk. A test
   *     constructs its own MockStore, and every test shares one
   *     MOCK_DATA_DIR — so with this on, one test file's persisted
   *     `sessions.csv` reloads into another test's store and the two
   *     contaminate each other.
   *
   *     Found the honest way: enabling it unconditionally made two
   *     previously-passing tests fail with a session in the wrong state,
   *     which is exactly the cross-talk it would have caused in CI.
   */
  /**
   * @param reloadOnStale re-read a table another module instance wrote.
   * @param ephemeral     swallow `persist()` entirely — nothing reaches
   *   mock-data/ on disk.
   *
   * ⚠️  `ephemeral` EXISTS BECAUSE A WRITING TEST RACES A WATCHING ONE.
   *
   *     vitest.config.ts already points MOCK_DATA_DIR at
   *     `.vitest-mock-data`, so mock-data/ is safe — that is not what this
   *     is for. The problem is the SHARED test directory:
   *     personaMatrix.test.ts drives ~900 cells, most of them mutations,
   *     and each one persisted several tables. staleness.test.ts is the
   *     one file that runs with `reloadOnStale = true` and decides what to
   *     reload by comparing file mtimes — so all that churn made it fail.
   *     See the note at the top of persist.ts, which describes the same
   *     race from the other side.
   *
   *     A test that only needs seeded rows in memory should not touch the
   *     filesystem at all.
   */
  constructor(
    private readonly reloadOnStale = false,
    private readonly ephemeral = false,
  ) {}

  rows(table: string): Row[] {
    const existing = this.tables.get(table as TableName);

    // ⚠️  In Next.js dev, route handlers and server components each get
    //     their own module instance and therefore their own MockStore, so a
    //     write through an API route is invisible to an RSC render until the
    //     process restarts — the page reports "nothing here" about a row
    //     sitting in the CSV. See persist.ts.
    //
    //     Mutated IN PLACE rather than replaced: callers hold the array
    //     reference (`store.rows("x").push(...)`), so swapping it would
    //     leave writes landing on an orphan.
    if (this.reloadOnStale && existing) {
      const schema = TABLE_SCHEMAS[table as TableName];
      if (schema && isStale(table)) {
        const fresh = loadTable(table, schema);
        if (fresh) existing.splice(0, existing.length, ...fresh);
      }
    }

    if (existing) return existing;
    const created: Row[] = [];
    this.tables.set(table as TableName, created);
    return created;
  }

  autoId(): number {
    return this.idCounter++;
  }

  /** Flush one table to mock-data/<table>.csv. Called after every mutation. */
  persist(table: string): void {
    if (this.ephemeral) return;
    const schema = TABLE_SCHEMAS[table as TableName];
    if (!schema) return;
    saveTable(table, schema, this.rows(table));
  }
}

// Identifiers live in ./ids so the demo dataset can import them without a
// cycle. Re-exported here because everything else already imports from
// this module.
export {
  LEARNER_ID, DUAL_ROLE_ID, ADMIN_ID, LEARNER2_ID, MENTOR2_ID, MENTOR3_ID,
  LEARNER3_ID, NEW_USER_ID, ADMIN_STAFF_DOMAIN,
  S_LIVE, S_RECORDED, S_CHAPTERED,
  // Durgapur Institute of Technology.
  COLLEGE_OWNER_ID, COORDINATOR_ID, MENTOR4_ID, LEARNER4_ID,
  INSTITUTION_DURGAPUR, COHORT_DURGAPUR_FDE, COHORT_DURGAPUR_CUET,
  // The five ordinary-user personas. See the note in ./ids.
  RAHUL_ID, GITA_ID, RAJ_ID, ISHANI_ID, ALEX_ID, INSTITUTION_KOLKATA,
  // The eleven diverse personas (270). See the note in ./ids.
  KIRAN_ID, SNEHA_ID, VIKAS_ID, ROHAN_ID, POOJA_ID, AMAN_ID,
  KAVYA_ID, NISHA_ID, IMRAN_ID, DEVIKA_ID, FARHAN_ID,
} from "./ids";

const SEED_TIME = "2026-01-01T00:00:00.000Z";

// Mock seed flags for provider-specific enable switches.
export const MOCK_SEED_FLAGS = [
    { key: "enableCloudflareRealtimeKit", enabled: false, rollout: "none", description: "Use Cloudflare RealtimeKit for embedded small-group audio/video while MentorPool owns attendance, chat and permissions.", parent_key: null },
    { key: "enableDailyLiveVideo", enabled: false, rollout: "none", description: "Permit Daily.co in the paid-class live video fallback chain.", parent_key: "enableLiveSessions" },
    { key: "enable100msLiveVideo", enabled: false, rollout: "none", description: "Permit 100ms in the paid-class live video fallback chain.", parent_key: "enableLiveSessions" },
    { key: "enableLiveKitVideo", enabled: true, rollout: "none", description: "Permit LiveKit as the first paid-class live video option.", parent_key: "enableLiveSessions" },
    { key: "enableZegoLiveVideo", enabled: true, rollout: "none", description: "Permit ZEGOCLOUD as a paid-class live video fallback option.", parent_key: "enableLiveSessions" },
];

const SEED_DATA: Record<TableName, Row[]> = {
  /*
   * ── 197: the wider-network index ──
   *
   * Built around RARE queries on purpose — a PCR diagnostics researcher, a
   * hotel-feasibility surveyor, a Sanskrit-prosody practitioner. A
   * catalogue cannot answer those, and a network of real humans can; a
   * fixture full of BPSC coaches would prove the resolver runs and not
   * that it is worth having.
   *
   * ⚠️  EVERY URL IS ON example.org / example.edu, WHICH IANA RESERVES FOR
   *     DOCUMENTATION. No real person is represented here and no real site
   *     is implied to have said anything — which matters more than usual
   *     for a fixture whose whole subject is claims about named people.
   */
  external_entities: [
    { id: "aaaaaaaa-0000-4000-8000-000000000001", display_name: "Dr Meera Rao", kind: "person", headline: "PCR diagnostics researcher, Lab X", claimed_by: null, claimed_at: null, withdrawn_at: null, withdraw_reason: null, created_at: SEED_TIME, created_by: null },
    { id: "aaaaaaaa-0000-4000-8000-000000000002", display_name: "Anand Bose", kind: "person", headline: "Hotel feasibility and market surveys, Odisha", claimed_by: null, claimed_at: null, withdrawn_at: null, withdraw_reason: null, created_at: SEED_TIME, created_by: null },
    { id: "aaaaaaaa-0000-4000-8000-000000000003", display_name: "Kavya Iyer", kind: "person", headline: "Sanskrit prosody and contemporary rap", claimed_by: null, claimed_at: null, withdrawn_at: null, withdraw_reason: null, created_at: SEED_TIME, created_by: null },
    { id: "aaaaaaaa-0000-4000-8000-000000000004", display_name: "Institute of Molecular Diagnostics", kind: "organisation", headline: "Public research institute", claimed_by: null, claimed_at: null, withdrawn_at: null, withdraw_reason: null, created_at: SEED_TIME, created_by: null },
    { id: "aaaaaaaa-0000-4000-8000-000000000005", display_name: "Dream Phenomenology Reading Group", kind: "community", headline: "Open monthly reading group", claimed_by: null, claimed_at: null, withdrawn_at: null, withdraw_reason: null, created_at: SEED_TIME, created_by: null },
    // Removal requested: must never appear in a result, on any query.
    { id: "aaaaaaaa-0000-4000-8000-000000000006", display_name: "Withdrawn Example", kind: "person", headline: "Removed at their request", claimed_by: null, claimed_at: null, withdrawn_at: "2026-07-01T00:00:00.000Z", withdraw_reason: "Removal requested by the person", created_at: SEED_TIME, created_by: null },
  ],
  external_evidence: [
    { id: "bbbbbbbb-0000-4000-8000-000000000001", entity_id: "aaaaaaaa-0000-4000-8000-000000000001", claim: "Published on PCR assay validation for field diagnostics", source_url: "https://example.edu/papers/pcr-assay-validation", source_type: "paper", observed_at: "2026-03-14", confidence: 92, created_at: SEED_TIME },
    { id: "bbbbbbbb-0000-4000-8000-000000000002", entity_id: "aaaaaaaa-0000-4000-8000-000000000001", claim: "Industry role in molecular diagnostics quality assurance", source_url: "https://example.org/institute/people/mrao", source_type: "institutional_page", observed_at: "2026-05-02", confidence: 81, created_at: SEED_TIME },
    { id: "bbbbbbbb-0000-4000-8000-000000000003", entity_id: "aaaaaaaa-0000-4000-8000-000000000001", claim: "Conference talk on antimicrobial resistance surveillance", source_url: "https://example.org/conf-2026/talks/amr", source_type: "talk", observed_at: "2026-06-20", confidence: 74, created_at: SEED_TIME },
    { id: "bbbbbbbb-0000-4000-8000-000000000004", entity_id: "aaaaaaaa-0000-4000-8000-000000000002", claim: "Feasibility survey methodology for small hotel projects", source_url: "https://example.org/articles/hotel-feasibility", source_type: "article", observed_at: "2026-02-11", confidence: 88, created_at: SEED_TIME },
    { id: "bbbbbbbb-0000-4000-8000-000000000005", entity_id: "aaaaaaaa-0000-4000-8000-000000000002", claim: "Public dataset of district-level tourism footfall", source_url: "https://example.org/data/odisha-footfall", source_type: "dataset", observed_at: "2026-04-01", confidence: 63, created_at: SEED_TIME },
    { id: "bbbbbbbb-0000-4000-8000-000000000006", entity_id: "aaaaaaaa-0000-4000-8000-000000000003", claim: "Essay on Sanskrit metre in contemporary rap", source_url: "https://example.org/articles/sanskrit-metre-rap", source_type: "article", observed_at: "2026-01-28", confidence: 90, created_at: SEED_TIME },
    { id: "bbbbbbbb-0000-4000-8000-000000000007", entity_id: "aaaaaaaa-0000-4000-8000-000000000004", claim: "Institutional page listing PCR diagnostics programmes", source_url: "https://example.edu/imd/programmes", source_type: "institutional_page", observed_at: "2026-05-19", confidence: 70, created_at: SEED_TIME },
    { id: "bbbbbbbb-0000-4000-8000-000000000008", entity_id: "aaaaaaaa-0000-4000-8000-000000000005", claim: "Public reading list on dream phenomenology", source_url: "https://example.org/groups/dream-phenomenology", source_type: "community_post", observed_at: "2026-06-03", confidence: 66, created_at: SEED_TIME },
    { id: "bbbbbbbb-0000-4000-8000-000000000009", entity_id: "aaaaaaaa-0000-4000-8000-000000000006", claim: "A claim that should never be shown", source_url: "https://example.org/removed", source_type: "public_profile", observed_at: "2026-01-01", confidence: 50, created_at: SEED_TIME },
  ],
  // 290. These are the existing `verticals.category` values, made explicit
  // before staff can add a category without a deploy. They remain active so
  // existing tracks continue to have a valid home; no new category starts
  // active (enforced by the RPC below).
  learning_categories: [
    { key: "exam", label: "Government exams", sort_order: 10, active: true, created_at: SEED_TIME, updated_at: SEED_TIME },
    { key: "tech", label: "Software and tech", sort_order: 20, active: true, created_at: SEED_TIME, updated_at: SEED_TIME },
    { key: "vocational", label: "Skilled trades", sort_order: 30, active: true, created_at: SEED_TIME, updated_at: SEED_TIME },
    { key: "career", label: "Career and soft skills", sort_order: 40, active: true, created_at: SEED_TIME, updated_at: SEED_TIME },
    { key: "research", label: "Research", sort_order: 50, active: true, created_at: SEED_TIME, updated_at: SEED_TIME },
    { key: "wellness", label: "Health and wellbeing", sort_order: 60, active: true, created_at: SEED_TIME, updated_at: SEED_TIME },
  ],
  verticals: [
    { key: "bpsc", label: "BPSC", category: "exam", enabled: true, sort_order: 10, config: { searchExample: "BPSC answer writing" }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: true },
    { key: "bhu_entrance", label: "BHU Entrance", category: "exam", enabled: true, sort_order: 20, config: { searchExample: "BHU entrance practice" }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: true },
    { key: "cuet", label: "CUET", category: "exam", enabled: true, sort_order: 30, config: { searchExample: "CUET general test" }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: true },
    { key: "tech", label: "Technology", category: "tech", enabled: false, sort_order: 40, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "gate", label: "GATE", category: "exam", enabled: false, sort_order: 50, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "research", label: "Research", category: "research", enabled: false, sort_order: 60, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "gym", label: "Fitness Training", category: "wellness", enabled: false, sort_order: 70, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "dietician", label: "Nutrition", category: "wellness", enabled: false, sort_order: 80, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    // ⚠️  ENABLED, AND THE POINT IS THE VARIETY. Every seeded class was a
    //     BPSC or CUET exam class, so every "choose a field" screen had
    //     only exam options in front of it and the tech/placement side of
    //     the product was never rendered against real rows. SSC and Bank PO
    //     are exams; SDET and FDE are placement tracks, which is a
    //     different shape of learner with a different vocabulary.
    { key: "ssc", label: "SSC", category: "exam", enabled: true, sort_order: 32, config: { searchExample: "SSC CGL quant" }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: true },
    { key: "bank_po", label: "Bank PO", category: "exam", enabled: true, sort_order: 34, config: { searchExample: "Bank PO reasoning" }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: true },
    { key: "sdet", label: "SDET / test automation", category: "tech", enabled: true, sort_order: 36, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: true },
    { key: "fde", label: "Full-stack development", category: "tech", enabled: true, sort_order: 38, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: true },
    // Migration 026. ENABLED: the open track, so a topic with no exam
    // track still has a home. Nothing dormant was opened to achieve it.
    { key: "solar_technician", label: "Solar technician readiness", category: "vocational", enabled: false, sort_order: 110, config: { requiresFeatureFlag: "enableVocationalLearning", formalCredentialClaim: false }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "industrial_fitter", label: "Industrial fitter readiness", category: "vocational", enabled: false, sort_order: 120, config: { requiresFeatureFlag: "enableVocationalLearning", formalCredentialClaim: false }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "field_service", label: "Field service technician readiness", category: "vocational", enabled: false, sort_order: 130, config: { requiresFeatureFlag: "enableVocationalLearning", formalCredentialClaim: false }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "gig_worker_readiness", label: "Gig-worker readiness", category: "vocational", enabled: false, sort_order: 140, config: { requiresFeatureFlag: "enableVocationalLearning", formalCredentialClaim: false }, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    // Migration 270. DORMANT, in their own `career` category — the 270 header
    // says why no existing category fits. The diverse personas teach and seek
    // these; their classes stay absent until an admin switches a track on.
    { key: "career_coaching", label: "Career coaching", category: "career", enabled: false, sort_order: 150, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "personality_development", label: "Personality development", category: "career", enabled: false, sort_order: 160, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
    { key: "general", label: "Anything else", category: "research", enabled: true, sort_order: 900, config: {}, created_at: SEED_TIME, updated_at: SEED_TIME, creator_reach_eligible: false },
  ],
  feature_flags: [
    // ── 003 — the original speculative batch. Migration 044 backfills
    //     label/category/risk_level for every flag below with no `label`
    //     field of its own (declared before 034 added the column) — an
    //     external review found the console falling back to the raw key
    //     as its heading for exactly these. `is_connected: false` marks
    //     the ones grep confirms no code path ever reads.
    { key: "enableMentorRoleSelfRequest", enabled: true, rollout: "all", description: "Learners may request the mentor role", updated_by: null, updated_at: SEED_TIME, label: "Learner-requested mentor role", category: "trust", risk_level: "low", lifecycle: "active" },
    { key: "enableFreeSessions", enabled: true, rollout: "all", description: "Zero-price sessions during onboarding", updated_by: null, updated_at: SEED_TIME, label: "Free sessions", category: "money", risk_level: "low", lifecycle: "active" },
    { key: "enableConsumerPooling", enabled: true, rollout: "all", description: "Peer invites and demand pooling", updated_by: null, updated_at: SEED_TIME, label: "Peer invites and pooling", category: "growth", risk_level: "low", lifecycle: "active" },
    { key: "enableStudentCampaigns", enabled: true, rollout: "all", description: "Learner-created demand campaigns", updated_by: null, updated_at: SEED_TIME, label: "Learner demand campaigns", category: "growth", risk_level: "low", lifecycle: "active" },
    { key: "enableMentorDiscounts", enabled: false, rollout: "none", description: "Mentors may apply discounts", updated_by: null, updated_at: SEED_TIME, label: "Mentor-applied discounts", category: "money", risk_level: "medium", lifecycle: "planned", is_connected: false },
    // ⚠️  `enableVolumeTiers` USED TO BE DECLARED HERE TOO, with a vague
    //     placeholder description ("Group-size price tiers") predating
    //     migration 031's actual implementation. Two rows sharing one key
    //     in the SAME array is a hard React error the moment they render as
    //     sibling list items — "two children with the same key" — not a
    //     subtle bug. The real row, matching what 031 actually built, is
    //     further down this same array; removed here rather than there so
    //     the surviving description is the accurate one.
    //
    //     The SAME bug exists in real Postgres in a quieter form: 031's
    //     insert of this key has `on conflict do nothing`, so against a
    //     database where 003 already ran, 031's corrected description was
    //     always silently dropped. Fixed for both drivers by 044/this row.
    { key: "enableConsumerAuctions", enabled: false, rollout: "none", description: "Learner-initiated auctions", updated_by: null, updated_at: SEED_TIME, label: "Learner-initiated auctions", category: "money", risk_level: "medium", lifecycle: "planned", is_connected: false },
    { key: "enableProviderCoOps", enabled: false, rollout: "none", description: "Collaborative mentor co-ops", updated_by: null, updated_at: SEED_TIME, label: "Collaborative mentor co-ops", category: "growth", risk_level: "medium", lifecycle: "planned", is_connected: false },
    { key: "enable360Sessions", enabled: false, rollout: "none", description: "Protected 360 panoramas, walkthroughs, floor plans and HTTPS tour links.", updated_by: null, updated_at: SEED_TIME, label: "Immersive 360 media", category: "delivery", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true }, // audiences null = the migration (verify:flag-parity, 9 Oct)
    { key: "enableReferralRewards", enabled: false, rollout: "none", description: "Referral discount codes. Superseded by enableReferrals (028) — a different, actually-wired flag this name is easy to mistake it for.", updated_by: null, updated_at: SEED_TIME, label: "Referral discount codes", category: "growth", risk_level: "medium", lifecycle: "planned", is_connected: false },
    // Money. OFF by default in every environment — an admin turns these on
    // at runtime once the aggregator is live. Mirrors migration 019; the
    // two lists must agree or a flag that exists in prod 404s in dev.
    { key: "enablePayments", enabled: false, rollout: "none", description: "Master switch for taking money. Off until the aggregator is live.", updated_by: null, updated_at: SEED_TIME, label: "Payments master switch", category: "money", risk_level: "high", lifecycle: "active" },
    { key: "enableEscrow", enabled: false, rollout: "none", description: "Legacy presentation switch. Aggregator-held order states and mandatory non-delivery protection are money invariants, not an optional toggle.", updated_by: null, updated_at: SEED_TIME, label: "Hold funds in escrow", category: "money", risk_level: "high", lifecycle: "superseded", is_guardrail: true, is_connected: false },
    { key: "enablePayoutOnboarding", enabled: false, rollout: "none", description: "Verified Learning Partners may request Razorpay Route onboarding. MentorPool stores only an opaque linked-account reference and KYC verdict.", updated_by: null, updated_at: SEED_TIME, label: "Razorpay payout onboarding", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enablePayouts", enabled: false, rollout: "none", description: "Release mentor tranches.", updated_by: null, updated_at: SEED_TIME, label: "Release mentor payouts", category: "money", risk_level: "high", lifecycle: "active" },
    { key: "enableInvoices", enabled: false, rollout: "none", description: "Issue invoices and credit notes.", updated_by: null, updated_at: SEED_TIME, label: "Invoices and credit notes", category: "money", risk_level: "medium", lifecycle: "active" },
    { key: "enableNonDeliveryRefunds", enabled: true, description: "Automatic full refund when a class is not delivered. A mandatory learner-protection invariant: it cannot be switched off, only superseded by the meta switch pausing payouts, and even then the obligation is still recorded.", updated_by: null, updated_at: SEED_TIME, label: "Refund for a class not delivered", category: "money", risk_level: "low", lifecycle: "core", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: true, is_connected: false, rollout: "all", parent_key: "enableRefunds" },
    { key: "enableLearnerWithdrawalRefunds", enabled: true, description: "A learner withdrawing under the published terms. What the tier owes is computed from the policy frozen onto their order.", updated_by: null, updated_at: SEED_TIME, label: "Learner withdrawal refunds", category: "money", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true, rollout: "all", parent_key: "enableRefunds" },
    { key: "enablePartnerInitiatedRefunds", enabled: false, description: "A partner refunding a learner on their own class, above what the terms require.", updated_by: null, updated_at: SEED_TIME, label: "Partner-initiated refunds", category: "money", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true, rollout: "none", parent_key: "enableRefunds" },
    { key: "enableInstitutionInitiatedRefunds", enabled: false, description: "An institution refunding a learner on one of its cohorts.", updated_by: null, updated_at: SEED_TIME, label: "Institution-initiated refunds", category: "money", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true, rollout: "none", parent_key: "enableRefunds" },
    { key: "enablePartnerRefundRuleSetting", enabled: false, description: "Whether a partner may choose the refund terms their own classes are sold under.", updated_by: null, updated_at: SEED_TIME, label: "Partners set their own refund terms", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true, rollout: "none", parent_key: "enableRefunds" },
    { key: "enableInstitutionRefundRuleSetting", enabled: false, description: "Whether an institution may set the refund terms it accepts for classes shown to its students.", updated_by: null, updated_at: SEED_TIME, label: "Institutions set their own refund terms", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true, rollout: "none", parent_key: "enableRefunds" },
    { key: "enableStoreCreditRail", enabled: false, description: "Allow a refund to be settled as store credit rather than money back. Never the default for a class that was not delivered, and a learner may always ask for money instead.", updated_by: null, updated_at: SEED_TIME, label: "Store credit as a refund rail", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true, rollout: "none", parent_key: "enableRefunds" },
    { key: "enableRefunds", enabled: false, rollout: "none", description: "Allow learner-initiated refunds.", updated_by: null, updated_at: SEED_TIME, label: "Learner-initiated refunds", category: "money", risk_level: "high", lifecycle: "active" },
    // Mirrors migrations 020 and 021.
    { key: "enableDisputes", enabled: false, rollout: "none", description: "Learners may dispute a milestone and hold its tranche.", updated_by: null, updated_at: SEED_TIME, label: "Milestone disputes", category: "trust", risk_level: "high", lifecycle: "active" },
    { key: "enableChargebacks", enabled: false, rollout: "none", description: "Process chargeback notifications from the aggregator.", updated_by: null, updated_at: SEED_TIME, label: "Chargeback processing", category: "money", risk_level: "high", lifecycle: "active" },
    { key: "enableTaxOnInvoices", enabled: false, rollout: "none", description: "Show the configured GST breakdown on invoices and credit notes. This does not deduct TDS from Learning Partner payouts.", updated_by: null, updated_at: SEED_TIME, label: "GST on invoices", category: "money", risk_level: "high", lifecycle: "beta", is_connected: true, parent_key: "enableInvoices" },
    { key: "enableTdsDeductions", enabled: false, rollout: "none", description: "Deduct configured TDS from Learning Partner payouts and show it in earnings statements. Ships off; enable only after finance and compliance configuration is approved.", updated_by: null, updated_at: SEED_TIME, label: "TDS deductions on payouts", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: "enablePayouts" },
    { key: "enableReconciliation", enabled: false, rollout: "none", description: "Daily ledger comparison with the aggregator.", updated_by: null, updated_at: SEED_TIME, label: "Daily ledger reconciliation", category: "operations", risk_level: "medium", lifecycle: "beta" },
    // Mirrors migration 022. OFF means every session is Flexible — failing
    // safe here means failing toward the learner.
    { key: "enableRefundPolicies", enabled: false, rollout: "none", description: "Mentor-selected refund tiers. Off means every session is Flexible.", updated_by: null, updated_at: SEED_TIME, label: "Mentor-selected refund tiers", category: "money", risk_level: "medium", lifecycle: "active" },
    // Mirrors migrations 024 and 025.
    { key: "enableThirdPartyPayment", enabled: false, rollout: "none", description: "Let someone else pay for a learner's seat, and buy several seats at once.", updated_by: null, updated_at: SEED_TIME, label: "Pay for someone else's seat", category: "money", risk_level: "medium", lifecycle: "active" },
    { key: "enableAccountRecovery", enabled: false, rollout: "none", description: "Phone-based and admin-assisted recovery for a lost email.", updated_by: null, updated_at: SEED_TIME, label: "Phone-based account recovery", category: "trust", risk_level: "medium", lifecycle: "active" },
    { key: "enableMentorFollows", enabled: false, rollout: "none", description: "Learners can follow a mentor and hear when they publish.", updated_by: null, updated_at: SEED_TIME, label: "Follow a mentor", category: "growth", risk_level: "low", lifecycle: "active" },
    // Mirrors migration 026. ON by default: it only widens what a person
    // can say, and gates nothing.
    { key: "enableTopics", enabled: true, rollout: "all", description: "Open topics are a core expression model, not an optional release switch. Dormant verticals remain separately flag-gated.", updated_by: null, updated_at: SEED_TIME, label: "Free-text topics", category: "growth", risk_level: "low", lifecycle: "core", is_guardrail: true, is_connected: false },
    // Mirrors migration 027. ON by default: it only pays back money that
    // is already owed.
    { key: "enableAutoRefunds", enabled: true, rollout: "all", description: "Automatic full refund after non-delivery is a mandatory learner-protection invariant and cannot be disabled.", updated_by: null, updated_at: SEED_TIME, label: "Automatic non-delivery refunds", category: "money", risk_level: "low", lifecycle: "core", is_guardrail: true, is_connected: false },
    // Mirrors migration 028 (Phase D). Questions and search are ON — they
    // cost nothing and withholding them helps nobody. Certificates and
    // referrals are OFF: one makes a factual claim about a named person,
    // the other commits money. Neither should switch itself on by being
    // deployed.
    { key: "enableSessionQuestions", enabled: true, rollout: "all", description: "Learners can ask questions before a session and upvote each other's.", updated_by: null, updated_at: SEED_TIME, label: "Pre-class questions", category: "delivery", risk_level: "low", lifecycle: "active" },
    { key: "enableDeepSearch", enabled: true, rollout: "all", description: "Faceted session search with visible ranking reasons (F4 + F12).", updated_by: null, updated_at: SEED_TIME, label: "Faceted session search", category: "growth", risk_level: "low", lifecycle: "active" },
    { key: "enableCertificates", enabled: false, rollout: "none", description: "Issue attendance certificates. OFF by default: a certificate is a factual claim we make about a named person.", updated_by: null, updated_at: SEED_TIME, label: "Attendance certificates", category: "trust", risk_level: "medium", lifecycle: "planned" },
    { key: "enableReferrals", enabled: false, rollout: "none", description: "Referral rewards. OFF by default: this path commits money, and the reward only qualifies on attendance.", updated_by: null, updated_at: SEED_TIME, label: "Referral rewards", category: "growth", risk_level: "medium", lifecycle: "planned" },
    // 029 flips this ON: recordings now have upload, expiry and
    // attendee-only playback, so there is nothing left to withhold.
    { key: "enableRecordings", enabled: true, rollout: "all", description: "Attendee-only recording playback, expiring, with a mentor removal request.", updated_by: null, updated_at: SEED_TIME, label: "Session recordings", category: "delivery", risk_level: "medium", lifecycle: "beta" },
    // 294. A paid offline copy is a separate commercial product from the
    // free attendee-only stream. It starts dark everywhere, including staff,
    // and also depends on its recording parent at evaluation time.
    { key: "enableRecordingDownloads", enabled: false, rollout: "none", description: "Let eligible attendees buy a personal offline copy of an admin-approved recording. The recording, price, rights statement, payment capture and download grant are each checked separately. Off hides offers and refuses new download issuance; it never changes ordinary attendee-only streaming.", updated_by: null, updated_at: SEED_TIME, label: "Paid offline recording downloads", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableRecordings" },
    // 307. Expiry ends access; physical storage deletion is a separate,
    // irreversible operation that stays dark until an administrator enables it.
    { key: "enableRecordingStorageRetentionCleanup", enabled: false, rollout: "none", description: "Permanently delete storage for published recordings after their admin-set retention period. OFF by default: expiry already blocks access, while this operation cannot be undone.", updated_by: null, updated_at: SEED_TIME, label: "Delete expired recording storage", category: "operations", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableRecordings" },
    // Mirrors migration 029. Live delivery, chat and the pulse default ON —
    // they cost nothing, and a session with no way to talk is worse than no
    // session. Chapter purchase is OFF: it commits money and changes what
    // an order covers.
    { key: "enableLiveSessions", enabled: true, rollout: "all", description: "The in-product live room, attendance heartbeat and mentor controls.", updated_by: null, updated_at: SEED_TIME, label: "In-product live room", category: "delivery", risk_level: "low", lifecycle: "active" },
    // 293. A deliberately separate delivery route: the provider URL stays
    // private and is released only through the authenticated class gateway.
    { key: "enableExternalMeetingHandoff", enabled: false, rollout: "none", description: "Let a verified Learning Partner attach an approved Zoom or Google Meet classroom to one scheduled class. MentorPool keeps the class workspace, attendance and entitlement gate; the provider URL is never placed on the public class record or in reminders. Off preserves the existing in-product delivery path.", updated_by: null, updated_at: SEED_TIME, label: "Secure Zoom and Google Meet handoff", category: "delivery", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: null },
    { key: "enableClassTimeGuard", enabled: false, rollout: "none", description: "Show the lead Learning Partner and pool creator an in-workspace five-minute warning before the selected external video time limit. It does not end a class.", updated_by: null, updated_at: SEED_TIME, label: "External classroom time guard", category: "delivery", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: "enableExternalMeetingHandoff" },
    { key: "enableClassStartingSoonReminder", enabled: false, rollout: "none", description: "Send enrolled learners and the tutor a reminder in the last 15 minutes before a class starts, with a link that opens the class page. Each message on WhatsApp is a paid utility message.", updated_by: null, updated_at: SEED_TIME, label: "Class starting soon reminder", category: "delivery", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: null },
    { key: "enableProviderManagedMeetingCreation", enabled: false, rollout: "none", description: "Provider-managed meeting creation is not configured. Mentors can continue to attach their own Zoom or Google Meet link.", updated_by: null, updated_at: SEED_TIME, label: "Provider-managed meeting creation", category: "delivery", risk_level: "high", lifecycle: "planned", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: false, parent_key: "enableExternalMeetingHandoff" },
    { key: "enableSessionChat", enabled: true, rollout: "all", description: "Live chat during a session, with separate view / post / reply switches.", updated_by: null, updated_at: SEED_TIME, label: "Live class chat", category: "delivery", risk_level: "low", lifecycle: "active", parent_key: "enableLiveSessions" },
    { key: "enableLivePulse", enabled: true, rollout: "all", description: "Learners signal pace during a session; the mentor sees only the aggregate.", updated_by: null, updated_at: SEED_TIME, label: "Live pace signal", category: "delivery", risk_level: "low", lifecycle: "active", parent_key: "enableLiveSessions" },
    { key: "enableChapterPurchase", enabled: false, rollout: "none", description: "Join and pay for individual chapters. OFF by default: it commits money and changes what an order covers.", updated_by: null, updated_at: SEED_TIME, label: "Pay per chapter", category: "money", risk_level: "high", lifecycle: "planned" },
    // 119, reversed before it ran: no eligibility rule between the two
    // shapes, but each keeps its own admin switch. Neither moves money by
    // itself — enableChapterPurchase above is still the actual money gate.
    // OFF by default, deliberately: milestones are for a class that runs more
    // than once. A single sitting is sold whole. An operator can switch this
    // on for a genuine exception (a one-off masterclass sold in parts), which
    // is why it is a flag rather than the hard trigger it used to be.
    { key: "enableStandaloneChapterPricing", enabled: false, rollout: "none", description: "A mentor may split a single standalone class into individually priced parts (029). OFF by default: a class that runs only once is sold whole, and milestones are for a class with parts. Switch on only for a deliberate exception.", updated_by: null, updated_at: SEED_TIME, label: "Chapter pricing (standalone class)", category: "money", risk_level: "medium", lifecycle: "active" },
    { key: "enableAutomaticPayoutRelease", enabled: false, description: "Release a mentor's payout automatically once the class is delivered, undisputed and acknowledged. OFF by default: money moves on its own only after somebody decides it should.", updated_by: null, updated_at: SEED_TIME, label: "Automatic payout release", category: "money", risk_level: "high", lifecycle: "beta", is_guardrail: false, is_connected: true, rollout: "none" },
    { key: "enableMentorReliabilityStat", enabled: false, description: "Show delivered-out-of-committed on a public mentor profile, withheld below five classes. The abandonment count is shown either way — this flag only controls the ratio that puts it in proportion.", updated_by: null, updated_at: SEED_TIME, label: "Mentor reliability figure", category: "trust", risk_level: "medium", lifecycle: "beta", is_guardrail: false, is_connected: true, rollout: "none" },
    { key: "enableMentorReconfirmation", enabled: false, description: "Ask a mentor to reconfirm a paid class 24 hours and 2 hours before it starts, and flag silence to operations. Learners are never told a class is unconfirmed.", updated_by: null, updated_at: SEED_TIME, label: "Reconfirm before a class", category: "delivery", risk_level: "medium", lifecycle: "beta", is_guardrail: false, is_connected: true, rollout: "none" },
    { key: "enableMentorPublishingRestriction", enabled: false, description: "Pause new classes for a mentor whose delivery record falls below the threshold. Classes they have already sold are never affected — they keep their role, their profile and their ability to cancel properly.", updated_by: null, updated_at: SEED_TIME, label: "Pause new classes after abandonments", category: "trust", risk_level: "high", lifecycle: "beta", is_guardrail: false, is_connected: true, rollout: "none" },
    { key: "enableMentorReplacement", enabled: false, description: "Offer a verified replacement when a mentor cannot finish a class. Every learner accepts or declines for themselves; declining refunds the undelivered part, and if nobody is found in time everyone is refunded automatically.", updated_by: null, updated_at: SEED_TIME, label: "Replace a mentor mid-class", category: "delivery", risk_level: "high", lifecycle: "beta", is_guardrail: false, is_connected: true, rollout: "none" },
    { key: "enableMentorStandby", enabled: false, description: "Let a verified mentor volunteer to cover somebody else's class at short notice in tracks they are verified for.", updated_by: null, updated_at: SEED_TIME, label: "Standby cover pool", category: "delivery", risk_level: "medium", lifecycle: "beta", is_guardrail: false, is_connected: false, rollout: "none" },
    { key: "enableEmailPasswordLogin", enabled: false, description: "Allow signing in and registering with an email and a password, alongside the passwordless methods. The password is held and hashed by the auth provider — MentorPool stores no plaintext, no hash and no reset token. OFF by default: a password is a reusable credential that a sign-in link is not, so it is switched on deliberately.", updated_by: null, updated_at: SEED_TIME, label: "Email and password sign-in", category: "identity", risk_level: "high", lifecycle: "beta", is_guardrail: false, is_connected: true, rollout: "none" },
    { key: "enableSeriesMilestones", enabled: true, rollout: "all", description: "A mentor may split a series class into priced, trackable parts (119). Off hides the authoring form for a series session.", updated_by: null, updated_at: SEED_TIME, label: "Milestone parts (series class)", category: "learning", risk_level: "low", lifecycle: "active" },
    { key: "enableMilestoneAutoSplit", enabled: true, rollout: "all", description: "A mentor may divide the class's own price and duration evenly across N new parts in one action, then override any afterward. Independent of both shape flags above.", updated_by: null, updated_at: SEED_TIME, label: "Auto-split into equal parts", category: "money", risk_level: "low", lifecycle: "active" },
    // Mirrors migration 030 (Phase G). All ON: each protects somebody and
    // none costs anything. The identity flag blocks nothing on its own —
    // it writes a row for a human to read.
    { key: "enableReviewModeration", enabled: true, rollout: "all", description: "Report a review; one mentor reply, after which it locks; safety-scoped hide.", updated_by: null, updated_at: SEED_TIME, label: "Review moderation", category: "trust", risk_level: "low", lifecycle: "active" },
    { key: "enableCommitmentLimits", enabled: true, rollout: "all", description: "Schedule-conflict and concurrent-commitment checks are safety/trust invariants and cannot be bypassed.", updated_by: null, updated_at: SEED_TIME, label: "Concurrent-class limits", category: "trust", risk_level: "low", lifecycle: "core", is_guardrail: true, is_connected: false },
    { key: "enableMentorWithdrawal", enabled: true, rollout: "all", description: "A mentor may withdraw before delivery: full refunds, no abandonment flag, the pool survives.", updated_by: null, updated_at: SEED_TIME, label: "Mentor withdrawal before delivery", category: "trust", risk_level: "medium", lifecycle: "active" },
    { key: "enableIdentityFlags", enabled: true, rollout: "all", description: "Document-reuse and identity-risk flags are fraud-review guardrails and remain active whenever verification is used.", updated_by: null, updated_at: SEED_TIME, label: "Identity fraud flags", category: "trust", risk_level: "low", lifecycle: "core", is_guardrail: true, is_connected: false },
    // Mirrors 031. Both OFF: one changes what a learner is charged, the
    // other changes who gets paid.
    { key: "enableVolumeTiers", enabled: false, rollout: "none", description: "The database price-ladder and crediting functions exist, but no complete creator/learner API and UI vertical slice is connected yet.", updated_by: null, updated_at: SEED_TIME, label: "Published price ladder", category: "money", risk_level: "high", lifecycle: "planned", is_guardrail: true, is_connected: false },
    { key: "enableCoTeaching", enabled: false, rollout: "none", description: "Two or more verified mentors on one session, payout split per order by basis points.", updated_by: null, updated_at: SEED_TIME, label: "Allow co-mentors on a class", category: "delivery", risk_level: "medium", lifecycle: "active" },
    // Mirrors 032. Moderation and follows ON; series OFF because a series
    // enrolment is one order covering many sessions.
    { key: "enableTopicModeration", enabled: true, rollout: "all", description: "Topic blocking and merging are safety/quality administration controls, not an audience experiment.", updated_by: null, updated_at: SEED_TIME, label: "Topic moderation", category: "trust", risk_level: "low", lifecycle: "core", is_guardrail: true, is_connected: false },
    { key: "enableTopicFollows", enabled: true, rollout: "all", description: "Follow a topic and hear when the first session publishes. Feeds the unmet-demand list.", updated_by: null, updated_at: SEED_TIME, label: "Follow a topic", category: "growth", risk_level: "low", lifecycle: "active" },
    { key: "enableSeries", enabled: false, rollout: "none", description: "Recurring sessions from one definition. OFF by default: a series enrolment is one order covering many sessions.", updated_by: null, updated_at: SEED_TIME, label: "Recurring class series", category: "delivery", risk_level: "medium", lifecycle: "planned" },
    { key: "enableSeriesLiveEntry", enabled: false, rollout: "none", description: "Give a recurring class one stable link that opens the class happening now, or the next scheduled class. It routes through the normal sign-in and class-seat checks and never exposes a video-provider link.", updated_by: null, updated_at: SEED_TIME, label: "Series class entry", category: "delivery", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: "enableSeries" },
    // ── 034 onward: these already had a label. Only `is_connected` and the
    //     audience columns change — matching 039's own test (unpinned
    //     wherever the per-audience value merely equals the master, which
    //     for the eight rows below meant most of them were never really
    //     pinned at all).
    { key: "enableRefundTermsAtCreation", enabled: false, rollout: "none", description: "Choose learner-visible refund terms while publishing a paid class.", updated_by: null, updated_at: SEED_TIME, label: "Refund terms during class setup", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: false },
    { key: "enableOfflineVisitRequests", enabled: false, rollout: "none", description: "Submit a support-reviewed in-person class or campus visit request.", updated_by: null, updated_at: SEED_TIME, label: "In-person class requests", category: "support", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: false },
    { key: "enableRescheduling", enabled: true, rollout: "all", description: "Reschedule within the existing two-change cap; learners reconfirm.", updated_by: null, updated_at: SEED_TIME, label: "Reschedule a class", category: "delivery", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: false },
    { key: "enableMentorReplacementRequests", enabled: false, rollout: "none", description: "Learners may request a support-reviewed mentor replacement.", updated_by: null, updated_at: SEED_TIME, label: "Mentor replacement requests", category: "support", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: false },
    { key: "enableLearnerSeatTransferRequests", enabled: false, rollout: "none", description: "Payers may request a support-reviewed learner seat transfer.", updated_by: null, updated_at: SEED_TIME, label: "Learner seat transfer requests", category: "support", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: false },
    // ⚠️  is_connected defaults true — unlike its seven siblings below, this
    //     one is now genuinely read, by /admin/test-lab (same session).
    { key: "enableLowerEnvTestLab", enabled: true, rollout: "all", description: "Lower-environment persona factory and guided learner, mentor and live-class journeys.", updated_by: null, updated_at: SEED_TIME, label: "Lower-environment test lab", category: "operations", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableContactSupport", enabled: true, rollout: "all", description: "Contact form, conversation history and admin support inbox.", updated_by: null, updated_at: SEED_TIME, label: "Contact support", category: "support", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false },
    // ⚠️  is_connected now true — unlike 044's other five, this one is
    //     genuinely read, by /api/support and /support (same session).
    { key: "enableSupportBot", enabled: true, rollout: "all", description: "Deterministic FAQ assistant using only admin-managed answers.", updated_by: null, updated_at: SEED_TIME, label: "Help assistant", category: "support", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true },
    // Mirrors 037. ON, unlike the payment flags: a cohort holds no money and
    // cannot enrol anybody into a paid session, so there is nothing for the
    // fail-closed argument to protect.
    { key: "enableCohorts", enabled: true, rollout: "all", description: "Institutions (colleges, coaching centres) with their own cohorts, rosters and attached sessions. Holds no money and cannot enrol anybody into a paid session.", updated_by: null, updated_at: SEED_TIME, label: "Institutions and cohorts", category: "delivery", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false },
    // Mirrors 043. OFF by default: this bypasses the one guard that
    // otherwise closes every enrolment path the instant a session starts.
    { key: "enableCareerAdvisory", enabled: true, rollout: "all", description: "Private career-readiness, onboarding, portfolio and mock-interview requests with an explicit confidential-information boundary.", updated_by: null, updated_at: SEED_TIME, label: "Career and onboarding advisory", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enablePreJoinQuestions", enabled: true, rollout: "all", description: "Let a signed-in prospective learner ask a limited public question before reserving a seat. Database rate limits, duplicate detection, contact-detail blocking and creator moderation protect partner attention.", updated_by: null, updated_at: SEED_TIME, label: "Questions before joining", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true, parent_key: "enableSessionQuestions" },
    /*
     * 201. Ships ON, which inverts this file's usual default — OFF here
     * means "publish the asker's name", and a privacy default cannot be
     * changed by a seed. An admin switching it off is the decision;
     * `anonymous_locked` keeps it off the questions already asked.
     */
    { key: "enableAnonymousQuestions", enabled: true, rollout: "all", description: "When on, a learner may ask without their name attached and a pre-join asker is never named. Switch OFF to require that every asker is named. Questions already asked keep the anonymity they were asked under.", updated_by: null, updated_at: SEED_TIME, label: "Anonymous questions", category: "trust", risk_level: "medium", lifecycle: "active", learner_enabled: true, mentor_enabled: true, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    /*
     * 202. Ships OFF (rule 7): a new delivery capability, and with
     * LIVE_PROVIDER=jitsi the provider cannot capture, so the control
     * records the DECISION and must not be on by default.
     */
    { key: "enableLiveRecordingControl", enabled: false, rollout: "none", description: "Let the class owner, an accepted co-teacher or an accepted replacement partner start and stop a recording from inside the class, and let the owner grant that to somebody else who asks. Everyone in the room is told when recording starts and by whom. This records the DECISION; whether the provider captures video depends on the live provider.", updated_by: null, updated_at: SEED_TIME, label: "Start recording in the class", category: "delivery", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: true, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enablePlaybackResume", enabled: true, rollout: "all", description: "Persist recording progress per learner and resume after refresh, reconnect or device change.", updated_by: null, updated_at: SEED_TIME, label: "Resume recording playback", category: "delivery", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableMultilingualSubtitles", enabled: true, rollout: "all", description: "Publish multiple WebVTT subtitle tracks and let the viewer change language during playback.", updated_by: null, updated_at: SEED_TIME, label: "Multilingual subtitles", category: "delivery", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableNativeAnalytics", enabled: true, rollout: "all", description: "Write privacy-bounded product events to the first-party analytics ledger and expose aggregate platform reporting.", updated_by: null, updated_at: SEED_TIME, label: "First-party product analytics", category: "operations", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: true, is_connected: true },
    { key: "enableAchievements", enabled: true, rollout: "all", description: "Show private achievement badges derived from attendance, certificates, referrals and learning progress. No public leaderboard by default.", updated_by: null, updated_at: SEED_TIME, label: "Private learning achievements", category: "growth", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableSmartNextSteps", enabled: true, rollout: "all", description: "Show transparent next-step recommendations based on completed learning, interests and outstanding commitments.", updated_by: null, updated_at: SEED_TIME, label: "Adaptive next steps", category: "learning", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableOfflineLearning", enabled: false, rollout: "none", description: "Cache only public static shell assets plus explicitly downloaded encrypted learning resources. Never caches server-rendered HTML, payment, support, live-room or private recording responses.", updated_by: null, updated_at: SEED_TIME, label: "Low-connectivity learning mode", category: "delivery", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableLmsConnectors", enabled: false, rollout: "none", description: "Institution-controlled signed webhooks and private CSV exports with a durable retry outbox. This is an integration boundary, not a claim of LTI 1.3 certification.", updated_by: null, updated_at: SEED_TIME, label: "Institution and LMS connectors", category: "operations", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableCohortSpaces", enabled: true, rollout: "all", description: "Private cohort discussions, authorised HTTPS resources and versioned shared text notes for active members and institution administrators.", updated_by: null, updated_at: SEED_TIME, label: "Private cohort collaboration spaces", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableCohorts" },
    { key: "enableCohortCodePads", enabled: true, rollout: "all", description: "Allow private cohort shared notes to use an explicitly labelled plain-text code-pad presentation. Content remains plain text and no code is executed.", updated_by: null, updated_at: SEED_TIME, label: "Cohort code pads", category: "learning", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableCohorts" },
    { key: "enableCohortLeaderboard", enabled: false, rollout: "none", description: "Show a private, opt-in cohort leaderboard using transparent attendance and certificate points. No global leaderboard and no points for posting.", updated_by: null, updated_at: SEED_TIME, label: "Opt-in cohort leaderboard", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableCohortSpaces" },
    { key: "enableLearningNetworkBanner", enabled: true, rollout: "all", description: "Responsive landing-page banner explaining learning pools, live classes, career advisory and protected payments without fabricated traction claims.", updated_by: null, updated_at: SEED_TIME, label: "Learning network landing banner", category: "growth", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    { key: "enableLiveReconnect", enabled: true, rollout: "all", description: "Detect connectivity loss in an external video class and obtain a fresh provider ticket on reconnection without interrupting attendance tracking in the MentorPool tab.", updated_by: null, updated_at: SEED_TIME, label: "Live video reconnect assistant", category: "delivery", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableLiveSessions" },
    { key: "enableLearningCircles", enabled: false, rollout: "none", description: "Adult learners may opt into coarse city or area matching by shared topic, language, learning mode and availability. No GPS, exact distance, direct messages or contact reveal.", updated_by: null, updated_at: SEED_TIME, label: "Nearby learning circles", category: "growth", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableVocationalLearning", enabled: false, rollout: "none", description: "Show and permit practical job-readiness tracks such as solar technician, industrial fitter, field service and gig-worker readiness. Completion must not be presented as formal certification unless an accredited institution provides it.", updated_by: null, updated_at: SEED_TIME, label: "Vocational and field-skill tracks", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: true, is_connected: true },
    { key: "enableTrustCentre", enabled: true, rollout: "all", description: "Public plain-language explanation of verification, price and refund transparency, payment boundaries, attendance evidence, privacy and advisory confidentiality.", updated_by: null, updated_at: SEED_TIME, label: "Public trust centre", category: "trust", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: true, is_connected: true },
    /**
     * ⚠️  MIRRORS MIGRATION 172. `seed.test.ts` FAILS IF IT DOES NOT.
     *
     *     A flag declared in a migration and absent here 404s when an admin
     *     tries to toggle it in dev — which is why that parity test exists,
     *     and it caught this omission the same afternoon 172 was written.
     *
     *     `rollout: "listed"` is the load-bearing part: this grant reaches
     *     NOBODY until a specific person is added to the override list. The
     *     mock has no rollout resolver, so the column is carried for parity
     *     rather than enforced — the honest behaviour is `mock`'s usual one,
     *     and the real gate is Postgres.
     */
    { key: "enableFullSelfEditing", enabled: false, rollout: "listed", description: "Lets a person keep editing their own group's title and description after a partner has accepted it. Grant it to individuals with a per-user override rather than to everyone. Never covers price, subject, a verified title, or anybody else's records.", updated_by: null, updated_at: SEED_TIME, label: "Full self-service editing", category: "operations", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableLearningPassport", enabled: true, rollout: "all", description: "Private learner-owned summary of attended classes, certificates, completed tracks and transparent next steps. It creates no public score or loyalty balance.", updated_by: null, updated_at: SEED_TIME, label: "Private learning passport", category: "learning", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableLearnerCredentials", enabled: true, rollout: "all", description: "Learners can keep structured evidence for education, results, employment, courses and badges. Every item carries an explicit trust label.", updated_by: null, updated_at: SEED_TIME, label: "Learner credential wallet", category: "trust", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enablePublicLearnerProfiles", enabled: false, rollout: "none", description: "Learners may explicitly publish a minimal profile and selected credentials; contact information and reviewer notes are never exposed.", updated_by: null, updated_at: SEED_TIME, label: "Public learner credibility profiles", category: "trust", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableCredentialEndorsements", enabled: true, rollout: "all", description: "A verified Learning Partner may endorse a course credential that names them as instructor.", updated_by: null, updated_at: SEED_TIME, label: "Learning Partner course endorsements", category: "trust", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableDigiLockerCredentials", enabled: false, rollout: "none", description: "Consented DigiLocker credential import and review. Keep off until approved Requester access and callback configuration are complete.", updated_by: null, updated_at: SEED_TIME, label: "DigiLocker credential verification", category: "trust", risk_level: "high", lifecycle: "planned", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableLearnerProfileLinks", enabled: true, rollout: "all", description: "Learners may save and selectively publish professional or institution links. Links remain external evidence unless an authorised reviewer verifies them.", updated_by: null, updated_at: SEED_TIME, label: "Learner professional and institution links", category: "trust", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: false, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableAssessmentShareLinks", enabled: false, rollout: "none", description: "A creator may issue a link that lets any signed-in learner sit an assessment without being named individually - the mock-test case. Links can be labelled, capped by total uses, expired and revoked. Sign-in is still required, so one attempt per candidate and every result stay attributable.", updated_by: null, updated_at: SEED_TIME, label: "Assessment share links", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
  { key: "enableProctoringCamera", enabled: false, rollout: "none", description: "Ask a candidate to keep their camera on during an assessment, with consent, as a live self-view only. No frames are recorded, stored or uploaded. A face is personal data under the DPDP Act and a candidate under 18 needs verifiable parental consent, so this stays off until that is in place - and it can be enabled for named users rather than everyone.", updated_by: null, updated_at: SEED_TIME, label: "Assessment camera (consent-gated)", category: "trust", risk_level: "high", lifecycle: "planned", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
  { key: "enableNotificationRetention", enabled: true, rollout: "all", description: "Automatic notification housekeeping: delete notifications older than the retention window, and keep each bell to the configured most-recent count. Off means notifications accumulate; a recipient can always still clear their own.", updated_by: null, updated_at: SEED_TIME, label: "Notification retention and cap", category: "operations", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
  { key: "enableMentorProfileLinks", enabled: true, rollout: "all", description: "A verified mentor may add off-platform profile links (LinkedIn, YouTube, GitHub, X, Kaggle, Credly, ResearchGate, or a generic personal website) to their public profile. Every link is admin-reviewed before it becomes visible.", updated_by: null, updated_at: SEED_TIME, label: "Mentor profile links", category: "trust", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableOfflineConsulting", enabled: false, rollout: "none", description: "Adult learners can invite a verified Learning Partner to a dated, public-venue in-person engagement.", updated_by: null, updated_at: SEED_TIME, label: "Offline consulting invitations", category: "learning", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableOfflineCostPlanner", enabled: false, rollout: "none", description: "Show professional fee, transport, accommodation, venue, equipment, consumables, maintenance and contingency before acceptance.", updated_by: null, updated_at: SEED_TIME, label: "Offline consulting cost planner", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableOfflineConsultingPayments", enabled: false, rollout: "none", description: "Collect an accepted offline engagement through Razorpay after the expense and cancellation policy is approved.", updated_by: null, updated_at: SEED_TIME, label: "Offline consulting payment collection", category: "money", risk_level: "high", lifecycle: "planned", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: false }, // learner/mentor null = the migration (verify:flag-parity, 9 Oct)
    { key: "enableRecommendationDiversity", enabled: true, rollout: "all", description: "Interleave relevant classes, learner pools, verified Learning Partners and opted-in peer intent so one entity type cannot crowd out the feed.", updated_by: null, updated_at: SEED_TIME, label: "Balanced recommendation mix", category: "growth", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableLearningShares", enabled: true, rollout: "all", description: "Quiet native share and copy-link actions for searches and public learning opportunities, without public like counters or infinite-scroll pressure.", updated_by: null, updated_at: SEED_TIME, label: "Quiet learning shares", category: "growth", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableSmartRecommendations", enabled: true, rollout: "all", description: "Explainable recommendations across classes, learner pools and verified Learning Partners.", updated_by: null, updated_at: SEED_TIME, label: "Explainable smart recommendations", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enablePeerIntentSuggestions", enabled: false, rollout: "none", description: "Suggest an opted-in adult Learning Circle alias when another learner explicitly shared a closely matching search intent.", updated_by: null, updated_at: SEED_TIME, label: "Peer search-intent suggestions", category: "growth", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableMentorSkillEndorsements", enabled: true, rollout: "all", description: "Attendance-backed skill endorsements for verified Learning Partners, shown only as aggregate counts.", updated_by: null, updated_at: SEED_TIME, label: "Attendance-backed partner endorsements", category: "trust", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableAssessments", enabled: false, rollout: "none", description: "Objective tests with private scored attempts.", updated_by: null, updated_at: SEED_TIME, label: "Assessments and knowledge checks", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableScheduledAssessments", enabled: false, rollout: "none", description: "Create daily or weekly assessment runs through the trusted sweep.", updated_by: null, updated_at: SEED_TIME, label: "Daily and weekly assessments", category: "operations", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableAssessments" },
    { key: "enableAssessmentRandomization", enabled: false, rollout: "none", description: "Deterministically randomise question and option order per run.", updated_by: null, updated_at: SEED_TIME, label: "Randomised assessment delivery", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableAssessments" },
    { key: "enableAssessmentPublicResults", enabled: false, rollout: "none", description: "Learners may explicitly publish an individual score and optional attendance confirmation.", updated_by: null, updated_at: SEED_TIME, label: "Learner-controlled public results", category: "trust", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: true, is_guardrail: true, is_connected: true, parent_key: "enableAssessments" },
    { key: "enableAssessmentSocialSharing", enabled: false, rollout: "none", description: "Show native share, copy-link and LinkedIn actions for an already-public result.", updated_by: null, updated_at: SEED_TIME, label: "Share verified result links", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: true, is_guardrail: true, is_connected: true, parent_key: "enableAssessments" },
    { key: "enableAnyEmailLogin", enabled: true, rollout: "all", description: "Allow passwordless sign-in with any standards-compliant email address, including Outlook, Yahoo, college and company domains.", updated_by: null, updated_at: SEED_TIME, label: "Any-email sign-in", category: "trust", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableGoogleLogin", enabled: true, rollout: "all", description: "Allow Google OAuth sign-in through the configured Supabase Auth provider.", updated_by: null, updated_at: SEED_TIME, label: "Google sign-in", category: "trust", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    { key: "enableMicrosoftLogin", enabled: false, rollout: "none", description: "Allow Microsoft or Outlook OAuth sign-in through the configured Supabase Azure provider.", updated_by: null, updated_at: SEED_TIME, label: "Microsoft and Outlook sign-in", category: "trust", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    /**
     * ⚠️  ON IN THE MOCK SEED, AND ONLY IN THE MOCK SEED.
     *
     *     This is the one sign-in method that completes with no external
     *     service. Email and social both need a configured Supabase project,
     *     so with this off a fresh offline checkout had NO WAY TO SIGN UP AT
     *     ALL — the login page offered two doors that cannot open, and the
     *     only route in was the lower-environment demo identities. You could
     *     not create a new account and set up a learner or partner profile
     *     the way a real first user does, which is precisely the journey
     *     most worth being able to walk during development.
     *
     *     `/login/phone` works fully offline: `OTP_DRY_RUN` prints the code
     *     to the server console instead of sending an SMS, and mock mode
     *     sets the session cookie directly (see src/lib/auth/phoneSignIn.ts).
     *     A real `profiles` row is created from the name given, so the
     *     account that comes out is an ordinary one, not a fixture.
     *
     *     PRODUCTION IS UNAFFECTED. This literal seeds the CSV mock only;
     *     real databases get this flag from migration 084, which sets it
     *     `false` and is untouched. That default is deliberate — India's DLT
     *     regime requires an approved sender before real OTP delivery — so
     *     the switch stays off until that clears, and turning it on here
     *     cannot change what QA or prod does.
     */
    { key: "enablePhoneOtpLogin", enabled: true, rollout: "all", description: "Allow phone OTP sign-in. MentorPool owns code rules; telecom delivery still requires an approved provider.", updated_by: null, updated_at: SEED_TIME, label: "Phone OTP sign-in", category: "trust", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableEmailNotifications", enabled: true, rollout: "all", description: "Permit outbound email when a provider is configured; the in-app inbox remains authoritative.", updated_by: null, updated_at: SEED_TIME, label: "Email notifications", category: "support", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableWhatsAppNotifications", enabled: false, rollout: "none", description: "Permit WhatsApp Business delivery for opted-in reachable recipients when configured.", updated_by: null, updated_at: SEED_TIME, label: "WhatsApp notifications", category: "support", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableFormSubmitContactFallback", enabled: false, rollout: "none", description: "Allow a minimal anonymous contact fallback through FormSubmit when native support is unavailable; never for OTP, payments or account-specific replies.", updated_by: null, updated_at: SEED_TIME, label: "FormSubmit contact fallback", category: "support", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableCloudflareRealtimeKit", enabled: false, rollout: "none", description: "Use Cloudflare RealtimeKit for embedded small-group audio/video while MentorPool owns attendance, chat and permissions.", updated_by: null, updated_at: SEED_TIME, label: "Cloudflare RealtimeKit", category: "delivery", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableLiveKitVideo", enabled: true, rollout: "all", description: "Permit LiveKit as the first paid-class live video option.", updated_by: null, updated_at: SEED_TIME, label: "LiveKit live classroom", category: "delivery", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableLiveSessions" },
    { key: "enableZegoLiveVideo", enabled: true, rollout: "all", description: "Permit ZEGOCLOUD as a paid-class live video fallback option.", updated_by: null, updated_at: SEED_TIME, label: "ZEGOCLOUD live classroom", category: "delivery", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableLiveSessions" },
    { key: "enableLiveVideo", enabled: true, rollout: "all", description: "Permit camera-based live delivery for the current audience or user override.", updated_by: null, updated_at: SEED_TIME, label: "Live video", category: "delivery", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableLiveSessions" },
    { key: "enableLiveAudio", enabled: true, rollout: "all", description: "Permit microphone and audio-only live delivery for the current audience or user override.", updated_by: null, updated_at: SEED_TIME, label: "Live audio", category: "delivery", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableLiveSessions" },
    { key: "enableLiveScreenShare", enabled: false, description: "Allow interactive learners and Learning Partners to publish a screen when a provider screen-share preset is configured. Webinar audience members remain receive-only.", updated_by: null, updated_at: SEED_TIME, label: "Live screen sharing", category: "delivery", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true, rollout: "none", parent_key: "enableLiveSessions" },
    { key: "enableLiveTextFallback", enabled: true, rollout: "all", description: "Keep attendance, chat, questions and pace signals available when media is disabled or unavailable.", updated_by: null, updated_at: SEED_TIME, label: "Text-room fallback", category: "delivery", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableLiveProviderFallback", enabled: true, rollout: "all", description: "Allow a failed preferred media provider to move to the next configured provider and then the in-product room.", updated_by: null, updated_at: SEED_TIME, label: "Live-provider fallback", category: "delivery", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableLowBandwidthMode", enabled: true, rollout: "all", description: "Allow an audio-first media preset and low-bandwidth guidance.", updated_by: null, updated_at: SEED_TIME, label: "Low-bandwidth live mode", category: "delivery", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableR2MediaStorage", enabled: false, rollout: "none", description: "Reserved for a future verified R2 direct-upload adapter; current connected storage remains Supabase or local.", updated_by: null, updated_at: SEED_TIME, label: "Cloudflare R2 media storage", category: "delivery", risk_level: "medium", lifecycle: "planned", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: false },
    { key: "enableNearbyPartnerDiscovery", enabled: false, rollout: "none", description: "Verified Learning Partners may opt into a coarse-city demand radar with aggregates only.", updated_by: null, updated_at: SEED_TIME, label: "Nearby demand for Learning Partners", category: "growth", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableHandsOnWorkshops", enabled: false, rollout: "none", description: "Structured practical workshops with preparation, equipment and safety guidance.", updated_by: null, updated_at: SEED_TIME, label: "Hands-on workshops", category: "learning", risk_level: "medium", lifecycle: "active", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableWebinars", enabled: false, rollout: "none", description: "Presenter-led large-audience webinar delivery using the existing live-room model.", updated_by: null, updated_at: SEED_TIME, label: "Webinars", category: "delivery", risk_level: "medium", lifecycle: "active", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableWebinarQna", enabled: false, rollout: "none", description: "Audience Q&A with voting and presenter answers.", updated_by: null, updated_at: SEED_TIME, label: "Webinar Q&A", category: "delivery", risk_level: "low", lifecycle: "active", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableWebinarPolls", enabled: false, rollout: "none", description: "Bounded live webinar polls.", updated_by: null, updated_at: SEED_TIME, label: "Webinar polls", category: "delivery", risk_level: "low", lifecycle: "active", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableWebinarStagePromotion", enabled: false, rollout: "none", description: "Reserved for moderated temporary audience stage promotion.", updated_by: null, updated_at: SEED_TIME, label: "Webinar stage promotion", category: "delivery", risk_level: "high", lifecycle: "planned", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: false },
    { key: "enableResearchStudies", enabled: false, rollout: "none", description: "Consent-first research studies with screening and pseudonymous participation.", updated_by: null, updated_at: SEED_TIME, label: "Research studies", category: "experimental", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableResearchInterviewRecording", enabled: false, rollout: "none", description: "Research recording only with explicit recording consent.", updated_by: null, updated_at: SEED_TIME, label: "Research interview recording", category: "experimental", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableResearchDataExport", enabled: false, rollout: "none", description: "Audited export of approved research response data.", updated_by: null, updated_at: SEED_TIME, label: "Research data export", category: "experimental", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableHyperPersonalRecommendations", enabled: false, rollout: "none", description: "Finite explainable recommendations using explicit context, interests and related-skill edges.", updated_by: null, updated_at: SEED_TIME, label: "Quiet hyper-personal recommendations", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableStakeholderDemo", enabled: false, rollout: "none", description: "Launch an isolated synthetic-data stakeholder demo from production with short-lived signed access.", updated_by: null, updated_at: SEED_TIME, label: "Stakeholder demo", category: "operations", risk_level: "medium", lifecycle: "active", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    // 147. OFF on arrival: signing people out is the most disruptive thing a
    // release can do to somebody who did nothing wrong, so it goes live by a
    // deliberate decision rather than by shipping. Per-audience columns mean
    // an admin console can time out sooner than a learner's own phone.
    // 148. ON by default, unlike most new flags: it grants a CHOICE rather
    // than changing what anything already does — every existing class is
    // public — and a teacher who never finds the control keeps today's
    // behaviour exactly. Guardrail because switching it off removes the
    // control while leaving already-private classes private, which is the
    // safe direction but confusing to walk into unaware.
    { key: "enableSessionVisibility", enabled: true, rollout: "all", description: "Let a partner publish a class as unlisted (link only, absent from discovery) or roster-only (their cohort and existing seats). Off means every new class is public, as before; classes already made private stay private, because a flag must never republish somebody's batch.", updated_by: null, updated_at: SEED_TIME, label: "Private and unlisted classes", category: "trust", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableIdleSessionTimeout", enabled: false, rollout: "none", description: "Warn a signed-in user after a period of no interaction and sign them out if they do not respond. Durations are set in Release controls; the deadline is enforced server-side by a signed activity cookie, not by the browser.", updated_by: null, updated_at: SEED_TIME, label: "Idle session timeout", category: "trust", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableRuntimeTerminology", enabled: false, rollout: "none", description: "Use administrator-configured public nouns while stable roles, routes, audit actions and database identifiers remain canonical.", updated_by: null, updated_at: SEED_TIME, label: "Runtime terminology", category: "operations", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true },
    { key: "enableStrictDomainRecommendations", enabled: true, rollout: "all", description: "Automatic recommendations stay in the learner current field and at the same or next sensible level. Explicit search remains user-directed. Turning this OFF disables automatic recommendations rather than widening them.", updated_by: null, updated_at: SEED_TIME, label: "Strict same-field recommendations", category: "learning", risk_level: "high", lifecycle: "active", learner_enabled: true, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableInstallHub", enabled: true, rollout: "all", description: "Show PWA installation guidance and configured native-store links.", updated_by: null, updated_at: SEED_TIME, label: "Install and share hub", category: "growth", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    { key: "enableQrSharing", enabled: true, rollout: "all", description: "Generate same-origin QR codes for public MentorPool links.", updated_by: null, updated_at: SEED_TIME, label: "First-party QR sharing", category: "growth", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    { key: "enableReferralDeepLinks", enabled: false, rollout: "none", description: "Persist a referral code across browse, sign-in and learner onboarding; reward still requires attendance.", updated_by: null, updated_at: SEED_TIME, label: "Referral deep links", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    { key: "enableNativeStoreLinks", enabled: false, rollout: "none", description: "Show real Play/App Store links only when configured.", updated_by: null, updated_at: SEED_TIME, label: "Native store links", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    { key: "enableAdaptiveOnboarding", enabled: true, rollout: "all", description: "Collect a small structured learner focus and goal-aware follow-up questions.", updated_by: null, updated_at: SEED_TIME, label: "Adaptive learner onboarding", category: "learning", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableProfileFocusEditing", enabled: true, rollout: "all", description: "Learners can update field, goal, level, institution/area and adaptive answers.", updated_by: null, updated_at: SEED_TIME, label: "Editable learning focus", category: "learning", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enablePersonalizedLearnerHome", enabled: true, rollout: "all", description: "Learners see their own current learning, invites and strict next steps.", updated_by: null, updated_at: SEED_TIME, label: "Personalized learner home", category: "learning", risk_level: "low", lifecycle: "active", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enablePersonalizedPartnerHome", enabled: true, rollout: "all", description: "Verified Learning Partners see classes and same-field demand.", updated_by: null, updated_at: SEED_TIME, label: "Learning Partner command center", category: "learning", risk_level: "low", lifecycle: "active", learner_enabled: false, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enablePartnerLearnerDiscovery", enabled: false, rollout: "none", description: "Learners may opt in to pseudonymous same-field discovery by verified partners.", updated_by: null, updated_at: SEED_TIME, label: "Learner discovery for verified partners", category: "growth", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enablePartnerSessionInvites", enabled: false, rollout: "none", description: "Verified partners can invite opted-in learners to a relevant scheduled class.", updated_by: null, updated_at: SEED_TIME, label: "Partner-to-learner class invites", category: "growth", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableProfileMatchScores", enabled: true, rollout: "all", description: "Show an explainable relevance match percentage, not an employability score.", updated_by: null, updated_at: SEED_TIME, label: "Explainable profile match score", category: "growth", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableSeasonalSpotlights", enabled: false, rollout: "none", description: "Source-attributed, time-bounded exam/hiring/application spotlights only inside the viewer current field.", updated_by: null, updated_at: SEED_TIME, label: "Seasonal and announcement spotlights", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableSeasonalCountdowns", enabled: false, rollout: "none", description: "Calm countdowns for relevant deadlines; no artificial scarcity.", updated_by: null, updated_at: SEED_TIME, label: "Seasonal countdowns", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableTrustWeightedPartnerRanking", enabled: true, rollout: "all", description: "Within strict relevance, rank verified partners using delivery history and reviewed trust evidence.", updated_by: null, updated_at: SEED_TIME, label: "Trust-weighted partner ranking", category: "growth", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    // ⚠️  V17 FIX: 107_platform_fee_configuration.sql seeds this flag in
    //     Postgres; the mock never got the matching row, so toggling it in
    //     offline dev 404s. Mirrors migration 107's own insert exactly.
    { key: "enablePlatformFee", enabled: false, rollout: "none", description: "Resolve the take rate from platform_fee_rates at checkout. OFF keeps the effective rate at zero regardless of configured rows, so a rate can be staged and reviewed before it charges anyone.", updated_by: null, updated_at: SEED_TIME, label: "Platform commission", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableStandingPoolRequests", enabled: false, rollout: "none", description: "A learner may promote a saved search into a standing request: notify me if someone else searches this too, then offer a one-click path to open a real learning pool.", updated_by: null, updated_at: SEED_TIME, label: "Standing search-to-pool requests", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableNotePublishing", enabled: false, rollout: "none", description: "Any learner or mentor may publish a note — text and/or an attached image or PDF — that anyone can read, vote on and comment on. Publishing, voting and commenting require an active learner or mentor role; reading a published note does not.", updated_by: null, updated_at: SEED_TIME, label: "Publish notes: upvote, downvote, comment, share", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    { key: "enableRecommendationBehaviorSignals", enabled: false, rollout: "none", description: "Use opt-in opens, saves, dismissals, joins and completions to tune recommendations.", updated_by: null, updated_at: SEED_TIME, label: "Recommendation behavior signals", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableRecommendationDigests", enabled: false, rollout: "none", description: "Finite weekly, biweekly or monthly recommendation sets instead of an infinite feed.", updated_by: null, updated_at: SEED_TIME, label: "Recommendation digests", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableRecommendationIntentTone", enabled: false, rollout: "none", description: "Soft ranking hints from explicit words such as \"urgent\" or \"beginner\", with the hint shown. Never infers protected traits or mental state. A stated budget, time, level or language is handled by \"Honour a stated budget, time, level and language\", not by this flag.", updated_by: null, updated_at: SEED_TIME, label: "Explicit intent hints", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    // 249 (F-08): stated constraints, separated from the tone flag. Read inside the SQL ranker; the mock has no round-3 ranker.
    { key: "enableRecommendationExplicitConstraints", enabled: false, rollout: "none", description: "Rank by what a learner types: a budget (\"under ₹500\"), days (\"weekend\"), a time of day (\"evening\"), a horizon (\"within 7 days\"), a level (\"beginner\") or a language (\"in Hindi\"). A typed budget is a hard ceiling: dearer items leave the main results, and up to three costing at most 1.5 times the budget are shown apart as \"Just above your budget\". Separate from Explicit intent hints, which only adds soft wording. Needs Quiet hyper-personal recommendations on.", updated_by: null, updated_at: SEED_TIME, label: "Honour a stated budget, time, level and language", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true, parent_key: "enableHyperPersonalRecommendations" },
    { key: "enableLateJoinRequests", enabled: false, rollout: "none", description: "A mentor may open a join window so a learner can enter after a class has started, at the same price as everyone else.", updated_by: null, updated_at: SEED_TIME, label: "Late join requests", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false },
    // 140-141. New campaign engagement/credential experiments are deployed
    // SAFE-OFF. QA tests deliberately flip rollout to all/listed; production
    // changes only through the existing audited flag console.
    { key: "enableCampaignWaitingRoom", enabled: false, rollout: "none", description: "Give committed campaign participants a lightweight pre-launch room for organiser/mentor resources, learner questions and aggregate voting. Does not change campaign viability, price, booking or payment state.", updated_by: null, updated_at: SEED_TIME, label: "Campaign waiting room", category: "learning", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableCampaignSocialCards", enabled: false, rollout: "none", description: "Generate first-party campaign share assets using genuine learner-count and unlock-threshold data for WhatsApp, Instagram and LinkedIn, plus the canonical campaign link and QR.", updated_by: null, updated_at: SEED_TIME, label: "Campaign social cards", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true, is_guardrail: false, is_connected: true },
    { key: "enableSkillCredentials", enabled: false, rollout: "none", description: "Allow Learning Partners to issue a separate assessed-skill credential only after recorded attendance, a passed session-scoped assessment, project/evidence and an explicit mentor endorsement. Existing credentials remain verifiable when this switch is off.", updated_by: null, updated_at: SEED_TIME, label: "Assessment-backed skill credentials", category: "trust", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableSkillCredentialOpenBadgePreview", enabled: false, rollout: "none", description: "Expose Open Badges 3.0-aligned metadata previews for LearnRelay skill credentials. Preview metadata is not a signed or 1EdTech-certified OpenBadgeCredential.", updated_by: null, updated_at: SEED_TIME, label: "Open Badges metadata preview", category: "experimental", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: true, is_guardrail: true, is_connected: true },
    // 142-143. Explicit-intent and session-continuity experiments. Safe-off by default.
    // 252. Ships OFF; signed-in audiences an explicit false, visitors inherit.
    { key: "enableLandingFieldChoice", enabled: false, rollout: "none", description: "On the landing page, a signed-out visitor with no other clue sees one inline question (\"What are you preparing for?\") as tappable choices built from the enabled tracks. A tap reorders the page and is remembered in a first-party cookie; a visit to a shared class or pool link is a weaker clue a tap overrides. Never a pop-up or timer. Signed-in people never see it.", updated_by: null, updated_at: SEED_TIME, label: "Ask visitors what they are preparing for", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: null, is_guardrail: false, is_connected: true },
    // 287. Ships OFF; learners and visitors follow the master, partners do not.
    { key: "enableMobileSearchAnswerFirst", enabled: false, rollout: "none", description: "On phones, after a learner or visitor enters a learning outcome, show matches and the no-match learning-pool path before optional refinements. The query and an explicit Search control stay available; track, instruction medium, free-only and save/share actions remain under Filters & options. Desktop and an empty search stay unchanged.", updated_by: null, updated_at: SEED_TIME, label: "Show mobile search answers first", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: null, is_guardrail: false, is_connected: true },
    // 288. Ships OFF; pending mentor applicants still resolve this as learners.
    { key: "enableMentorVerificationContextPrefill", enabled: false, rollout: "none", description: "Prefill a pending Learning Partner's verification track and service status from their earlier application. Both remain editable. If they declared they are serving, the conduct warning and sanction-letter field appear immediately. Off preserves the current verification defaults.", updated_by: null, updated_at: SEED_TIME, label: "Carry mentor application context into verification", category: "trust", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    // 289. Ships OFF; visitors and learners follow the master, partners do not.
    { key: "enableCampaignRequestAuthReturn", enabled: false, rollout: "none", description: "Keep a visitor's prefilled learning-pool request through sign-in, phone account creation and required username setup, then return them to the editable request. Off keeps the current generic authentication handoff.", updated_by: null, updated_at: SEED_TIME, label: "Return to a requested learning outcome after sign-in", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: null, is_guardrail: false, is_connected: true, parent_key: null },
    // 290. Staff may stage a new category and its first dormant track at
    // runtime. This master ships OFF so today's six-category taxonomy and
    // all existing track controls remain exactly as they are.
    { key: "enableAdminManagedTaxonomy", enabled: false, rollout: "none", description: "Allow platform staff to stage learning categories and dormant learning tracks without a deployment. New categories begin inactive and new tracks begin disabled, so neither appears to learners until separately reviewed and enabled.", updated_by: null, updated_at: SEED_TIME, label: "Admin-managed learning taxonomy", category: "operations", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: null },
    // 300. A staff-only directory convenience. It ships OFF and uses its
    // global root state so a dual-role admin sees the same control regardless
    // of their browser's active learner or mentor role.
    { key: "enableAdminConsoleNavigator", enabled: false, rollout: "none", description: "Give staff an optional searchable admin directory with device-local favourites and recent tools. It never changes what a console authorizes, stores only routes in the browser, and can be removed with one global switch.", updated_by: null, updated_at: SEED_TIME, label: "Admin console quick navigation", category: "operations", risk_level: "low", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: null },
    // 291. A marketplace-wide event must not depend on the learner whose
    // join happened to open the pool, so this is deliberately read as a
    // global root switch rather than as an audience-targeted UI experiment.
    { key: "enableQualifiedPoolMentorAlerts", enabled: false, rollout: "none", description: "When a public learning pool reaches its learner floor, show a small, in-app-only opportunity alert to a capped set of eligible verified mentors. It never sends email or WhatsApp, reveals no learner identity or contact detail, and the pool page rechecks eligibility before a mentor can offer or accept.", updated_by: null, updated_at: SEED_TIME, label: "Alert qualified mentors when a learning pool is ready", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: null },
    // 292. A pool's reach is one marketplace fact, so this global root is
    // read directly by the ledger rather than through the viewer's active
    // role. The explicit audience values keep the normal flag console
    // fail-closed while they remain irrelevant to collection.
    { key: "enableCampaignCreatorInsights", enabled: false, rollout: "none", description: "Let a learning-pool creator see privacy-protected aggregate unique detail-page opens from signed-in people: learner versus verified-partner mix and only platform-approved learning-track segments. It never reveals a viewer, profile, title, employer, school, free-text background, IP address or user agent. Global rollout only: listed, user and role controls are ignored. Counts appear only after a minimum sample, settle after a short delay, and are rounded down to five-person bands.", updated_by: null, updated_at: SEED_TIME, label: "Private campaign reach", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: null },
    // 254. Ships OFF (`rollout: "none"`); signed-in audiences an explicit
    // false, visitors inherit, and a CHILD of `enableReferralDeepLinks` so no
    // name appears for a link the product no longer honours.
    { key: "enableReferralInviterName", enabled: false, rollout: "none", description: "A signed-out visitor who arrived through a referral link sees who invited them, by first name only, with one link to sign in or join. Never a surname, username, email or phone, and nothing at all for an unknown code or a suspended or departing account. Showing a name reveals that a code exists, which claiming a referral never does. Needs referral deep links on. Signed-in people never see it.", updated_by: null, updated_at: SEED_TIME, label: "Name the person who shared a referral link", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true, parent_key: "enableReferralDeepLinks" },
    { key: "enableChangeRequestLink", enabled: false, rollout: "none", description: "On a class's manage page and a learning pool's page, its own partner or creator sees \"Need to change something you can't edit here?\" — a link to the support form pre-filled with which class or pool it is about. Uses the existing support queue; adds no admin queue and no new authority.", updated_by: null, updated_at: SEED_TIME, label: "Ask support for a change you cannot make", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: null },
    { key: "enableQuickMatch", enabled: false, rollout: "none", description: "Turn a learner's explicit current need into a finite explainable match set with a pool fallback.", updated_by: null, updated_at: SEED_TIME, label: "Quick Match", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableInstantPartnerAvailability", enabled: false, rollout: "none", description: "Allow a verified Learning Partner to opt into a temporary available-now presence window.", updated_by: null, updated_at: SEED_TIME, label: "Learning Partner available now", category: "delivery", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableAvailabilityQueue", enabled: false, rollout: "none", description: "Allow a learner to ask for an in-app notification when a specific opted-in Learning Partner becomes available.", updated_by: null, updated_at: SEED_TIME, label: "Notify me when available", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableSharedSessionScratchpad", enabled: false, rollout: "none", description: "Versioned collaborative notes for enrolled learners and assigned Learning Partners during an active class.", updated_by: null, updated_at: SEED_TIME, label: "Shared session scratchpad", category: "learning", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableSessionActionPlans", enabled: false, rollout: "none", description: "Learning Partner-authored follow-up tasks that each learner can track without changing attendance or money state.", updated_by: null, updated_at: SEED_TIME, label: "Post-session action plans", category: "learning", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    /**
     * 177 declares these; 178 is what makes `enableRuntimeBranding` actually
     * OFF. `rollout: "none"` is the kill switch — writing `enabled: false`
     * with `rollout: "all"` is what shipped the flag ON in the first place,
     * because `enabled` is derived from `rollout` by a trigger and the
     * `false` is discarded.
     *
     * All three audiences are an explicit `false`, not `null`: `null` inherits
     * the master, so switching branding on would otherwise reach every
     * visitor at once, on every page in the product.
     */
    { key: "enableRuntimeBranding", enabled: false, rollout: "none", description: "Let an admin change the product name, slogan, logo and palette without a deploy. OFF uses the compiled defaults.", updated_by: null, updated_at: SEED_TIME, label: "Runtime brand and theme", category: "operations", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    // `is_connected: false` — nothing reads this yet. Currency is hardcoded
    // INR in the payment seam, so the flag is a guardrail over an unbuilt
    // feature. It flips to true in the same change that gives it a reader;
    // `verify:flags` fails the build if it claims otherwise.
    /**
     * 179. OFF at launch BY DESIGN, not by omission: a shared login is cheap
     * word-of-mouth, and sharing cannot inflate attendance or forge a
     * certificate (presence is one row per `(session, user)` and credits only
     * the gap since the last beat by any device). What it costs is seat
     * economics, which is a commercial trade — hence a flag, not a fix.
     */
    { key: "enableSingleDeviceLiveJoin", enabled: false, rollout: "none", description: "Refuse a second simultaneous device for the same learner in the same live class. Mentors are exempt; a device unseen for 90 seconds is taken over rather than locking out a paying learner.", updated_by: null, updated_at: SEED_TIME, label: "One device per learner in a live class", category: "trust", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    /**
     * 184. OFF, and `rollout: "none"` is what makes it off — `enabled` is
     * derived by `sync_flag_rollout` and writing it is discarded (125/178).
     *
     * The three audiences are explicit `false` rather than `null` because
     * `null` inherits the master: turning photographs on to try them would
     * otherwise reach every learner, mentor and signed-out visitor at once,
     * with a review queue nobody is watching yet.
     */
    { key: "enableProfilePhotos", enabled: false, rollout: "none", description: "Let people upload a profile photograph, reviewed before it appears. A photograph never implies verification - the lettermark stays a permanent, equally valid choice.", updated_by: null, updated_at: SEED_TIME, label: "Profile photographs", category: "trust", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableInternationalPayments", enabled: false, rollout: "none", description: "Show prices in a visitor's currency and accept non-INR payment. Requires Razorpay International Payments activation and export-of-service tax handling before it can be switched on.", updated_by: null, updated_at: SEED_TIME, label: "International payments", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: false },
    /*
     * 196 — the wider-network search resolvers. `is_connected: false`
     * because nothing reads them yet, which is what keeps `verify:flags`
     * honest. `seed.test.ts` requires every flag the migrations declare to
     * exist here too, or toggling it in dev would 404 — which is how it
     * caught these three being added to Postgres and the CSV but not to
     * this list.
     */
    { key: "enableWiderNetworkResults", enabled: true, rollout: "all", description: "Show evidence-backed people, organisations and communities found in permitted public sources alongside LearnRelay results. Each is labelled an external public result and is never presented as a member. Planned, not built.", updated_by: null, updated_at: SEED_TIME, label: "Wider network results in search", category: "growth", risk_level: "high", lifecycle: "beta", learner_enabled: true, mentor_enabled: true, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableDeepFind", enabled: false, rollout: "none", description: "When LearnRelay and the existing index cannot answer a search, run a wider query-driven lookup against sources that permit it, and keep only what that query needed under explicit retention rules. Query-scoped on purpose: no pre-built profile of anyone. Planned, not built.", updated_by: null, updated_at: SEED_TIME, label: "Deep Find - query-scoped public discovery", category: "growth", risk_level: "high", lifecycle: "planned", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: false },
    { key: "enableExternalResultInvites", enabled: false, rollout: "none", description: "Allow a LearnRelay member to invite a person discovered in public sources, through an approved channel and never by contact details harvested from an unrelated source. A separate switch from discovery because finding somebody and contacting them are different permissions. Planned, not built.", updated_by: null, updated_at: SEED_TIME, label: "Inviting an external result", category: "trust", risk_level: "high", lifecycle: "planned", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: false },
    // 214. Ships off: `rollout: "none"` is the switch, and all three
    // audiences are explicit because null inherits the master and this
    // feature is read by signed-out visitors.
    { key: "enablePoolFaq", enabled: false, rollout: "none", description: "Let the pool organiser and the accepted Learning Partner publish up to 15 questions and answers on a pool or class, readable by people deciding whether to join, including signed-out visitors. Refund, schedule, who-is-teaching and certificate answers are generated by the platform and cannot be edited.", updated_by: null, updated_at: SEED_TIME, label: "Questions answered before joining", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    // 228. Ships off: `rollout: "none"` is the switch, and all three audiences
    // are explicit because null inherits the master and the visit beacon is
    // reached by signed-out visitors.
    { key: "enablePromoteChannels", enabled: false, rollout: "none", description: "Show a pool's organiser staff-curated public places for its track and language, how to join each through its own process, a post to copy in the pool's language and a private record of where they asked, joined and posted. Links only: nothing is posted, scraped or imported, and no outside account is connected.", updated_by: null, updated_at: SEED_TIME, label: "Promote a pool in public places", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    // 229. Ships off: `rollout: "none"` is the switch. The audiences are
    // explicit and PRE-STAGED — learners and partners the moment the master
    // goes on, signed-out visitors never — so it is one on/off switch.
    { key: "enableInAppCalls", enabled: false, rollout: "none", description: "Let a learner and the partner of a class they share call each other inside the app, so neither phone number is ever shown. Free peer-to-peer audio with public STUN. A TURN relay is optional and absent by default, so some network pairs cannot connect. The other person must have the app open - there is no push. Calls are never recorded. Partners must also switch calls on for themselves.", updated_by: null, updated_at: SEED_TIME, label: "In-app voice calls", category: "delivery", risk_level: "high", lifecycle: "beta", learner_enabled: true, mentor_enabled: true, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    // 232. Ships off: `rollout: "none"` is the switch. `learner_enabled: null`
    // FOLLOWS the master, so learners get the bar the moment it goes on;
    // partners and signed-out visitors are an explicit `false`. The root
    // layout also requires a signed-in learner (`showMobileBottomNav`).
    { key: "enableMobileBottomNav", enabled: true, rollout: "all", description: "Signed-in learners on phones get one navigation: a bar fixed to the bottom of the screen with Home, Discover, Search, Your learning and More (every other link, and sign out). The header menu is not shown to them on phones. Hidden from 640px wide up, while a text field has focus, on live classes, checkout and exams, and for partners, staff and signed-out visitors.", updated_by: null, updated_at: SEED_TIME, label: "Mobile bottom navigation", category: "growth", risk_level: "low", lifecycle: "beta", learner_enabled: null, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    // 237. Ships off: `rollout: "none"`, every audience explicit `false`, and
    // a CHILD of `enablePromoteChannels` — Promote off suppresses it.
    { key: "enablePromoteChannelConnections", enabled: false, rollout: "none", description: "Let a pool's organiser connect a channel they run with their own credential (Telegram: a bot token) and post the pool's announcement there. The credential is checked with the platform, kept in Supabase Vault or the server's encrypted store, never shown again, and deleted on disconnect. Needs Promote on. Other platforms are listed as not available yet.", updated_by: null, updated_at: SEED_TIME, label: "Connect your own channel to share a pool", category: "growth", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: "enablePromoteChannels" },
    // 246. Ships off the same way, and is also a child of `enablePromoteChannels`.
    { key: "enablePromoteInsights", enabled: false, rollout: "none", description: "Show a pool's organiser how well each Promote place fits the pool — topics, language, recent activity, posting rules on links, size and results on similar pools, every point explained — and what each place delivered: visits, joins with every place touched on the way, payments, refunds, attendance, completion, repeat buyers and partners who applied. Staff record the facts about each place. Needs Promote on.", updated_by: null, updated_at: SEED_TIME, label: "Promote insights: how well each place fits and what it delivered", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: "enablePromoteChannels" },
    // 235. Ships off: `rollout: "none"` is the switch, and all three
    // audiences are explicit because null inherits the master. Signed-out
    // visitors never see it; staff resolve through the master.
    { key: "enableCampaignDemandSignals", enabled: false, rollout: "none", description: "Show a pool's organiser public posts by potential learners on other platforms, in any language, that ask for what the pool offers - matched by a curated multilingual vocabulary, with the reasons and a View original link. Posts are pasted, imported by staff or brought in through an official API; nothing is scraped, nobody is contacted by the platform, and no poster's name, handle, phone or email is stored. Signals are deleted after 90 days.", updated_by: null, updated_at: SEED_TIME, label: "People asking for a pool, from other platforms", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    // 265. Ships off: `rollout: "none"` is the switch. Read PLATFORM-WIDE
    // (src/lib/campaigns/partnerChoice.ts and `pool_partner_choice_on()`),
    // because a pool has two sides, so the audiences are an explicit `false`
    // that does not apply — 241's model.
    { key: "enablePoolPartnerChoice", enabled: false, rollout: "none", description: "The person who started a learning pool chooses who teaches it. Verified partners offer to teach an open pool with their plan, the creator can invite a partner by username, and the creator picks one offer - which locks the price exactly as accepting does. Off, the first verified partner to accept takes the pool, as before. Read for the whole platform, because a pool has two sides: the audience switches do not apply.", updated_by: null, updated_at: SEED_TIME, label: "The pool's creator chooses its partner", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableCampaignOwnershipTransfer", enabled: false, rollout: "none", description: "Allow audited campaign ownership and teaching-lead transfer before delivery starts.", updated_by: null, updated_at: SEED_TIME, label: "Campaign ownership transfer", category: "learning", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableCampaignMentorReplacement", enabled: false, rollout: "none", description: "Allow controlled mentor replacement requests before a class starts.", updated_by: null, updated_at: SEED_TIME, label: "Campaign mentor replacement", category: "learning", risk_level: "high", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    { key: "enableCampaignExtensions", enabled: false, rollout: "none", description: "Allow eligible campaign owners to extend an unfilled campaign within admin limits.", updated_by: null, updated_at: SEED_TIME, label: "Campaign extensions", category: "learning", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: true, is_connected: true },
    // 241. Three switches, all shipping off (`rollout: "none"`), audiences an
    // explicit `false`: src/lib/ai/flags.ts reads them PLATFORM-WIDE, as the
    // sweeps read a flag, so audiences do not apply. The two children are
    // suppressed whenever the master is off.
    { key: "enableAiUnderstanding", enabled: false, rollout: "none", description: "Let the product understand free-form text in any language - a post on another platform, a search that shares no word with the class it should find - through free AI providers: Gemini's free tier, then Groq, then OpenRouter free models. Only scrubbed public text is sent, never a phone number, email or handle, and a daily call budget caps use. Every caller keeps its own vocabulary-driven path, so off changes answers back to the database vocabulary and never breaks a page. Read platform-wide, so the audience switches do not apply.", updated_by: null, updated_at: SEED_TIME, label: "AI understanding (free providers)", category: "operations", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true },
    { key: "enableAiSearchUnderstanding", enabled: false, rollout: "none", description: "Let search ask the AI layer for the concepts and terms behind a query, so a class that shares no word with it can still be found. Needs AI understanding on. Off, search uses its own vocabulary only.", updated_by: null, updated_at: SEED_TIME, label: "AI understanding for search", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: "enableAiUnderstanding" },
    { key: "enableAiDemandUnderstanding", enabled: false, rollout: "none", description: "Let demand signals ask the AI layer what a post from another platform is about, whether it asks for help, and how well it fits a pool. Needs AI understanding on. Off, demand signals use the curated vocabulary only.", updated_by: null, updated_at: SEED_TIME, label: "AI understanding for demand signals", category: "growth", risk_level: "medium", lifecycle: "beta", learner_enabled: false, mentor_enabled: false, anonymous_enabled: false, is_guardrail: false, is_connected: true, parent_key: "enableAiUnderstanding" },
    // 266. Ships OFF (rollout none). Audiences NULL on purpose — the master
    // decides, because the database gate resolves a partner whose stored role
    // is `learner` through learner_enabled; see the migration's section 1.
    { key: "enablePaymentStageAuthoring", enabled: false, rollout: "none", description: "A partner declares the payment stages of their own class from its manage page: add, rename, reorder and remove a stage, and say which part it covers. Each stage releases its share of the partner's payment after its review window. Frozen once the class begins; once a learner has paid, stages can be added but not renamed, moved or removed. Off, the stages a class already has are shown and can be marked delivered as before.", updated_by: null, updated_at: SEED_TIME, label: "Partners set their own payment stages", category: "money", risk_level: "medium", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true },
    // 279. Ships ON (rollout all) on purpose: OFF would stop every optional
    // notification the product sends today. Audiences NULL so one switch
    // decides for everyone. Read by notify() before any row is claimed.
    { key: "enableOptionalNotifications", enabled: true, rollout: "all", description: "Switching this off stops every optional (non-transactional) notification for everyone: suggestions, offers and updates from people they follow, whatever their own settings say. Transactional notices (payments, refunds, schedule changes, security, and anything the code marks transactional) are never affected. On, each person decides in their own notification settings.", updated_by: null, updated_at: SEED_TIME, label: "Optional notifications", category: "support", risk_level: "medium", lifecycle: "active", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true },
    // 284. Ships OFF (rollout none) = the marketplace model. Audiences NULL on
    // purpose: a business model is one platform fact, read PLATFORM-WIDE by
    // getBusinessModel() in src/lib/config/flags.ts and by the invoice stamp.
    { key: "enableSellerModel", enabled: false, rollout: "none", description: "Off: the marketplace model. The partner sells each class and a licensed payment aggregator collects on their behalf and splits the payment. On: the platform sells the class, learners pay the platform, and the platform pays the partner after the class. Changes who invoices name as the seller, the contract clause in the Terms and the partner payout explanation. Every invoice keeps the model it was issued under. Read for the whole platform: audiences and per-person overrides do not apply. Turn on only once the merchant account and partner payouts are ready.", updated_by: null, updated_at: SEED_TIME, label: "Seller model for paid classes", category: "money", risk_level: "high", lifecycle: "beta", learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, is_guardrail: false, is_connected: true },
    /*
     * ⚠️  LEADOPS HAS NO FLAG ROW HERE, AND MUST NOT ACQUIRE ONE.
     *
     *     It lives at /sales, outside the product: no feature flag, no
     *     role, no admin scope. It is gated on the `SALES_LOGIN_*`
     *     credential, and an unset credential means the page 404s, so
     *     the module ships reachable by nobody. The only runtime switch
     *     is per source — `lead_sources.enabled`, default false — which
     *     is where a runaway connector is actually stopped.
     */
  ],
  referral_settings: [
    { id: 1, reward_paise: 5000, max_rewards_per_user: 10, updated_at: SEED_TIME },
  ],
  // ⚠️  V17 C1. An EXPLICIT 0% default rather than an absent row. An empty
  //     table renders as a broken finance console; a visible 0% renders as
  //     a rate that exists and can be changed. Behaviour is identical.
  platform_fee_rates: [
    { id: "00000000-0000-4000-8000-0000000000fe", vertical_key: null, fee_bps: 0,
      effective_from: SEED_TIME, effective_to: null,
      note: "V17 initial: no commission while the product is free to operate.",
      set_by: null, created_at: SEED_TIME },
  ],
  platform_fee_rules: [
    { id: "00000000-0000-4000-8000-000000000134", name: "Prior mentor cancellation or no-show", priority: 400, enabled: true, fee_bps: 3000, session_id: null, mentor_id: null, vertical_key: null, min_amount_paise: null, max_amount_paise: null, min_series_index: null, max_series_index: null, min_series_occurrences: null, max_series_occurrences: null, mentor_incident_kind: "cancelled_or_no_show", min_mentor_incidents: 1, incident_lookback_days: null, effective_from: SEED_TIME, effective_to: null, note: "Risk override: at least one prior mentor-caused cancellation or protected no-show.", set_by: null, created_at: SEED_TIME },
    { id: "00000000-0000-4000-8000-000000000135", name: "Recurring series - first class", priority: 320, enabled: true, fee_bps: 2000, session_id: null, mentor_id: null, vertical_key: null, min_amount_paise: null, max_amount_paise: null, min_series_index: 1, max_series_index: 1, min_series_occurrences: 4, max_series_occurrences: null, mentor_incident_kind: null, min_mentor_incidents: null, incident_lookback_days: null, effective_from: SEED_TIME, effective_to: null, note: "For series with at least four classes: first occurrence.", set_by: null, created_at: SEED_TIME },
    { id: "00000000-0000-4000-8000-000000000136", name: "Recurring series - second class", priority: 310, enabled: true, fee_bps: 1000, session_id: null, mentor_id: null, vertical_key: null, min_amount_paise: null, max_amount_paise: null, min_series_index: 2, max_series_index: 2, min_series_occurrences: 4, max_series_occurrences: null, mentor_incident_kind: null, min_mentor_incidents: null, incident_lookback_days: null, effective_from: SEED_TIME, effective_to: null, note: "For series with at least four classes: second occurrence.", set_by: null, created_at: SEED_TIME },
    { id: "00000000-0000-4000-8000-000000000137", name: "Recurring series - later classes", priority: 300, enabled: true, fee_bps: 500, session_id: null, mentor_id: null, vertical_key: null, min_amount_paise: null, max_amount_paise: null, min_series_index: 3, max_series_index: null, min_series_occurrences: 4, max_series_occurrences: null, mentor_incident_kind: null, min_mentor_incidents: null, incident_lookback_days: null, effective_from: SEED_TIME, effective_to: null, note: "For series with at least four classes: third and later occurrences.", set_by: null, created_at: SEED_TIME },
    { id: "00000000-0000-4000-8000-000000000138", name: "Low-ticket session below Rs 500", priority: 200, enabled: true, fee_bps: 500, session_id: null, mentor_id: null, vertical_key: null, min_amount_paise: null, max_amount_paise: 50000, min_series_index: null, max_series_index: null, min_series_occurrences: null, max_series_occurrences: null, mentor_incident_kind: null, min_mentor_incidents: null, incident_lookback_days: null, effective_from: SEED_TIME, effective_to: null, note: "Low-ticket commission. Upper bound is exclusive: Rs 500 exactly does not match.", set_by: null, created_at: SEED_TIME },
  ],
  commitment_settings: [
    { id: 1, base_concurrent: 2, per_clean_delivery: 0.5, max_concurrent: 10, buffer_minutes: 30, updated_at: SEED_TIME },
  ],
  // ⚠️  `reverse_on_non_delivery` is true and, in Postgres, cannot be false
  //     — a CHECK constraint holds it. Mirrored as true here so offline dev
  //     cannot demonstrate behaviour the real database forbids.
  fee_refund_policy: [
    { id: 1, reverse_on_non_delivery: true, reverse_on_withdrawal: false, updated_by: null, updated_at: SEED_TIME },
  ],
  admin_email_domains: [{ domain: ADMIN_STAFF_DOMAIN, note: "mock seed", created_at: SEED_TIME }],
  profiles: [
    { id: LEARNER_ID, username: "ravi", full_name: "Ravi Learner", email: "learner@mock.local", phone: "+919000000001", phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "learner", is_internal: false, created_at: SEED_TIME, updated_at: SEED_TIME },
    { id: DUAL_ROLE_ID, username: "anita", full_name: "Anita Qualifier", email: "mentor@mock.local", phone: "+919000000002", phone_verified: true, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "learner", is_internal: false, created_at: SEED_TIME, updated_at: SEED_TIME },
    { id: ADMIN_ID, username: "pkumar", full_name: "Staff Admin", email: `admin@${ADMIN_STAFF_DOMAIN}`, phone: null, phone_verified: false, preferred_language: "en", timezone: "Asia/Kolkata", active_role: "admin", is_internal: true, created_at: SEED_TIME, updated_at: SEED_TIME },
  ],
  role_memberships: [
    { user_id: LEARNER_ID, role: "learner", status: "active", onboarded_at: SEED_TIME, granted_by: null, status_reason: null, created_at: SEED_TIME, updated_at: SEED_TIME },
    { user_id: DUAL_ROLE_ID, role: "learner", status: "active", onboarded_at: SEED_TIME, granted_by: null, status_reason: null, created_at: SEED_TIME, updated_at: SEED_TIME },
    { user_id: DUAL_ROLE_ID, role: "mentor", status: "active", onboarded_at: SEED_TIME, granted_by: ADMIN_ID, status_reason: "mock seed", created_at: SEED_TIME, updated_at: SEED_TIME },
    { user_id: ADMIN_ID, role: "admin", status: "active", onboarded_at: SEED_TIME, granted_by: null, status_reason: "mock seed", created_at: SEED_TIME, updated_at: SEED_TIME },
  ],
  learner_profiles: [
    { user_id: LEARNER_ID, education_stage: "graduate", background: null, goal: "Clear BPSC", created_at: SEED_TIME, updated_at: SEED_TIME, primary_vertical_key: "bpsc", current_level: 1, current_goal_code: "exam", institution_name: "Demo College", area_of_study: "General Studies", onboarding_completed_at: SEED_TIME },
    { user_id: DUAL_ROLE_ID, education_stage: "graduate", background: "QA engineer", goal: "Automation testing", created_at: SEED_TIME, updated_at: SEED_TIME, primary_vertical_key: "general", current_level: 2, current_goal_code: "skill", institution_name: null, area_of_study: "Software Testing", onboarding_completed_at: SEED_TIME },
  ],
  learner_interests: [
    { id: 1, user_id: LEARNER_ID, vertical_key: "bpsc", sub_vertical: null, priority: 0, created_at: SEED_TIME },
  ],
  mentor_profiles: [
    // ⚠️  rating_avg, rating_count, sessions_completed and learners_taught
    //     are DERIVED BY TRIGGER in Postgres (migration 014) and are never
    //     written by application code. The mock has no triggers, so the
    //     seed carries the values the trigger would produce from
    //     DEMO_RATINGS (5 and 4 stars) and the one completed session.
    //
    //     Left at zero, the flagship mentor persona showed "0 sessions, no
    //     rating" on her own public profile while two reviews sat in the
    //     dataset — which reads as a broken page rather than a seeded one.
    //
    //     4.5 is stored but NOT shown publicly: `get_public_mentor`
    //     withholds the average below 5 ratings, and 2 is below 5. That
    //     withholding is the behaviour worth demonstrating.
    { user_id: DUAL_ROLE_ID, verified_title: "BPSC 2024 Mains Qualifier", display_title: "BPSC 2024 Mains Qualifier", domain: "bpsc", bio: "Cleared BPSC mains in 2024. Happy to help with answer structure and time management.", demo_path: null, service_status: "selected_not_joined", payout_account_ref: null, kyc_status: "verified", rating_avg: 4.5, rating_count: 2, sessions_completed: 1, learners_taught: 2, abandonment_flags: 0, created_at: SEED_TIME, updated_at: SEED_TIME },
  ],
  admin_profiles: [
    // The four scopes from migration 023, replacing the legacy five-name
    // set. Every existing admin is migrated to the FULL set: they had
    // everything yesterday because nothing checked, and a migration that
    // silently locked the only admin out of half the product would be a
    // worse bug than the one it fixes. Narrowing is a deliberate act.
    { user_id: ADMIN_ID, granted_by: ADMIN_ID, granted_at: SEED_TIME, scopes: ["verification", "finance", "safety", "platform"], created_at: SEED_TIME },
  ],
  flag_audit: [],
  audit_log: [],
  notification_log: [],
  notification_preferences: [],
  notification_settings: [
    { id: 1, retention_days: 5, max_per_user: 5, updated_by: null, updated_at: SEED_TIME },
  ],
  campaigns: [],
  campaign_control_settings: [
    { id: 1, enabled: false, max_mentor_slots: 3, max_replacement_requests: 3,
      max_extensions: 2, extension_days: 14, updated_by: null, updated_at: SEED_TIME },
  ],
  campaign_control_transfers: [],
  campaign_control_offers: [],
  campaign_mentor_replacement_requests: [],
  campaign_members: [],
  campaign_invites: [],
  // 265. Empty: offers exist only once the switch is on and a partner offers.
  campaign_partner_offers: [],
  campaign_partner_invites: [],
  // 292. Empty on purpose: reach is truthful only after real signed-in card
  // opens, and no seed may pretend a creator has an audience.
  campaign_creator_view_events: [],
  campaign_waiting_resources: [],
  campaign_waiting_questions: [],
  campaign_waiting_votes: [],
  // 214. Empty on purpose: a seeded FAQ would put words in a persona's
  // mouth on a public page, and the feature ships behind a flag that is off.
  faq_entries: [],
  partner_live_availability: [],
  partner_availability_queue: [],
  verification_submissions: [],
  verification_documents: [],
  partner_onboarding_settings: [{ id: true, mode: "documents", updated_by: null, updated_at: SEED_TIME }],
  partner_checks: [],
  mentor_profile_links: [],
  mentor_publishing_restrictions: [],
  // Mirrors the migration's single seeded row: 2 ghosts AND below 80%
  // delivered. Both conditions, because a count alone punishes the
  // platform's most active mentors hardest.
  mentor_restriction_settings: [
    { id: true, min_ghosts: 2, max_reliability_bps: 8000, updated_by: null, updated_at: SEED_TIME },
  ],
  /**
   * Two verified partners on standby, so `replacement_candidates` has
   * something to return. Sanjay is verified in BPSC — the same track as
   * Anita's classes — which is what makes him a LEGAL substitute rather
   * than a downgrade nobody agreed to.
   */
  mentor_standby: [
    { user_id: MENTOR3_ID, vertical_key: "bpsc", min_notice_hours: 12, active: true, note: "Happy to cover BPSC at short notice.", created_at: SEED_TIME, updated_at: SEED_TIME },
    { user_id: MENTOR3_ID, vertical_key: "ssc", min_notice_hours: 24, active: true, note: null, created_at: SEED_TIME, updated_at: SEED_TIME },
  ],
  session_replacements: [],
  replacement_responses: [],
  phone_verifications: [],
  sessions: [],
  session_participants: [],
  session_ratings: [],
  session_reconfirmations: [],
  session_schedule_changes: [],
  session_waitlist: [],
  session_scratchpads: [],
  session_scratchpad_revisions: [],
  session_action_items: [],
  safety_reports: [],
  user_blocks: [],
  session_deliverables: [],
  session_materials: [],
  policy_versions: [
    {
      id: "00000000-0000-4000-8000-000000009001",
      kind: "privacy", version: "2026-08-01",
      summary:
        "We collect your name, email, phone and learning interests to run sessions. " +
        "Mentors additionally upload identity and credential documents, which are stored " +
        "privately, read only by a reviewer, and deleted after the retention period. " +
        "We never store bank account numbers, PAN or passwords. You can export or delete " +
        "your data at any time.",
      effective_at: SEED_TIME, created_at: SEED_TIME,
    },
  ],
  policy_acceptances: [],
  deletion_requests: [],
  // Money tables start empty; the demo dataset fills every state.
  payout_accounts: [],
  payout_onboarding_requests: [],
  payment_orders: [],
  payment_events: [],
  refunds: [],
  payouts: [],
  invoices: [],
  credit_notes: [],
  invoice_series: [],

  // One row, same as the singleton in migration 020.
  dispute_settings: [
    { id: true, window_hours: 72, majority_bps: 5000, escalate_after_hours: 168, updated_at: SEED_TIME },
  ],
  session_disputes: [],
  dispute_votes: [],
  chargebacks: [],
  recovery_cases: [],

  // Left null until the entity is actually registered. An invoice must
  // never print a placeholder GSTIN, so the absence is deliberate and the
  // invoice renderer has to cope with it.
  tax_identity: [
    { id: true, legal_name: null, gstin: null, address: null,
      place_of_supply_state_code: null, updated_at: SEED_TIME },
  ],
  // ⚠️  PLACEHOLDER RATES, mirroring migration 021. A chartered accountant
  //     must confirm every one of these before real money moves.
  tax_rates: [
    { id: "00000000-0000-4000-8000-00000000a001", kind: "gst", code: "999293",
      label: "GST on commercial training and coaching services", rate_bps: 1800,
      threshold_paise: null, effective_from: "2026-04-01", effective_to: null,
      note: "PLACEHOLDER - confirm rate and SAC with a CA. Inclusive of the displayed price.",
      created_at: SEED_TIME },
    { id: "00000000-0000-4000-8000-00000000a002", kind: "tds", code: "194J",
      label: "TDS on professional or technical services", rate_bps: 1000,
      threshold_paise: 3000000, effective_from: "2026-04-01", effective_to: null,
      note: "PLACEHOLDER - confirm section, rate and annual threshold with a CA.",
      created_at: SEED_TIME },
  ],
  tds_ledger: [],
  reconciliation_runs: [],
  reconciliation_discrepancies: [],

  // ── Refund tiers, mirroring migration 022 exactly ───────────────────
  //  non_delivery_bps is 10000 on every row and cannot be anything else:
  //  a CHECK constraint in Postgres, and the mock RPC refuses the same
  //  way with NON_DELIVERY_REFUND_IS_MANDATORY.
  refund_policies: [
    { id: "00000000-0000-4000-8000-00000000b001", tier: "flexible", label: "Flexible",
      description: "Full refund up to 48 hours before the session, half after that.",
      far_hours: 168, near_hours: 48,
      refund_bps_far: 10000, refund_bps_mid: 10000, refund_bps_near: 5000, refund_bps_no_show: 0,
      non_delivery_bps: 10000, version: 1, effective_from: "2026-04-01", effective_to: null,
      created_at: SEED_TIME },
    { id: "00000000-0000-4000-8000-00000000b002", tier: "standard", label: "Standard",
      description: "Full refund up to 7 days before, half up to 48 hours, none after that.",
      far_hours: 168, near_hours: 48,
      refund_bps_far: 10000, refund_bps_mid: 5000, refund_bps_near: 0, refund_bps_no_show: 0,
      non_delivery_bps: 10000, version: 1, effective_from: "2026-04-01", effective_to: null,
      created_at: SEED_TIME },
    { id: "00000000-0000-4000-8000-00000000b003", tier: "strict", label: "Strict",
      description: "Half refund up to 7 days before. Nothing after that.",
      far_hours: 168, near_hours: 48,
      refund_bps_far: 5000, refund_bps_mid: 0, refund_bps_near: 0, refund_bps_no_show: 0,
      non_delivery_bps: 10000, version: 1, effective_from: "2026-04-01", effective_to: null,
      created_at: SEED_TIME },
  ],
  refund_policy_settings: [
    { id: true, default_tier: "standard",
      allowed_tiers: ["flexible", "standard", "strict"], updated_at: SEED_TIME },
  ],
  user_policy_overrides: [],
  session_refund_policy: [],
  order_refund_policy: [],

  // Filled by the demo dataset; empty on a bare install.
  order_beneficiaries: [],
  payment_requests: [],
  account_recovery_requests: [],
  mentor_follows: [],
  mentor_credentials: [],
  mentor_topics: [],
  learner_topics: [],
  session_topics: [],

  // A handful of starter topics so the typeahead is not empty on a fresh
  // install. Anyone can add to this by typing.
  topics: [
    { slug: "answer-writing", label: "Answer writing", created_by: null, usage_count: 0, status: "active", merged_into: null, created_at: SEED_TIME },
    { slug: "essay-structure", label: "Essay structure", created_by: null, usage_count: 0, status: "active", merged_into: null, created_at: SEED_TIME },
    { slug: "time-management", label: "Time management", created_by: null, usage_count: 0, status: "active", merged_into: null, created_at: SEED_TIME },
    { slug: "current-affairs", label: "Current affairs", created_by: null, usage_count: 0, status: "active", merged_into: null, created_at: SEED_TIME },
    { slug: "interview-preparation", label: "Interview preparation", created_by: null, usage_count: 0, status: "active", merged_into: null, created_at: SEED_TIME },
    { slug: "optional-subject-choice", label: "Optional subject choice", created_by: null, usage_count: 0, status: "active", merged_into: null, created_at: SEED_TIME },
  ],

  // ── Admin scopes, mirroring migration 023 ───────────────────────────
  admin_scopes: [
    { scope: "verification", label: "Verification", description: "Review mentor submissions and profile links. Sees identity documents.", sort_order: 10 },
    { scope: "finance", label: "Finance", description: "Release payouts, issue refunds, resolve disputes and chargebacks, run reconciliation.", sort_order: 20 },
    { scope: "safety", label: "Safety", description: "Resolve safety reports, manage blocks and suspensions.", sort_order: 30 },
    { scope: "platform", label: "Platform", description: "Feature flags, verticals, and granting the admin role itself.", sort_order: 40 },
    // 215 added a `growth` scope for LeadOps and 217 removed it again:
    // LeadOps lives at /sales, outside the admin scope model entirely.
  ],

  // ── Phase D (migration 028) ──
  // Empty rather than absent. `SEED_DATA` is a total map over TABLES, so a
  // missing key is a compile error — which is the point: adding a table
  // without deciding what it starts with is the kind of omission that
  // otherwise surfaces as an undefined at runtime.
  session_questions: [],
  session_live_recordings: [],
  session_recording_grants: [],
  session_question_settings: [],
  question_votes: [],
  certificates: [],
  skill_credentials: [],
  skill_credential_revocations: [],
  referral_codes: [],
  referrals: [],
  session_recordings: [],
  session_recording_uploads: [],
  recording_caption_tracks: [],
  recording_playback_progress: [],
  recording_retention_settings: [{
    id: true, retention_days: 30, updated_by: null, updated_at: SEED_TIME,
  }],
  recording_storage_cleanup_jobs: [],
  recording_download_settings: [{
    id: true, default_price_paise: null, default_license: null, updated_by: null, updated_at: SEED_TIME,
  }],
  recording_download_offers: [],
  recording_download_orders: [],
  recording_download_grants: [],
  recording_download_gateway_events: [],
  session_co_mentors: [],
  // Two starter tiers so the shape is visible in Excel. Nothing reads them
  // yet — F19 is schema-only and STATUS.md says so.
  volume_tiers: [
    { id: "aaaaaaaa-0000-4000-8000-000000000001", min_learners: 5, discount_bps: 500, active: true, created_at: SEED_TIME },
    { id: "aaaaaaaa-0000-4000-8000-000000000002", min_learners: 10, discount_bps: 1000, active: true, created_at: SEED_TIME },
  ],

  // ── Live delivery (migration 029) ──
  // Populated by the demo dataset in seed-demo.ts, which is where the
  // live-session personas live. Empty here so the base seed stays "what a
  // fresh install needs" rather than "a demo".
  session_chapters: [],
  order_chapters: [],
  chapter_join_requests: [],
  chapter_request_items: [],
  session_external_deliveries: [],
  session_external_delivery_parts: [],
  live_rooms: [],
  live_room_open_leases: [],
  live_provider_participants: [],
  media_budget_settings: [{
    id: 1, monthly_budget_microusd: 3_000_000,
    video_microusd_per_minute: 2_000, audio_microusd_per_minute: 500,
    video_soft_limit_bps: 8_000, max_reserved_minutes_per_person: 480,
    updated_by: null, updated_at: SEED_TIME,
  }],
  media_usage_reservations: [],
  live_provider_usage_reservations: [],
  live_attendance: [],
  chat_settings: [],
  chat_messages: [],
  live_pulse: [],

  // ── Phase G / H / I (030–032) ──
  review_reports: [],
  identity_flags: [],
  session_price_state: [],
  tier_credits: [],
  topic_creator_state: [],
  topic_follows: [],
  session_series: [],
  series_enrolments: [],
  rate_limit_hits: [],
  feature_flag_user_overrides: [],
  advisory_requests: [],
  learning_circle_profiles: [],
  learning_circle_interests: [],
  partner_local_discovery_preferences: [],
  offline_consulting_requests: [],
  offline_consulting_attendees: [],
  learner_search_signals: [],
  pool_match_participants: [],
  pool_request_settings: [
    { id: 1, default_expiry_days: 30, allow_learner_override: true, updated_by: null, updated_at: SEED_TIME },
  ],
  milestone_auto_split_settings: [
    { id: 1, min_parts: 2, max_parts: 20, updated_by: null, updated_at: SEED_TIME },
  ],
  /**
   * 184. Empty, and it should stay empty.
   *
   * ⚠️  DO NOT SEED A PERSONA WITH AN APPROVED PHOTOGRAPH. Every screen that
   *     shows a person must be developed against the state almost everyone is
   *     in — no photograph — or the lettermark stops being designed and
   *     becomes the thing nobody looks at.
   */
  media_assets: [],
  /**
   * 188. 15 minutes, one seat of overage, only on classes of 8+.
   *
   * Mirrors the migration's defaults exactly — a mock that starts from
   * different numbers would make every reservation test agree with itself
   * and disagree with Postgres.
   */
  reservation_settings: [
    { id: 1, hold_minutes: 15, overage_seats: 1, overage_min_capacity: 8,
      updated_by: null, updated_at: SEED_TIME, pool_member_window_hours: 48 },
  ],
  // ── 111: mirrors the migration's starter set exactly ──
  search_synonyms: [
    { id: "17170001-0000-4000-8000-000000000001", term: "cv", canonical: "resume", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-000000000002", term: "biodata", canonical: "resume", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-000000000003", term: "interview prep", canonical: "mock interview", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-000000000004", term: "interview preparation", canonical: "mock interview", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-000000000005", term: "sample papers", canonical: "previous year papers", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-000000000006", term: "pyq", canonical: "previous year papers", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-000000000007", term: "pyqs", canonical: "previous year papers", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-000000000008", term: "gs", canonical: "general studies", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-000000000009", term: "sop", canonical: "statement of purpose", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
    { id: "17170001-0000-4000-8000-00000000000a", term: "ppt", canonical: "presentation", updated_by: null, updated_at: SEED_TIME, created_at: SEED_TIME },
  ],
  published_notes: [],
  note_votes: [],
  note_comments: [],
  mentor_skill_endorsements: [],
  assessment_templates: [],
  assessment_questions: [],
  assessment_answer_keys: [],
  assessment_runs: [],
  assessment_assignments: [],
  assessment_attempts: [],
  assessment_attempt_signals: [],
  assessment_share_links: [],
  assessment_share_redemptions: [],
  learner_credential_profiles: [],
  learner_credentials: [],
  learner_credential_endorsements: [],
  learner_digilocker_requests: [],
  learner_profile_links: [],
  /**
   * ── 215: LeadOps ──────────────────────────────────────────────────
   *
   * Three leads, one source, and one of them has asked to be left alone.
   * The suppressed row is the important one: it carries a `lead_scores`
   * row of 0 with a single reason, so the board demonstrably cannot show
   * a stale high score next to "do not contact". On Postgres that is a
   * trigger; here it is a fixture, which is exactly why the rule is
   * asserted by the migration probe and not by the mock.
   *
   * ⚠️  NO FOREIGN PERSON IDS. `owner_user_id`, `actor_user_id` and
   *     `created_by` are all null. A fixture that names a person who
   *     exists in no other fixture is invisible on a driver with no
   *     foreign keys and fails the moment it reaches real Postgres —
   *     `role_memberships.csv` already taught that lesson.
   */
  lead_sources: [
    {
      id: "1ead0000-0000-4000-8000-000000000001",
      platform: "youtube", connector: "youtube_comments", auth_mode: "public_api",
      label: "BPSC strategy videos", persona_hint: "learner", enabled: true,
      config: { videoIds: ["DEMO_VIDEO_ID"] }, secret_ref: "YOUTUBE_API_KEY",
      authorisation_note: "Public comments on our own channel, read through the YouTube Data API under its published terms.",
      retention_days: 180, cursor_token: null,
      last_run_at: SEED_TIME, last_success_at: SEED_TIME, last_error: null,
      created_by: null, created_at: SEED_TIME, updated_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000002",
      platform: "reddit", connector: "reddit_search", auth_mode: "oauth",
      label: "Exam and mentoring threads", persona_hint: "mentor", enabled: true,
      config: { subreddit: "developersIndia", query: "mentor OR tutor OR coaching" },
      secret_ref: "REDDIT_BEARER_TOKEN",
      authorisation_note: "Authorised OAuth application against the public Reddit API, within its published rate limits.",
      retention_days: 180, cursor_token: null,
      last_run_at: SEED_TIME, last_success_at: SEED_TIME, last_error: null,
      created_by: null, created_at: SEED_TIME, updated_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000003",
      platform: "telegram", connector: "telegram_bot", auth_mode: "webhook",
      label: "BPSC study group bot", persona_hint: "learner", enabled: true,
      config: { chatTitle: "BPSC 2026 study group" }, secret_ref: "TELEGRAM_BOT_SECRET",
      authorisation_note: "Our bot was added to the group by its own administrator and receives only what the Bot API delivers to it.",
      retention_days: 90, cursor_token: null,
      last_run_at: SEED_TIME, last_success_at: SEED_TIME, last_error: null,
      created_by: null, created_at: SEED_TIME, updated_at: SEED_TIME,
    },
    {
      // Disabled on purpose: the board has to show what a configured but
      // un-approved source looks like, and the run picker has to refuse
      // it. A fixture where everything is switched on proves nothing.
      id: "1ead0000-0000-4000-8000-000000000004",
      platform: "import", connector: "authorized_export", auth_mode: "authorized_export",
      label: "Partner event attendee list", persona_hint: "institution", enabled: false,
      config: {}, secret_ref: null,
      authorisation_note: "CSV exported by the event organiser, who collected attendee consent to be contacted by named partners.",
      retention_days: 365, cursor_token: null,
      last_run_at: null, last_success_at: null, last_error: null,
      created_by: null, created_at: SEED_TIME, updated_at: SEED_TIME,
    },
  ],
  crm_leads: [
    {
      id: "1ead0000-0000-4000-8000-000000000101",
      display_name: "Anand Mishra",
      // Two platforms, one human — collapsed on a shared email, which is
      // the only thing allowed to do that. See the 215 header.
      platforms: ["youtube", "reddit"],
      dedupe_key: "email:anand.mishra@example.org",
      persona: "recruiter", stage: "contactable",
      owner_user_id: null, retention_basis: "public_business_signal",
      retention_until: "2026-06-30T00:00:00.000Z", last_contacted_at: null,
      suppressed: false, suppressed_at: null, suppression_reason: null, suppression_source: null,
      positive_engagement: 0, first_seen_at: SEED_TIME, last_seen_at: SEED_TIME,
      created_at: SEED_TIME, updated_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000102",
      display_name: "Kavita Singh", platforms: ["youtube"], dedupe_key: null,
      persona: "mentor", stage: "new",
      owner_user_id: null, retention_basis: "public_business_signal",
      retention_until: "2026-06-30T00:00:00.000Z", last_contacted_at: null,
      suppressed: false, suppressed_at: null, suppression_reason: null, suppression_source: null,
      positive_engagement: 0, first_seen_at: SEED_TIME, last_seen_at: SEED_TIME,
      created_at: SEED_TIME, updated_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000103",
      display_name: "Ramesh Yadav", platforms: ["telegram"], dedupe_key: null,
      persona: "learner", stage: "suppressed",
      owner_user_id: null, retention_basis: "inbound_enquiry",
      retention_until: "2026-06-30T00:00:00.000Z", last_contacted_at: SEED_TIME,
      suppressed: true, suppressed_at: SEED_TIME,
      suppression_reason: "Asked on the call not to be contacted again.",
      suppression_source: "said_so_on_a_call",
      positive_engagement: 0, first_seen_at: SEED_TIME, last_seen_at: SEED_TIME,
      created_at: SEED_TIME, updated_at: SEED_TIME,
    },
  ],
  lead_identities: [
    {
      id: "1ead0000-0000-4000-8000-000000000601",
      lead_id: "1ead0000-0000-4000-8000-000000000101", platform: "youtube",
      identity_key: "seed-youtube-anandmishra-000001", handle: "anandmishra",
      profile_url: "https://www.youtube.com/@anandmishra",
      first_seen_at: SEED_TIME, last_seen_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000602",
      lead_id: "1ead0000-0000-4000-8000-000000000101", platform: "reddit",
      identity_key: "seed-reddit-anandm-000001", handle: "anand_m",
      profile_url: "https://www.reddit.com/user/anand_m/",
      first_seen_at: SEED_TIME, last_seen_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000603",
      lead_id: "1ead0000-0000-4000-8000-000000000102", platform: "youtube",
      identity_key: "seed-youtube-kavitasingh-000002", handle: "kavitasingh",
      profile_url: "https://www.youtube.com/@kavitasingh",
      first_seen_at: SEED_TIME, last_seen_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000604",
      lead_id: "1ead0000-0000-4000-8000-000000000103", platform: "telegram",
      identity_key: "seed-telegram-rameshyadav-000003", handle: "@rameshyadav",
      profile_url: "https://t.me/rameshyadav",
      first_seen_at: SEED_TIME, last_seen_at: SEED_TIME,
    },
  ],
  lead_contacts: [
    {
      id: "1ead0000-0000-4000-8000-000000000201",
      lead_id: "1ead0000-0000-4000-8000-000000000101",
      kind: "email", value: "anand.mishra@example.org",
      consent_basis: "they_told_us", public_or_consented: true,
      dedupe_key: "email:anand.mishra@example.org",
      source_url: null, verified_at: null, last_used_at: null, created_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000202",
      lead_id: "1ead0000-0000-4000-8000-000000000102",
      kind: "profile", value: "https://www.youtube.com/@kavitasingh",
      consent_basis: "public_profile", public_or_consented: true, dedupe_key: null,
      source_url: "https://www.youtube.com/@kavitasingh", verified_at: null,
      last_used_at: null, created_at: SEED_TIME,
    },
  ],
  lead_activities: [
    {
      id: "1ead0000-0000-4000-8000-000000000301",
      signal_key: "seed-signal-000001",
      lead_id: "1ead0000-0000-4000-8000-000000000101",
      source_id: "1ead0000-0000-4000-8000-000000000001",
      run_id: "1ead0000-0000-4000-8000-000000000501",
      platform: "youtube", observed_at: SEED_TIME,
      text_excerpt: "Hiring a BPSC coach for our institute. Looking for a mentor to run a weekend batch.",
      source_url: "https://www.youtube.com/watch?v=DEMO_VIDEO_ID", metadata: {},
      created_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000302",
      signal_key: "seed-signal-000002",
      lead_id: "1ead0000-0000-4000-8000-000000000101",
      source_id: "1ead0000-0000-4000-8000-000000000002",
      run_id: "1ead0000-0000-4000-8000-000000000501",
      platform: "reddit", observed_at: SEED_TIME,
      text_excerpt: "Same role, posted again on another board. Email is in my profile.",
      source_url: "https://www.reddit.com/r/developersIndia/", metadata: {},
      created_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000303",
      signal_key: "seed-signal-000003",
      lead_id: "1ead0000-0000-4000-8000-000000000102",
      source_id: "1ead0000-0000-4000-8000-000000000001",
      run_id: "1ead0000-0000-4000-8000-000000000501",
      platform: "youtube", observed_at: SEED_TIME,
      text_excerpt: "I cleared BPSC last year and am available to teach a small batch on weekends.",
      source_url: "https://www.youtube.com/watch?v=DEMO_VIDEO_ID", metadata: {},
      created_at: SEED_TIME,
    },
    {
      id: "1ead0000-0000-4000-8000-000000000304",
      signal_key: "seed-signal-000004",
      lead_id: "1ead0000-0000-4000-8000-000000000103",
      source_id: "1ead0000-0000-4000-8000-000000000003",
      run_id: "1ead0000-0000-4000-8000-000000000501",
      platform: "telegram", observed_at: SEED_TIME,
      text_excerpt: "How do I learn the optional paper syllabus?",
      source_url: null, metadata: {},
      created_at: SEED_TIME,
    },
  ],
  lead_interests: [
    {
      lead_id: "1ead0000-0000-4000-8000-000000000101", domain: "government-exams",
      confidence: 0.81, evidence: ["bpsc", "prelims"],
      first_observed_at: SEED_TIME, last_observed_at: SEED_TIME,
    },
    {
      lead_id: "1ead0000-0000-4000-8000-000000000102", domain: "government-exams",
      confidence: 0.69, evidence: ["bpsc"],
      first_observed_at: SEED_TIME, last_observed_at: SEED_TIME,
    },
    {
      lead_id: "1ead0000-0000-4000-8000-000000000103", domain: "government-exams",
      confidence: 0.57, evidence: ["syllabus"],
      first_observed_at: SEED_TIME, last_observed_at: SEED_TIME,
    },
  ],
  lead_scores: [
    {
      lead_id: "1ead0000-0000-4000-8000-000000000101", score: 78, band: "high",
      model_version: "leadops-v1",
      reasons: [
        { key: "explicitIntent", label: "Said what they want", value: 1, weight: 24, contribution: 24, detail: "Asked for a mentor in as many words." },
        { key: "recency", label: "Asked recently", value: 1, weight: 22, contribution: 22, detail: "Seen within the last 2 days." },
        { key: "domainMatch", label: "Fits a track we teach", value: 0.81, weight: 16, contribution: 13, detail: "government-exams" },
        { key: "contactRoute", label: "Reachable with consent", value: 0.55, weight: 10, contribution: 6, detail: "Public profile only." },
        { key: "sourceConfidence", label: "Source we trust", value: 0.75, weight: 8, contribution: 6, detail: "public_api" },
        { key: "repeatActivity", label: "Came back", value: 0.25, weight: 14, contribution: 4, detail: "1 signal in 30 days." },
        { key: "priorEngagement", label: "Responded before", value: 0, weight: 6, contribution: 0, detail: "No outreach yet." },
      ],
      scored_at: SEED_TIME,
    },
    {
      lead_id: "1ead0000-0000-4000-8000-000000000102", score: 52, band: "medium",
      model_version: "leadops-v1",
      reasons: [
        { key: "explicitIntent", label: "Said what they want", value: 1, weight: 24, contribution: 24, detail: "Offered to teach in as many words." },
        { key: "recency", label: "Asked recently", value: 0.6, weight: 22, contribution: 13, detail: "Seen within the last 30 days." },
        { key: "domainMatch", label: "Fits a track we teach", value: 0.69, weight: 16, contribution: 11, detail: "government-exams" },
        { key: "contactRoute", label: "Reachable with consent", value: 0.55, weight: 10, contribution: 6, detail: "Public profile only." },
        { key: "sourceConfidence", label: "Source we trust", value: 0.75, weight: 8, contribution: 6, detail: "public_api" },
        { key: "repeatActivity", label: "Came back", value: 0, weight: 14, contribution: 0, detail: "1 signal in 30 days." },
        { key: "priorEngagement", label: "Responded before", value: 0, weight: 6, contribution: 0, detail: "No outreach yet." },
      ],
      scored_at: SEED_TIME,
    },
    {
      lead_id: "1ead0000-0000-4000-8000-000000000103", score: 0, band: "low",
      model_version: "leadops-v1",
      reasons: [
        { key: "suppressed", label: "Asked not to be contacted", value: 0, weight: 0, contribution: 0, detail: "Every other component is ignored while this is true." },
      ],
      scored_at: SEED_TIME,
    },
  ],
  lead_outreach: [
    {
      id: "1ead0000-0000-4000-8000-000000000401",
      lead_id: "1ead0000-0000-4000-8000-000000000103",
      actor_user_id: null, channel: "call", direction: "outbound",
      outcome: "do_not_contact", started_at: SEED_TIME, ended_at: SEED_TIME,
      notes: "Asked not to be contacted again. Suppressed on the call.",
      next_action_at: null, recording_url: null, recording_consent_at: null,
      created_at: SEED_TIME,
    },
  ],
  lead_ingestion_runs: [
    {
      id: "1ead0000-0000-4000-8000-000000000501",
      source_ids: [
        "1ead0000-0000-4000-8000-000000000001",
        "1ead0000-0000-4000-8000-000000000002",
        "1ead0000-0000-4000-8000-000000000003",
      ],
      platforms: ["youtube", "reddit", "telegram"],
      target_persona: "recruiter",
      started_at: SEED_TIME, claimed_at: SEED_TIME, finished_at: SEED_TIME,
      status: "success", attempts: 1,
      // 218. Null, not a name: this fixture predates per-operator
      // credentials and inventing one would make the demo look like it
      // has an audit trail it did not have.
      requested_by_label: null, lock_token: null,
      inserted_count: 4, skipped_count: 0, merged_count: 1, error: null,
      started_by: null,
    },
  ],
  // 228. Empty: the catalog is staff-curated and prod never has seed rows.
  promotion_channels: [],
  promotion_my_channels: [],
  promotion_campaign_settings: [],
  promotion_progress: [],
  promotion_visits: [],
  // 246. No facts until staff check a place; one settings row, 246's defaults.
  promotion_place_facts: [],
  promotion_place_topics: [],
  promotion_insight_settings: [
    {
      id: true, stale_after_days: 90, stale_penalty: 25, unknown_activity_penalty: 5, min_sample_visits: 20,
      prior_visits: 10, history_boost_cap: 10, full_boost_rate_bp: 1000, size_points_max: 5,
      repeat_value_min_people: 3, updated_by: null, updated_at: SEED_TIME,
    },
  ],
  // 237. The copy is DATA (owner directive): these rows mirror the seed in
  // migration 237 and are edited at runtime through the audited console.
  promotion_connection_platforms: [
    {
      platform: "telegram", label: "Telegram channel",
      description: "Post a pool's announcement to a Telegram channel or group you run, through a bot you created. You paste the bot's token once. It is stored encrypted and never shown again, to you or to anyone else.",
      credential_label: "Bot token", target_label: "Channel or group",
      help_text: "1. In Telegram, open @BotFather and send /newbot. It replies with your bot's token.\n2. Add the bot to your channel as an administrator that may post messages.\n3. Paste the token here with the channel's @name, or its numeric id for a private channel.\nDisconnecting deletes the stored token. To stop the bot everywhere, also revoke the token in @BotFather.",
      share_templates: { en: "{{title}}\n\nA small group is forming to learn this together. {{price}} per person, the same for everyone, and it only goes ahead once enough people join.\n\nDetails and how to join: {{url}}" },
      updated_by: null, updated_at: SEED_TIME,
    },
    {
      platform: "whatsapp_business", label: "WhatsApp Business",
      description: "Not available yet. Posting through WhatsApp needs an approved WhatsApp Business account and pre-approved message templates. Add your WhatsApp community as a link under Your own channels instead.",
      credential_label: "Access token", target_label: "Phone number id", help_text: "", share_templates: {},
      updated_by: null, updated_at: SEED_TIME,
    },
    {
      platform: "facebook_page", label: "Facebook Page",
      description: "Not available yet. Posting to a Page needs a Page access token from an app Meta has reviewed. Add the Page as a link under Your own channels instead.",
      credential_label: "Page access token", target_label: "Page", help_text: "", share_templates: {},
      updated_by: null, updated_at: SEED_TIME,
    },
    {
      platform: "instagram", label: "Instagram account",
      description: "Not available yet. Instagram only accepts posts with an image, through an approved business app. Add your profile as a link under Your own channels instead.",
      credential_label: "Access token", target_label: "Account", help_text: "", share_templates: {},
      updated_by: null, updated_at: SEED_TIME,
    },
    {
      platform: "x", label: "X account",
      description: "Not available yet. Posting needs a paid X API plan. Add your profile as a link under Your own channels instead.",
      credential_label: "Access token", target_label: "Account", help_text: "", share_templates: {},
      updated_by: null, updated_at: SEED_TIME,
    },
    {
      platform: "linkedin", label: "LinkedIn page",
      description: "Not available yet. Posting needs a LinkedIn app approved for page management. Add the page as a link under Your own channels instead.",
      credential_label: "Access token", target_label: "Page", help_text: "", share_templates: {},
      updated_by: null, updated_at: SEED_TIME,
    },
  ],
  promotion_channel_connections: [],
  promotion_connection_shares: [],
  // 241. The column default, as the migration inserts it.
  ai_settings: [{ id: 1, daily_call_budget: 200, updated_by: null, updated_at: SEED_TIME }],
  // 262. 'exam' is what the landing page did before this was a setting.
  landing_settings: [{ id: true, featured_category: "exam", updated_by: null, updated_at: SEED_TIME }],
  // 284. Ships empty: the contact page shows only what an admin has set.
  contact_settings: [{ id: true, support_email: null, support_phone: null, postal_address: null, updated_by: null, updated_at: SEED_TIME }],
  // 283. Route, as the migration inserts it; ₹20,00,000 for the GST tracker.
  payout_method_settings: [{
    id: true, method: "route", automatic_schedule: "weekly", automatic_weekday: 1,
    automatic_days_after_class: 7, updated_by: null, updated_at: SEED_TIME,
  }],
  partner_payout_upi: [],
  manual_payout_payments: [],
  gst_limit_settings: [{ id: true, threshold_paise: 200_000_000, updated_by: null, updated_at: SEED_TIME }],
  // 235. Empty here on purpose: the vocabulary is DATA, loaded from
  // mock-data/demand_*.csv (exported from migration 235's seed).
  demand_topic_concepts: [],
  demand_topic_terms: [],
  demand_lexicon_terms: [],
  campaign_demand_imports: [],
  campaign_demand_signals: [],
  product_events: [],
  analytics_settings: [{ id: 1, retention_days: 365, updated_by: null, updated_at: SEED_TIME }],
  institution_integrations: [],
  integration_outbox: [],
  cohort_posts: [],
  cohort_post_replies: [],
  cohort_notes: [],
  institutions: [],
  institution_admins: [],
  cohorts: [],
  cohort_members: [],
  cohort_sessions: [],
  /**
   * 154. Empty on purpose. The demo institution's only admin is its OWNER,
   * who administers every cohort without an assignment row — so the demo
   * behaves identically before and after per-cohort scoping, and an empty
   * table here is the honest starting point rather than a hidden grant.
   */
  cohort_admins: [],
  cohort_join_policies: [],
  cohort_join_events: [],
  learner_credit_ledger: [],
  institution_mentors: [],
  refund_grants: [],
  refund_subject_groups: [],
  refund_subject_group_members: [],
  refund_policy_delegation_requests: [],
  cohort_class_terms: [],
  institution_refund_policy: [],
  phone_signin_challenges: [],
  session_join_windows: [],
  session_join_requests: [],
  workshop_settings: [],
  webinar_settings: [],
  webinar_presenters: [],
  session_immersive_media: [],
  research_studies: [],
  research_screening_questions: [],
  research_participation: [],
  webinar_questions: [],
  webinar_question_votes: [],
  webinar_polls: [],
  webinar_poll_responses: [],
  recommendation_preferences: [],
  search_exploration_settings: [
    { id: 1, exploration_pct: 20, updated_by: null, updated_at: SEED_TIME },
  ],
  session_timeout_settings: [
    { id: 1, idle_minutes: 20, grace_minutes: 5, updated_by: null, updated_at: SEED_TIME },
  ],
  recommendation_feedback: [],
  // 239. Empty here: Postgres seeds its ranking vocabulary in 239, and the mock rankers keep their own copy.
  hyper_lexicon: [],
  hyper_query_expansions: [],
  learner_schedule_preferences: [],
  learning_affinity_edges: [
    { source_term: "qa", target_term: "automation testing", weight: 55, reason: "QA learners often progress into automation testing", active: true, created_at: SEED_TIME },
    { source_term: "manual testing", target_term: "automation testing", weight: 65, reason: "Automation is a common next step after manual testing", active: true, created_at: SEED_TIME },
    { source_term: "fitter", target_term: "solar technician", weight: 35, reason: "Field-trade learners may benefit from adjacent renewable-energy technician skills", active: true, created_at: SEED_TIME },
    { source_term: "electrician", target_term: "solar technician", weight: 60, reason: "Electrical fundamentals transfer to solar installation readiness", active: true, created_at: SEED_TIME },
    { source_term: "sql", target_term: "data analyst", weight: 55, reason: "SQL is a core data-analysis skill", active: true, created_at: SEED_TIME },
  ],
  recommendation_digest_state: [],
  recommendation_digest_items: [],
  // ⚠️  V17 FIX: these six rows were pasted into TABLE_SCHEMAS instead of
  //     here — duplicate keys there shadowed the real `col()` schema,
  //     referenced SEED_TIME before its declaration (a module-load crash),
  //     and left these six keys entirely absent from SEED_DATA. Moved to
  //     where seed rows actually belong.
  onboarding_settings: [{ id: 1, require_institution: false, require_area_of_study: false, require_goal: true, max_dynamic_questions: 3, updated_by: null, updated_at: SEED_TIME }],
  onboarding_questions: [
    { id: "16161616-0000-4000-8000-000000000001", key: "target_exam_name", label: "Which exam or selection process are you targeting?", help_text: "For example BPSC, SSC CGL, IBPS PO or a university entrance.", answer_type: "text", required: true, applies_vertical_key: null, applies_category: null, applies_goal_code: "exam", options_json: [], active: true, sort_order: 10, created_by: null, updated_by: null, created_at: SEED_TIME, updated_at: SEED_TIME },
    { id: "16161616-0000-4000-8000-000000000002", key: "exam_time_horizon", label: "When do you expect to attempt it?", help_text: "An estimate is enough and can be changed later.", answer_type: "single_select", required: false, applies_vertical_key: null, applies_category: null, applies_goal_code: "exam", options_json: ["within_1_month","1_to_3_months","3_to_6_months","6_plus_months","not_decided"], active: true, sort_order: 20, created_by: null, updated_by: null, created_at: SEED_TIME, updated_at: SEED_TIME },
    { id: "16161616-0000-4000-8000-000000000003", key: "target_role_name", label: "Which role are you trying to reach?", help_text: "For example QA Automation Engineer, Java Developer or Solar Technician.", answer_type: "text", required: true, applies_vertical_key: null, applies_category: null, applies_goal_code: "job", options_json: [], active: true, sort_order: 10, created_by: null, updated_by: null, created_at: SEED_TIME, updated_at: SEED_TIME },
  ],
  learner_onboarding_answers: [],
  learner_partner_discovery_preferences: [],
  partner_learning_invites: [],
  seasonal_events: [],
  // Empty ON PURPOSE, mirroring 177: the migration seeds no rows either. A
  // seeded row here would make the mock render a brand the real database does
  // not have, which is the exact class of drift that hid the cohort-admin
  // payment_orders leak.
  runtime_branding: [],
  // Empty, mirroring 179: nobody holds a live seat until somebody joins one.
  live_device_claims: [],
  runtime_terminology: [
    {key:"partner",value:terms.partner,updated_by:null,updated_at:SEED_TIME},{key:"partners",value:terms.partners,updated_by:null,updated_at:SEED_TIME},
    {key:"advisor",value:"Industry Advisor",updated_by:null,updated_at:SEED_TIME},{key:"advisors",value:"Industry Advisors",updated_by:null,updated_at:SEED_TIME},
    {key:"learner",value:"Learner",updated_by:null,updated_at:SEED_TIME},{key:"learners",value:"Learners",updated_by:null,updated_at:SEED_TIME},
    {key:"session",value:"Session",updated_by:null,updated_at:SEED_TIME},{key:"sessions",value:"Sessions",updated_by:null,updated_at:SEED_TIME},
    {key:"class",value:"Class",updated_by:null,updated_at:SEED_TIME},{key:"classes",value:"Classes",updated_by:null,updated_at:SEED_TIME},
    {key:"campaign",value:"Learning request",updated_by:null,updated_at:SEED_TIME},{key:"campaigns",value:"Learning requests",updated_by:null,updated_at:SEED_TIME},
    {key:"pool",value:"Learning pool",updated_by:null,updated_at:SEED_TIME},{key:"pools",value:"Learning pools",updated_by:null,updated_at:SEED_TIME},
    {key:"workshop",value:"Hands-on Workshop",updated_by:null,updated_at:SEED_TIME},{key:"workshops",value:"Hands-on Workshops",updated_by:null,updated_at:SEED_TIME},
    {key:"webinar",value:"Webinar",updated_by:null,updated_at:SEED_TIME},{key:"webinars",value:"Webinars",updated_by:null,updated_at:SEED_TIME},
  ],
  learning_domain_terms: [
    {term:"gate",domain_key:"competitive_gate",level:1,active:true,created_at:SEED_TIME},{term:"gate cse",domain_key:"competitive_gate",level:2,active:true,created_at:SEED_TIME},{term:"gate ece",domain_key:"competitive_gate",level:2,active:true,created_at:SEED_TIME},
    {term:"ssc",domain_key:"competitive_ssc",level:1,active:true,created_at:SEED_TIME},{term:"ssc cgl",domain_key:"competitive_ssc",level:2,active:true,created_at:SEED_TIME},{term:"ssc chsl",domain_key:"competitive_ssc",level:2,active:true,created_at:SEED_TIME},
    {term:"bank po",domain_key:"competitive_banking",level:1,active:true,created_at:SEED_TIME},{term:"banking",domain_key:"competitive_banking",level:1,active:true,created_at:SEED_TIME},{term:"ibps",domain_key:"competitive_banking",level:2,active:true,created_at:SEED_TIME},{term:"sbi po",domain_key:"competitive_banking",level:2,active:true,created_at:SEED_TIME},
    {term:"bpsc",domain_key:"competitive_civil_service",level:1,active:true,created_at:SEED_TIME},{term:"upsc",domain_key:"competitive_civil_service",level:2,active:true,created_at:SEED_TIME},
    {term:"cuet",domain_key:"competitive_entrance",level:1,active:true,created_at:SEED_TIME},{term:"jee",domain_key:"competitive_entrance",level:2,active:true,created_at:SEED_TIME},{term:"neet",domain_key:"competitive_entrance",level:2,active:true,created_at:SEED_TIME},
    {term:"qa",domain_key:"software_testing",level:1,active:true,created_at:SEED_TIME},{term:"manual testing",domain_key:"software_testing",level:1,active:true,created_at:SEED_TIME},{term:"automation testing",domain_key:"software_testing",level:2,active:true,created_at:SEED_TIME},{term:"selenium",domain_key:"software_testing",level:2,active:true,created_at:SEED_TIME},{term:"cypress",domain_key:"software_testing",level:2,active:true,created_at:SEED_TIME},{term:"playwright",domain_key:"software_testing",level:2,active:true,created_at:SEED_TIME},{term:"api testing",domain_key:"software_testing",level:2,active:true,created_at:SEED_TIME},{term:"sdet",domain_key:"software_testing",level:3,active:true,created_at:SEED_TIME},
    {term:"java",domain_key:"software_development",level:1,active:true,created_at:SEED_TIME},{term:"java developer",domain_key:"software_development",level:2,active:true,created_at:SEED_TIME},{term:"spring boot",domain_key:"software_development",level:2,active:true,created_at:SEED_TIME},{term:"full stack",domain_key:"software_development",level:3,active:true,created_at:SEED_TIME},{term:"fde",domain_key:"software_development",level:3,active:true,created_at:SEED_TIME},{term:"react",domain_key:"software_development",level:2,active:true,created_at:SEED_TIME},{term:"node.js",domain_key:"software_development",level:2,active:true,created_at:SEED_TIME},
    {term:"sql",domain_key:"data_analytics",level:1,active:true,created_at:SEED_TIME},{term:"data analyst",domain_key:"data_analytics",level:2,active:true,created_at:SEED_TIME},{term:"power bi",domain_key:"data_analytics",level:2,active:true,created_at:SEED_TIME},{term:"data science",domain_key:"data_analytics",level:3,active:true,created_at:SEED_TIME},
    {term:"fitter",domain_key:"skilled_trades",level:1,active:true,created_at:SEED_TIME},{term:"industrial fitter",domain_key:"skilled_trades",level:1,active:true,created_at:SEED_TIME},{term:"electrician",domain_key:"skilled_trades",level:1,active:true,created_at:SEED_TIME},{term:"solar technician",domain_key:"skilled_trades",level:2,active:true,created_at:SEED_TIME},{term:"solar installation",domain_key:"skilled_trades",level:2,active:true,created_at:SEED_TIME},{term:"field service technician",domain_key:"skilled_trades",level:2,active:true,created_at:SEED_TIME},{term:"ev technician",domain_key:"skilled_trades",level:3,active:true,created_at:SEED_TIME},
    {term:"marketing",domain_key:"business_marketing",level:1,active:true,created_at:SEED_TIME},{term:"digital marketing",domain_key:"business_marketing",level:2,active:true,created_at:SEED_TIME},{term:"sales",domain_key:"business_marketing",level:1,active:true,created_at:SEED_TIME},
    {term:"research",domain_key:"research",level:1,active:true,created_at:SEED_TIME},{term:"survey research",domain_key:"research",level:2,active:true,created_at:SEED_TIME},{term:"fitness",domain_key:"wellness",level:1,active:true,created_at:SEED_TIME},{term:"nutrition",domain_key:"wellness",level:1,active:true,created_at:SEED_TIME},{term:"yoga",domain_key:"wellness",level:1,active:true,created_at:SEED_TIME},
    // 270: the two dormant career tracks, and gym's own words (the 270 header
    // lists the two candidates dropped because they would move existing content).
    {term:"career coaching",domain_key:"career_coaching",level:1,active:true,created_at:SEED_TIME},{term:"career coach",domain_key:"career_coaching",level:1,active:true,created_at:SEED_TIME},{term:"career counselling",domain_key:"career_coaching",level:1,active:true,created_at:SEED_TIME},{term:"career guidance",domain_key:"career_coaching",level:1,active:true,created_at:SEED_TIME},{term:"resume writing",domain_key:"career_coaching",level:2,active:true,created_at:SEED_TIME},
    {term:"personality development",domain_key:"personality_development",level:1,active:true,created_at:SEED_TIME},{term:"soft skills",domain_key:"personality_development",level:1,active:true,created_at:SEED_TIME},{term:"communication skills",domain_key:"personality_development",level:1,active:true,created_at:SEED_TIME},{term:"interview confidence",domain_key:"personality_development",level:2,active:true,created_at:SEED_TIME},
    {term:"gym",domain_key:"wellness",level:1,active:true,created_at:SEED_TIME},{term:"fitness trainer",domain_key:"wellness",level:1,active:true,created_at:SEED_TIME},{term:"fitness training",domain_key:"wellness",level:1,active:true,created_at:SEED_TIME},{term:"personal trainer",domain_key:"wellness",level:1,active:true,created_at:SEED_TIME},{term:"strength training",domain_key:"wellness",level:2,active:true,created_at:SEED_TIME},
  ],
  learning_domain_transitions: [
    {source_domain:"competitive_gate",target_domain:"competitive_ssc",min_source_level:1,max_target_level:3,reason:"curated competitive-exam progression",active:true},
  ],
  support_conversations: [],
  support_messages: [],
  support_email_webhook_events: [],
  support_faqs: [
    { key:"join-class",category:"class",question:"How do I join a live class?",answer:"Open the class page and choose Join or Continue to checkout. Free seats confirm immediately; paid seats confirm after payment succeeds.",keywords:["join","enrol","enroll","seat","class","session"],href:"/discover",enabled:true,sort_order:10,updated_by:null,updated_at:SEED_TIME },
    { key:"create-class",category:"mentor",question:"How does a verified partner schedule a class?",answer:"Switch to your partner role, open the partner workspace and choose Publish a class. Verification is required even for free classes.",keywords:["learning partner","partner","mentor","schedule","create","publish","class"],href:"/mentor/sessions/new",enabled:true,sort_order:20,updated_by:null,updated_at:SEED_TIME },
    { key:"live-question",category:"class",question:"How do I ask a question during a class?",answer:"Use Live chat inside the classroom. The class creator may pause new posts or replies without hiding the conversation.",keywords:["chat","question","live","reply","class","learning partner","mentor"],href:"/discover",enabled:true,sort_order:30,updated_by:null,updated_at:SEED_TIME },
    { key:"refund",category:"payments",question:"When do I receive a refund?",answer:"A class that is not delivered is always refunded 100%. For learner withdrawal, the exact amount is shown before confirmation.",keywords:["refund","cancel","money","payment","withdraw"],href:"/orders",enabled:true,sort_order:40,updated_by:null,updated_at:SEED_TIME },
    { key:"recording",category:"class",question:"Who can watch a recording?",answer:"Only eligible attendees receive an expiring playback link issued for the signed-in user.",keywords:["recording","video","playback","watch"],href:"/progress",enabled:true,sort_order:50,updated_by:null,updated_at:SEED_TIME },
    { key:"mentor-verification",category:"mentor",question:"Why must class creators be verified?",answer:"Verification protects learners from misleading titles and applies even to free classes.",keywords:["verify","verification","learning partner","partner","mentor","title","document"],href:"/mentor/verify",enabled:true,sort_order:60,updated_by:null,updated_at:SEED_TIME },
    { key:"pay-for-someone",category:"payments",question:"Can another person pay?",answer:"When third-party payment is enabled, the payer signs in, the learner receives the seat and a refund returns to the payer.",keywords:["parent","pay","payer","child","someone else"],href:"/orders",enabled:true,sort_order:70,updated_by:null,updated_at:SEED_TIME },
    { key:"account-access",category:"account",question:"I lost access to my email.",answer:"Use Account recovery. A previously verified phone can recover the account; otherwise a platform admin can review identity evidence.",keywords:["recover","email","login","sign in","phone","account"],href:"/recover",enabled:true,sort_order:80,updated_by:null,updated_at:SEED_TIME },
  ],
};

/**
 * Fold the demo dataset in on top of the base seed.
 *
 * Kept separate so the base seed stays readable as "the minimum a fresh
 * install needs", while the demo rows — every payment state, every session
 * outcome, every verification verdict — live in one file you can read to
 * understand what the product can look like.
 */
function withDemoData(base: Record<TableName, Row[]>): Record<TableName, Row[]> {
  const merged: Record<TableName, Row[]> = { ...base };
  const add = (table: TableName, rows: Row[]) => {
    merged[table] = [...(merged[table] ?? []), ...rows];
  };

  add("profiles", [...DEMO.DEMO_PROFILES, ...DEMO.DEMO_DURGAPUR_PROFILES]);
  add("role_memberships", [...DEMO.DEMO_MEMBERSHIPS, ...DEMO.DEMO_DURGAPUR_MEMBERSHIPS]);
  add("learner_profiles", DEMO.DEMO_LEARNER_PROFILES);
  add("learner_interests", DEMO.DEMO_INTERESTS);
  add("mentor_profiles", [...DEMO.DEMO_MENTOR_PROFILES, ...DEMO.DEMO_DURGAPUR_MENTOR_PROFILES]);

  add("sessions", DEMO.DEMO_SESSIONS);
  add("session_participants", DEMO.DEMO_PARTICIPANTS);
  add("session_ratings", DEMO.DEMO_RATINGS);
  add("session_waitlist", DEMO.DEMO_WAITLIST);
  add("session_schedule_changes", DEMO.DEMO_SCHEDULE_CHANGES);
  add("session_deliverables", DEMO.DEMO_DELIVERABLES);
  add("session_materials", DEMO.DEMO_MATERIALS);

  // 037. Patna is unverified on purpose — the honest starting state.
  // Durgapur is verified, a college rather than a coaching centre, and has
  // TWO batches with a non-owner coordinator scoped to one of them, which
  // is the only way 154's scoping is observable at all.
  add("institutions", [...DEMO.DEMO_INSTITUTIONS, ...DEMO.DEMO_DURGAPUR_INSTITUTIONS]);
  add("institution_admins", [...DEMO.DEMO_INSTITUTION_ADMINS, ...DEMO.DEMO_DURGAPUR_INSTITUTION_ADMINS]);
  add("cohorts", [...DEMO.DEMO_COHORTS, ...DEMO.DEMO_DURGAPUR_COHORTS]);
  add("cohort_members", [...DEMO.DEMO_COHORT_MEMBERS, ...DEMO.DEMO_DURGAPUR_COHORT_MEMBERS]);
  add("cohort_sessions", DEMO.DEMO_COHORT_SESSIONS);
  add("cohort_admins", DEMO.DEMO_DURGAPUR_COHORT_ADMINS);

  add("campaigns", DEMO.DEMO_CAMPAIGNS);
  add("campaign_members", DEMO.DEMO_CAMPAIGN_MEMBERS);
  add("campaign_invites", DEMO.DEMO_INVITES);

  add("verification_submissions", DEMO.DEMO_VERIFICATIONS);
  add("verification_documents", DEMO.DEMO_VERIFICATION_DOCS);
  add("mentor_profile_links", DEMO.DEMO_PROFILE_LINKS);

  add("payout_accounts", DEMO.DEMO_PAYOUT_ACCOUNTS);
  add("payment_orders", DEMO.DEMO_PAYMENT_ORDERS);
  add("payment_events", DEMO.DEMO_PAYMENT_EVENTS);
  add("refunds", DEMO.DEMO_REFUNDS);
  add("payouts", DEMO.DEMO_PAYOUTS);
  add("invoice_series", DEMO.DEMO_INVOICE_SERIES);
  add("invoices", DEMO.DEMO_INVOICES);
  add("credit_notes", DEMO.DEMO_CREDIT_NOTES);

  add("safety_reports", DEMO.DEMO_SAFETY_REPORTS);
  add("user_blocks", DEMO.DEMO_BLOCKS);
  add("policy_acceptances", DEMO.DEMO_POLICY_ACCEPTANCES);
  add("deletion_requests", DEMO.DEMO_DELETION_REQUESTS);

  add("session_disputes", DEMO.DEMO_DISPUTES);
  add("dispute_votes", DEMO.DEMO_DISPUTE_VOTES);
  add("chargebacks", DEMO.DEMO_CHARGEBACKS);
  add("recovery_cases", DEMO.DEMO_RECOVERY_CASES);

  add("mentor_credentials", [...DEMO.DEMO_CREDENTIALS, ...DEMO.DEMO_DURGAPUR_CREDENTIALS]);
  add("topics", DEMO.DEMO_TOPICS);
  add("mentor_topics", DEMO.DEMO_MENTOR_TOPICS);
  add("learner_topics", DEMO.DEMO_LEARNER_TOPICS);
  add("session_topics", DEMO.DEMO_SESSION_TOPICS);

  add("tds_ledger", DEMO.DEMO_TDS_LEDGER);
  add("reconciliation_runs", DEMO.DEMO_RECON_RUNS);
  add("reconciliation_discrepancies", DEMO.DEMO_RECON_DISCREPANCIES);

  // ── Live delivery (029) ──
  // Before the chapters: they are only legal on a class that belongs to a
  // series with more than one occurrence (119).
  add("session_series", DEMO.DEMO_SESSION_SERIES);
  add("session_chapters", DEMO.DEMO_CHAPTERS);
  add("chapter_join_requests", DEMO.DEMO_CHAPTER_REQUESTS);
  add("chapter_request_items", DEMO.DEMO_CHAPTER_REQUEST_ITEMS);
  add("live_rooms", DEMO.DEMO_LIVE_ROOMS);
  add("live_attendance", DEMO.DEMO_LIVE_ATTENDANCE);
  add("chat_settings", DEMO.DEMO_CHAT_SETTINGS);
  add("chat_messages", DEMO.DEMO_CHAT_MESSAGES);
  add("live_pulse", DEMO.DEMO_LIVE_PULSE);
  add("session_recordings", DEMO.DEMO_RECORDINGS);
  add("recording_caption_tracks", DEMO.DEMO_RECORDING_CAPTION_TRACKS);
  // Appended to the deliverables already added above, so the live session
  // gets its own two-of-three-delivered milestone set.
  add("session_deliverables", DEMO.DEMO_LIVE_DELIVERABLES);

  return merged;
}

/**
 * CONFIGURATION tables get topped up from the seed on every load; data
 * tables never do.
 *
 * The seed only runs on a FIRST install — after that, whatever is on disk
 * wins, which is the whole point of persisting to CSV. But it means a
 * config row added later (a new feature flag, a new tax rate) never
 * reaches a machine that has run the app before. Migration 020 added
 * `enableDisputes`; on any existing checkout the admin flag screen
 * returned UNKNOWN_FLAG for it, which looks like a broken screen rather
 * than a missing row.
 *
 * Topping up is safe for these tables and ONLY these: they mirror rows a
 * migration inserts, they are keyed, and nobody deletes from them by hand.
 * Doing the same to `sessions` or `payment_orders` would resurrect demo
 * rows somebody deliberately removed.
 *
 * Existing rows are never touched — an admin who switched a flag off keeps
 * it off.
 */
const TOP_UP: Partial<Record<TableName, string>> = {
  feature_flags: "key",
  learning_categories: "key",
  onboarding_settings: "id",
  onboarding_questions: "key",
  runtime_terminology: "key",
  runtime_branding: "key",
  live_device_claims: "session_id",
  learning_domain_terms: "term",
  learning_domain_transitions: "source_domain,target_domain",
  verticals: "key",
  admin_email_domains: "domain",
  tax_rates: "id",
  dispute_settings: "id",
  tax_identity: "id",
  policy_versions: "id",
  refund_policies: "id",
  refund_policy_settings: "id",
  admin_scopes: "scope",
  // Starter topics only. User-created ones live alongside them and are
  // never overwritten, because the top-up adds missing keys and touches
  // nothing that already exists.
  topics: "slug",
  // Phase D config. `referral_settings` is a singleton keyed on id=1, the
  // same shape as tax_identity — topping it up means an existing checkout
  // gets the row migration 028 inserts, rather than a null reward.
  referral_settings: "id",
  volume_tiers: "id",
  commitment_settings: "id",
  fee_refund_policy: "id",
  support_faqs: "key",
  analytics_settings: "id",
  media_budget_settings: "id",
  // ⚠️  V17 FIX: missing here means an existing checkout's mock-data CSVs
  //     never receive 107's seeded default 0% row, same class of gap this
  //     comment block already describes for `enableDisputes`.
  platform_fee_rates: "id",
  platform_fee_rules: "id",
  pool_request_settings: "id",
  milestone_auto_split_settings: "id",
  // 188. A configuration table: topped up from the seed so an existing
  // checkout's CSVs receive the defaults rather than starting with no row,
  // which would silently fall back to the hardcoded 15.
  reservation_settings: "id",
  notification_settings: "id",
  search_exploration_settings: "id",
  session_timeout_settings: "id",
  search_synonyms: "term",
  // 237. Copy rows: a new platform reaches an existing checkout's CSV, and
  // nothing an admin already edited is touched.
  promotion_connection_platforms: "platform",
  // 241. A singleton: an existing checkout gets the default budget, not "no row" (= 0).
  ai_settings: "id",
  // 262. A singleton: an existing checkout gets 'exam', never "no row".
  landing_settings: "id",
  // 284. A singleton: an existing checkout gets the empty row, never "no row".
  contact_settings: "id",
  // 283. Singletons: an existing checkout gets route and ₹20,00,000, never "no row".
  payout_method_settings: "id",
  gst_limit_settings: "id",
};

function initStore(store: MockStore): void {
  const seed = withDemoData(SEED_DATA);

  // ⚠️  `is_connected` DEFAULTS TO TRUE, NOT UNDEFINED — an external
  //     review's finding. Only 10 of 52 flag literals above ever set this
  //     field explicitly (the ones migration 044 marked inert); the other
  //     42 relied on it being "true by omission", which is fine in
  //     TypeScript but was never true on DISK — `undefined` serialises to
  //     an empty CSV cell, which a strict `=== true` read (correctly) shows
  //     as "not connected" for flags that plainly are. Normalising here,
  //     once, is what the self-heal loop below and the first-ever-boot
  //     path further down both read from — one fix instead of 42 literals
  //     that would drift again the next time a flag is added without it.
  if (seed.feature_flags) {
    seed.feature_flags = seed.feature_flags.map((f) => ({
      ...f, is_connected: f.is_connected ?? true,
    }));
  }

  let highestSeenId = 0;

  for (const table of TABLES) {
    const loaded = loadTable(table, TABLE_SCHEMAS[table]);

    if (loaded === null) {
      store.rows(table).push(...(seed[table] ?? []));
      store.persist(table);
      continue;
    }

    store.rows(table).push(...loaded);
    if (table === "feature_flags") {
      const byKey = new Map((seed.feature_flags ?? []).map((r) => [String(r.key), r]));
      let changed = false;
      for (const row of store.rows(table)) {
        const source = byKey.get(String(row.key));
        if (!source) continue;
        // ⚠️  THE AUDIENCE COLUMNS ARE NOT BACKFILLED FROM `enabled`, AND
        //     THAT WAS A REAL, SILENT BUG (fixed in migration 039).
        //
        //     This used to fill them with `row.enabled` at load time. Every
        //     flag that shipped OFF — every payment flag — therefore got
        //     learner/mentor/anonymous = false written to disk permanently,
        //     and `admin_set_flag` only ever moves the master. So an admin
        //     turned `enablePayments` on, got a 200 and an audit row, and
        //     NOTHING CHANGED for any user.
        //
        //     NULL means "follow the master". The evaluator coalesces, so an
        //     absent value is the correct value.
        for (const field of ["label", "category", "risk_level", "lifecycle", "is_guardrail"]) {
          if (row[field] === undefined || row[field] === null || row[field] === "") {
            row[field] = source[field] ?? null;
            changed = true;
          }
        }

        // ⚠️  UNCONDITIONAL, NOT BLANK-ONLY — an external review's finding.
        //     `is_connected` is not admin-owned the way `enabled` is; it is
        //     a fact about the CODE (does anything call `isEnabled()` for
        //     this key), and it can flip false→true the moment a feature
        //     gets wired up, same session as the flag itself. Blank-filling
        //     only catches a MISSING value — it cannot repair a row that
        //     already has the now-wrong one on disk, which is exactly what
        //     happened to `enableLowerEnvTestLab`: this file's own SEED_DATA
        //     said `true` after the Test Lab shipped, and the CSV already
        //     on disk from before that kept a stale `false` forever, because
        //     nothing ever told an existing installation to re-check it.
        if (source.is_connected !== undefined && row.is_connected !== source.is_connected) {
          row.is_connected = source.is_connected;
          changed = true;
        }

        // Fill a BLANK audience from an explicit seed value; never overwrite.
        //
        // ⚠️  THE PRE-039 "SELF-HEAL" IS GONE, AND IT WAS REWRITING THE FIXTURES
        //     ON EVERY BOOT (found 9 Oct 2026). It turned any audience equal to
        //     the master into null, on the theory that such a value could only
        //     be a pre-039 backfill. That stopped being true once migrations
        //     began setting audiences equal to the master ON PURPOSE
        //     (`enableAccountRecovery`, `enablePhoneOtpLogin`, `enableQuickMatch`
        //     …): `verify:flag-parity --fix` wrote the migrations' values, the
        //     next store boot reverted 22 of them and persisted the result, and
        //     the demo and screenshots ran on flags production does not have.
        //     Measured: the CSV hash changed across one server boot with no
        //     flag touched. Datasets written before 039 no longer exist — the
        //     CSV is checked against the real migrations by `verify:flag-parity`.
        for (const field of ["learner_enabled", "mentor_enabled", "anonymous_enabled"]) {
          if (source[field] !== undefined && source[field] !== null) {
            if (row[field] === undefined || row[field] === null || row[field] === "") {
              row[field] = source[field];
              changed = true;
            }
          }
        }
      }
      if (changed) store.persist(table);
    }
    if (table === "verticals") {
      // 292 adds a default-deny, per-track segment allowlist. Old CSVs have
      // no column, so reproduce the migration once without overwriting an
      // administrator's explicit later choice.
      const byKey = new Map((seed.verticals ?? []).map((row) => [String(row.key), row]));
      let changed = false;
      for (const row of store.rows(table)) {
        if (row.creator_reach_eligible === undefined
          || row.creator_reach_eligible === null
          || row.creator_reach_eligible === "") {
          row.creator_reach_eligible = byKey.get(String(row.key))?.creator_reach_eligible === true;
          changed = true;
        }
      }
      if (changed) store.persist(table);
    }
    for (const row of loaded) {
      if (typeof row.id === "number" && row.id > highestSeenId) highestSeenId = row.id;
    }

    const keySpec = TOP_UP[table];
    if (!keySpec) continue;

    // Most config tables have a single natural key, while a few use a
    // composite key (for example source_domain + target_domain). Supporting
    // comma-separated key specs keeps mock top-up semantics aligned with the
    // production uniqueness rule instead of silently collapsing distinct rows.
    const keyColumns = keySpec.split(",").map((key) => key.trim()).filter(Boolean);
    const naturalKey = (row: Row) => keyColumns.map((key) => String(row[key])).join("\u001f");
    const present = new Set(loaded.map(naturalKey));
    const missing = (seed[table] ?? []).filter((r) => !present.has(naturalKey(r)));
    if (missing.length > 0) {
      store.rows(table).push(...missing);
      store.persist(table);
      console.info(
        `[mock-db] topped up ${table} with ${missing.length} new seed row(s): ` +
        missing.map(naturalKey).join(", ")
      );
    }
  }

  // 058 made recording paths explicitly bucket-relative, but older mock
  // datasets stored `session-materials/...` even though LocalStorage adds
  // that bucket itself. Repair existing checkouts once so their signed URLs
  // do not resolve to `session-materials/session-materials/...`.
  for (const table of ["session_recordings", "recording_caption_tracks"] as const) {
    let changed = false;
    for (const row of store.rows(table)) {
      for (const column of table === "session_recordings"
        ? ["storage_path", "captions_path"]
        : ["storage_path"]) {
        const current = row[column];
        if (typeof current === "string" && current.startsWith("session-materials/")) {
          row[column] = current.slice("session-materials/".length);
          changed = true;
        }
      }
    }
    if (changed) store.persist(table);
  }

  // The packaged demo recording is a maintained fixture rather than user
  // data. Keep its metadata and two subtitle tracks aligned with the media
  // files shipped under mock-data/storage, including on an existing mock
  // checkout that predates multilingual captions.
  const demoRecording = DEMO.DEMO_RECORDINGS[0];
  if (demoRecording) {
    const current = store.rows("session_recordings")
      .find((row) => row.id === demoRecording.id);
    if (current) {
      let changed = false;
      for (const field of ["storage_path", "duration_seconds", "captions_path"] as const) {
        if (current[field] !== demoRecording[field]) {
          current[field] = demoRecording[field];
          changed = true;
        }
      }
      if (changed) store.persist("session_recordings");
    }
    const captions = store.rows("recording_caption_tracks");
    let added = false;
    for (const track of DEMO.DEMO_RECORDING_CAPTION_TRACKS) {
      if (!captions.some((row) => row.id === track.id)) {
        captions.push({ ...track });
        added = true;
      }
    }
    if (added) store.persist("recording_caption_tracks");
  }

  // Keep autoId() past anything loaded from disk so a restart never reissues an id already on disk.
  for (let i = 0; i < highestSeenId; i++) store.autoId();
}

/**
 * A store holding the full seed + demo dataset, TOUCHING NO DISK.
 *
 * ⚠️  THIS EXISTS BECAUSE THE OBVIOUS ALTERNATIVES ARE BOTH WRONG.
 *
 *     `new MockStore()` is EMPTY. A test that builds one and then queries
 *     the demo fixtures gets NOT_FOUND from every call and passes
 *     vacuously — which is exactly how personaMatrix.test.ts first went
 *     green across 864 cells that had asserted nothing at all.
 *
 *     `mockStore` is seeded but reads and writes the shared CSVs under
 *     mock-data/, so one test's mutation lands in another test's fixture.
 *     See the constructor comment.
 *
 *     So: seeded like the app, isolated like a test. Each call returns a
 *     fresh deep copy, so a test may mutate freely.
 */
export function seededStore(): MockStore {
  const store = new MockStore(false, true);
  const seed = withDemoData(SEED_DATA);
  for (const table of TABLES) {
    // Structured-cloned, not shared by reference: SEED_DATA and the DEMO_*
    // arrays are module-level literals, so handing out the same row objects
    // would let one test's edit leak into every later test in the run.
    store.rows(table).push(...(seed[table] ?? []).map((row) => ({ ...row })));
  }
  return store;
}

/**
 * The app's shared store.
 *
 * `true` turns on the staleness reload: this is the instance that has to
 * converge with the CSV, because Next.js dev hands route handlers and
 * server components separate module copies of it. Tests construct their
 * own MockStore and leave it off — see the constructor.
 */
export const mockStore = new MockStore(true);
initStore(mockStore);
