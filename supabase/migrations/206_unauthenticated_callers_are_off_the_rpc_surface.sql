-- ===========================================================================
--  THE REST OF THE ANON-EXECUTABLE SURFACE, TRIAGED TO ZERO
-- ===========================================================================
--
--  205 closed the money and admin functions and left "~124 further unguarded
--  definers" as named follow-up work. This migration finishes that triage.
--  Measured on the connected project AFTER 205:
--
--      585 security-definer functions
--      438 executable by `anon`
--      137 of those with no auth.uid() / require_scope / is_admin in the body
--
--  Every one of the 137 is now in exactly one of three buckets: revoked to
--  service_role, revoked from anon only, or deliberately KEPT with a reason
--  written down. Nothing is left "for triage".
--
-- ⚠️  THE HEADLINE FINDING: PHONE SIGN-IN TAKES THE CODE HASH FROM THE CALLER.
--
--     `request_phone_signin(p_phone, p_code_hash, ...)` stores whatever hash
--     it is handed, and `complete_phone_signin(p_phone, p_code_hash)` compares
--     against whatever hash it is handed. Both were executable by `anon`.
--
--     So an unauthenticated caller could plant a challenge for ANY number —
--     `request_phone_signin` does no account check at all, that check lives
--     only in the application layer's `sendPhoneSignin` — and then complete it
--     with the same hash, receiving:
--
--         { "matched": true, "existing_user_id": "<the owner's uuid>" }
--
--     That is an unauthenticated existence-and-identifier oracle for every
--     verified number in the product, plus the ability to poison or consume
--     a real user's pending challenge (the completion path takes the NEWEST
--     unconsumed row, so a planted one supersedes a genuine one).
--
--     It stops short of a session because issuing one is application-layer
--     (`issueSessionForUserId`, service-role key) and the app recomputes the
--     hash itself with `OTP_HASH_SECRET`. The verdict is therefore only ever
--     trusted by a caller that already knows the secret. That is a thin
--     margin to rest on, and it is not the design: the hash should never have
--     been an input to a function a stranger can call.
--
-- ⚠️  `setVerifiedPhone` IN `repositories/identity.ts` ARGUES ITS OWN SAFETY
--     FROM THE ASSUMPTION THIS BREAKS. Its comment reads: safe "only because
--     the service-role client bypasses RLS and no public RPC name exists for
--     an anon-key caller to invoke against an arbitrary user id." Two such
--     RPC names existed, in the same feature, written in the same migration.
--
-- ⚠️  SECOND FINDING: `consume_rate_limit` WAS ANON-EXECUTABLE.
--
--     It is the counter behind every rate limit in the product, reached only
--     through `serviceStore()` in `sharedRateLimit.ts`. Exposed to `anon` it
--     inverts: a stranger can burn another caller's budget by calling it
--     directly with that caller's subject key, locking them out of phone
--     sign-in and account recovery. A rate limiter an attacker can advance on
--     your behalf is a denial-of-service primitive.
--
-- ⚠️  WHAT MUST NOT BE REVOKED, AND WHY THIS WAS CHECKED FIRST.
--
--     An RLS policy expression runs as the QUERYING role, not as the table
--     owner. Revoking EXECUTE on a function a policy calls does not harden
--     the policy — it makes every query against that table raise permission
--     denied. Five of the 137 are named inside policy expressions:
--
--         has_scope, is_admin, is_assessment_creator,
--         is_assessment_eligible, is_verified_mentor
--
--     They keep their grants. Note they are also the five whose bodies ARE
--     the authorization check, so anon calling them learns only "no".
--
-- ⚠️  TRIGGER FUNCTIONS ARE IN THE COUNT BUT NOT IN THE RISK. `returns
--     trigger` bodies cannot be invoked directly — Postgres raises
--     "can only be called as a trigger" before the body runs — and trigger
--     firing is unaffected by EXECUTE. Revoked below as hygiene, not remedy.

-- ── Tier 1: service_role only. Verified reached ONLY via serviceStore(). ──
--
-- Each was traced to its caller before being listed. `sharedRateLimit.ts`,
-- the cron routes and the webhook handler all use `serviceStore()`; the phone
-- auth helpers are called from `lib/auth/*` through `serviceStore()` too. No
-- signed-in user's browser session ever needs any of these.
do $$
declare
  fn text;
  sig text;
  service_only text[] := array[
    -- phone auth internals: the caller-supplied-hash family above
    'request_phone_signin',
    'complete_phone_signin',
    'begin_phone_recovery',
    'complete_phone_recovery',
    'mark_recovery_completed',
    'recovery_attempts_today',
    -- the rate limiter itself
    'consume_rate_limit',
    'prune_rate_limits',
    -- gateway webhook and provider callbacks
    'record_payment_event',
    'record_digilocker_provider_verification',
    -- retention sweeps: they delete, and nobody's session should reach them
    'purge_product_events',
    'purge_expired_verification_documents',
    'process_deletion_queue'
  ];
begin
  foreach fn in array service_only loop
    for sig in
      select format('%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn
    loop
      execute format('revoke all on function public.%s from public', sig);
      execute format('revoke all on function public.%s from anon', sig);
      execute format('revoke all on function public.%s from authenticated', sig);
      execute format('grant execute on function public.%s to service_role', sig);
    end loop;
  end loop;
end $$;

-- ── Tier 2: revoke anon, keep authenticated. ──────────────────────────────
--
-- Two kinds here, and the same remedy fits both:
--
--   · SWEEP AND STATE-TRANSITION WRITERS. Driven by cron through
--     `serviceStore()`, but several are ALSO reachable from a user action
--     (cancelling a seat offers the next waitlist seat). Revoking
--     `authenticated` risks breaking a real path for no unauthenticated gain,
--     so this closes the anonymous door and leaves the signed-in one.
--
--   · CROSS-TENANT READERS. They project another person's record — their
--     credentials, their reliability score, their cohort's posts — and have
--     no business answering a stranger. They still lack an in-body owner
--     check; see the standing note at the bottom.
do $$
declare
  fn text;
  sig text;
  no_anon text[] := array[
    -- sweep / state-transition writers
    'detect_session_outcomes','escalate_stale_discrepancies','expire_waitlist_offers',
    'offer_next_waitlist_seat','close_waitlist_for_session','mark_reconfirmation_notified',
    'issue_certificates','qualify_referrals','recompute_mentor_stats',
    'evaluate_mentor_restriction','flag_sessions_of_suspended_mentor','apply_volume_tier',
    'record_product_event','queue_institution_event','queue_integration_test_event',
    'finish_integration_event','set_institution_integration_enabled',
    -- cross-tenant readers
    'credentials_of','seat_paid_by','mentor_domain_evidence','mentor_reliability',
    'learner_activity_band','cohort_space_notes','cohort_space_notes_v2',
    'cohort_space_posts','cohort_space_replies','cohort_session_list',
    'deletion_blockers','institution_integrations_for_current_user',
    'institution_outbox_for_current_user','sessions_at_risk','live_track_mentor_signals',
    'is_internal_email','is_verified_in_domain','active_partner_availability',
    'partner_is_busy','concurrent_limit','onboarding_form_config',
    'strict_learning_context_for_user','full_self_editing_enabled','can_start_recording',
    'assessment_answers_visible','assessment_marks_visible','is_blocked_between',
    'circle_candidate_eligible','advisory_request_partner_applicable','unmet_demand',
    -- trigger bodies: hygiene only, see the header
    'enforce_session_capacity','flag_document_reuse','handle_new_user',
    'sync_chapter_quote_paid','sync_question_upvotes','sync_review_report_count',
    'sync_vocational_verticals_from_flag','stamp_reservation_deadline',
    'lock_question_anonymity','rls_auto_enable','trg_recompute_from_attendance',
    'trg_recompute_from_rating','trg_recompute_from_session',
    'enforce_block_on_enrolment','enforce_campaign_vertical_enabled',
    'enforce_cohort_vertical_enabled','enforce_commitment_limits',
    'enforce_offline_cost_planner','enforce_rating_is_earned',
    'enqueue_cohort_integration_event','assert_no_pending_co_mentor',
    'assert_shares_total','vocational_vertical_gate','cohort_session_meets_policy'
  ];
begin
  foreach fn in array no_anon loop
    for sig in
      select format('%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn
    loop
      execute format('revoke all on function public.%s from public', sig);
      execute format('revoke all on function public.%s from anon', sig);
      execute format('grant execute on function public.%s to authenticated', sig);
      execute format('grant execute on function public.%s to service_role', sig);
    end loop;
  end loop;
end $$;

-- ── Tier 3: KEPT anon-executable, deliberately. ───────────────────────────
--
-- Written down rather than left implicit, because "we never looked at it" and
-- "we looked and it is fine" are indistinguishable from the grant table.
--
--   PUBLIC BY DESIGN — a signed-out visitor must be able to reach these:
--     get_public_mentor, search_sessions, search_topics, similar_topics,
--     resolve_topic, session_state, session_is_sellable, session_seats_left,
--     seats_taken, session_seat_counts, session_chapter_plan, pool_group_size,
--     effective_price, tier_price_for, next_tier, allowed_tiers_for,
--     chapter_amount, remaining_chapter_quote, platform_fee_bps_for,
--     platform_fee_schedule, fee_reversed_for, follower_count, followers_of,
--     find_profile_by_username, is_verified_mentor, mentor_restriction_status,
--     learning_domain_from_text, learning_domain_from_vertical,
--     learning_domain_transition_allowed, effective_runtime_branding,
--     effective_runtime_terminology, topic_creation_requires_review
--
--   CAPABILITY-SCOPED — the unguessable token IS the authorization, the same
--   model as a password-reset link. Revoking anon would break the feature
--   without making it safer, since the token is required either way:
--     peek_payment_request, assessment_share_link_preview,
--     public_assessment_result, verify_certificate, verify_skill_credential,
--     public_learner_profile, public_learner_credentials,
--     public_learner_profile_links
--
--   FLAG PREDICATES — they answer "is this feature on", which the signed-out
--   payload already discloses, and they read no personal row:
--     advisory_feature_enabled, anonymous_questions_allowed,
--     assessment_flag_enabled, circle_feature_enabled, offline_feature_enabled,
--     question_feature_enabled, question_settings, partner_availability_is_on,
--     learner_credential_flag_on
--
--   POLICY HELPERS — revoking these breaks RLS rather than tightening it,
--   see the header:
--     has_scope, is_admin, is_assessment_creator, is_assessment_eligible
--
-- ⚠️  STILL OPEN, AND DELIBERATELY NOT CLOSED HERE:
--
--     The Tier 2 cross-tenant readers and the Tier 2 quote helpers from 205
--     have no in-body owner check. A signed-in person can still ask them
--     about a record that is not theirs. Revoking `anon` shrinks who can ask;
--     it does not make the answer correct. The fix is an `auth.uid()` check
--     in each body, which changes behaviour rather than permissions and so
--     belongs in its own migration with its own tests — not smuggled into a
--     grant sweep.
