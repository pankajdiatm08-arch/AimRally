/**
 * Institutions and cohorts (037).
 *
 * A college or coaching centre running its own students as a group: one
 * roster, its own sessions, its own staff administering it.
 *
 * ⚠️  NOTHING IN HERE MOVES MONEY, AND THAT IS STRUCTURAL RATHER THAN
 *     INCIDENTAL. There is no cohort balance, no institution wallet and no
 *     bulk-purchase call, because any of them would put the platform between
 *     a payer and a beneficiary — the one thing the payments design exists
 *     to avoid (rule 10, regulatory rather than preference).
 *
 *     A cohort grants VISIBILITY, never liability. An institution can put a
 *     session in front of forty students; each student still buys their own
 *     seat through the ordinary order flow with their own refund terms
 *     frozen onto their own order. There is deliberately no function here
 *     that would let an administrator enrol somebody into a paid session.
 *
 * ⚠️  AUTHORITY IS SCOPED TO A ROW, NOT TO A ROLE. An institution admin is a
 *     membership in `institution_admins`, not a fourth platform role —
 *     `admin` means internal staff and is protected by three
 *     database-enforced conditions a college registrar must never satisfy.
 *     Every check below happens in Postgres; this file carries arguments.
 */
import type {
  Cohort, CohortJoinEvent, CohortJoinMethod, CohortJoinPolicy,
  CohortMember, CohortMemberRole, CohortMemberStatus, CohortSession,
  CohortRefundableOrder,
  CohortStatus, Institution, InstitutionKind,
  // 165 — the reads 157/158 never shipped.
  InstitutionRefundPolicy, InstitutionMentor, MyInstitutionInvite,
  DelegationRequest, AdminDelegationRequest,
  ClassTermsState, EscalatedClassTerms, RefundTermsOwner,
} from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const str = (v: unknown): string | null => (v == null ? null : String(v));

export function cohortsRepo(client: ClientGetter) {
  return {
    // ── Institutions ───────────────────────────────────────────────────

    /**
     * Anybody may register one; the creator becomes its owner. It arrives
     * UNVERIFIED and stays out of any public listing until staff verify it,
     * so self-registration confers no trust.
     */
    async createInstitution(input: {
      name: string;
      kind: InstitutionKind;
      city?: string | null;
      state?: string | null;
      contactEmail?: string | null;
    }): Promise<{ institutionId: string; verified: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_institution", {
        p_name: input.name,
        p_kind: input.kind,
        p_city: input.city ?? null,
        p_state: input.state ?? null,
        p_contact_email: input.contactEmail ?? null,
      });
      assertOk(error);

      const r = (data ?? {}) as Record<string, unknown>;
      return { institutionId: String(r.institution_id), verified: r.verified === true };
    },

    async myInstitutions(): Promise<Institution[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_institutions", {});
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        institutionId: String(r.institution_id),
        name: str(r.name),
        kind: str(r.kind) as InstitutionKind | null,
        city: str(r.city),
        state: str(r.state),
        contactEmail: str(r.contact_email),
        verified: r.verified === true,
        adminRole: (r.admin_role === "owner" ? "owner" : "staff") as "owner" | "staff",
        cohortCount: num(r.cohort_count),
      }));
    },

    /** Only an owner. Refuses `FORBIDDEN` for staff. */
    async addInstitutionAdmin(
      institutionId: string, userId: string, adminRole: "owner" | "staff" = "staff"
    ): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("add_institution_admin", {
        p_institution_id: institutionId, p_user_id: userId, p_admin_role: adminRole,
      });
      assertOk(error);
    },

    /** Staff only, `platform` scope, and a reason is kept. */
    async adminVerifyInstitution(
      institutionId: string, verified: boolean, reason: string
    ): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_verify_institution", {
        p_institution_id: institutionId, p_verified: verified, p_reason: reason,
      });
      assertOk(error);
    },

    // ── Cohorts ────────────────────────────────────────────────────────

    /** Refuses `VERTICAL_DORMANT` — the same guarantee campaigns have. */
    async createCohort(input: {
      institutionId: string;
      name: string;
      verticalKey: string;
      description?: string | null;
      startsOn?: string | null;
      endsOn?: string | null;
    }): Promise<{ cohortId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_cohort", {
        p_institution_id: input.institutionId,
        p_name: input.name,
        p_vertical_key: input.verticalKey,
        p_description: input.description ?? null,
        p_starts_on: input.startsOn ?? null,
        p_ends_on: input.endsOn ?? null,
      });
      assertOk(error);

      return { cohortId: String((data as Record<string, unknown>)?.cohort_id) };
    },

    async myCohorts(): Promise<Cohort[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_cohorts", {});
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        cohortId: String(r.cohort_id),
        name: str(r.name),
        description: str(r.description),
        verticalKey: str(r.vertical_key),
        status: str(r.status) as CohortStatus | null,
        startsOn: str(r.starts_on),
        endsOn: str(r.ends_on),
        institutionId: String(r.institution_id),
        institutionName: str(r.institution_name),
        institutionKind: str(r.institution_kind) as InstitutionKind | null,
        memberRole: (r.member_role === "mentor" ? "mentor" : "learner") as CohortMemberRole,
        memberStatus: String(r.member_status ?? "admin") as CohortMemberStatus | "admin",
        isAdmin: r.is_admin === true,
        /** 154. Owners choose who runs a cohort; assigned staff only run it. */
        isOwner: r.is_owner === true,
        memberCount: num(r.member_count),
        sessionCount: num(r.session_count),
      }));
    },

    /**
     * ⚠️  Creates an `invited` row and touches nothing else. Being placed on
     *     a roster shows your name to everybody else on it, so it needs an
     *     answer before it counts — the same reasoning as the co-mentor
     *     invitation in 036.
     */
    async inviteToCohort(
      cohortId: string, userId: string, memberRole: CohortMemberRole = "learner"
    ): Promise<{ status: string; changed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("invite_to_cohort", {
        p_cohort_id: cohortId, p_user_id: userId, p_member_role: memberRole,
      });
      assertOk(error);

      const r = (data ?? {}) as Record<string, unknown>;
      return { status: String(r.status ?? "invited"), changed: r.changed === true };
    },

    async respondToCohortInvite(
      cohortId: string, accept: boolean
    ): Promise<{ status: string; changed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("respond_to_cohort_invite", {
        p_cohort_id: cohortId, p_accept: accept,
      });
      assertOk(error);

      const r = (data ?? {}) as Record<string, unknown>;
      return { status: String(r.status ?? ""), changed: r.changed === true };
    },

    /** An admin removes anybody; a member removes themselves. */
    /**
   * Rename, redate or close a cohort (153).
   *
   * Undefined leaves a field alone; an empty `description` clears it. The
   * vertical is deliberately absent — a cohort's track is fixed at creation
   * because the dormant-vertical guarantee is enforced per row.
   */
  async updateCohort(cohortId: string, patch: {
    name?: string;
    description?: string | null;
    startsOn?: string | null;
    endsOn?: string | null;
    status?: "draft" | "active" | "archived";
  }): Promise<void> {
    const sb = await client();
    const { error } = await sb.rpc("update_cohort", {
      p_cohort_id: cohortId,
      p_name: patch.name ?? null,
      p_description: patch.description ?? null,
      p_starts_on: patch.startsOn ?? null,
      p_ends_on: patch.endsOn ?? null,
      p_status: patch.status ?? null,
    });
    assertOk(error);
  },

  // ── How a cohort admits people (156) ───────────────────────────────

  /** The doors on a cohort. Empty for anyone who cannot administer it. */
  async joinPolicies(cohortId: string): Promise<CohortJoinPolicy[]> {
    const sb = await client();
    const { data, error } = await sb.rpc("cohort_join_policy_list", { p_cohort_id: cohortId });
    assertOk(error);
    return asRows<Record<string, unknown>>(data).map((r) => ({
      policyId: String(r.policy_id),
      method: String(r.method) as CohortJoinMethod,
      memberRole: (r.member_role === "mentor" ? "mentor" : "learner") as CohortMemberRole,
      code: str(r.code),
      maxUses: r.max_uses == null ? null : num(r.max_uses),
      uses: num(r.uses),
      expiresAt: str(r.expires_at),
      active: r.active === true,
      createdAt: str(r.created_at),
    }));
  },

  async createJoinPolicy(input: {
    cohortId: string;
    method: CohortJoinMethod;
    memberRole?: CohortMemberRole;
    maxUses?: number | null;
    expiresAt?: string | null;
  }): Promise<{ policyId: string; code: string | null }> {
    const sb = await client();
    const { data, error } = await sb.rpc("create_cohort_join_policy", {
      p_cohort_id: input.cohortId,
      p_method: input.method,
      p_member_role: input.memberRole ?? "learner",
      p_max_uses: input.maxUses ?? null,
      p_expires_at: input.expiresAt ?? null,
    });
    assertOk(error);
    const row = asRows<Record<string, unknown>>(data)[0] ?? {};
    return { policyId: String(row.policy_id), code: str(row.code) };
  },

  async rotateJoinCode(policyId: string): Promise<string> {
    const sb = await client();
    const { data, error } = await sb.rpc("rotate_cohort_join_code", { p_policy_id: policyId });
    assertOk(error);
    return String(data);
  },

  async setJoinPolicyActive(policyId: string, active: boolean): Promise<void> {
    const sb = await client();
    const { error } = await sb.rpc("set_cohort_join_policy_active", {
      p_policy_id: policyId, p_active: active,
    });
    assertOk(error);
  },

  /**
   * Walk through a door. Refuses `JOIN_CODE_INVALID` for every kind of bad
   * code — expired, exhausted, switched off and never-existed answer alike,
   * or this is an oracle for guessing other institutions' codes.
   */
  async redeemJoinCode(code: string): Promise<{
    cohortId: string;
    outcome: "joined" | "pending_approval" | "already_member";
    memberRole: CohortMemberRole;
  }> {
    const sb = await client();
    const { data, error } = await sb.rpc("redeem_cohort_join_code", { p_code: code });
    assertOk(error);
    const row = asRows<Record<string, unknown>>(data)[0] ?? {};
    return {
      cohortId: String(row.cohort_id),
      outcome: String(row.outcome) as "joined" | "pending_approval" | "already_member",
      memberRole: (row.member_role === "mentor" ? "mentor" : "learner") as CohortMemberRole,
    };
  },

  /** Who came in, how and when — the question a rotation makes urgent. */
  async joinLog(cohortId: string, limit = 100): Promise<CohortJoinEvent[]> {
    const sb = await client();
    const { data, error } = await sb.rpc("cohort_join_log", {
      p_cohort_id: cohortId, p_limit: limit,
    });
    assertOk(error);
    return asRows<Record<string, unknown>>(data).map((r) => ({
      userId: String(r.user_id),
      fullName: str(r.full_name),
      method: String(r.method) as CohortJoinMethod,
      memberRole: (r.member_role === "mentor" ? "mentor" : "learner") as CohortMemberRole,
      outcome: String(r.outcome) as "joined" | "pending_approval" | "refused",
      reason: str(r.reason),
      createdAt: str(r.created_at),
    }));
  },

  /**
   * Who runs this cohort (154). Owners are not listed — they administer
   * every cohort of their institution without an assignment.
   */
  async cohortAdmins(cohortId: string): Promise<
    { userId: string; fullName: string | null; assignedAt: string | null }[]
  > {
    const sb = await client();
    const { data, error } = await sb.rpc("cohort_admin_list", { p_cohort_id: cohortId });
    assertOk(error);
    return asRows<Record<string, unknown>>(data).map((r) => ({
      userId: String(r.user_id),
      fullName: str(r.full_name),
      assignedAt: str(r.assigned_at),
    }));
  },

  /** Owner-only. Refuses `FORBIDDEN` for assigned staff. */
  async assignCohortAdmin(cohortId: string, userId: string): Promise<void> {
    const sb = await client();
    const { error } = await sb.rpc("assign_cohort_admin", {
      p_cohort_id: cohortId, p_user_id: userId,
    });
    assertOk(error);
  },

  async removeCohortAdmin(cohortId: string, userId: string): Promise<void> {
    const sb = await client();
    const { error } = await sb.rpc("remove_cohort_admin", {
      p_cohort_id: cohortId, p_user_id: userId,
    });
    assertOk(error);
  },

  async removeCohortMember(cohortId: string, userId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("remove_cohort_member", {
        p_cohort_id: cohortId, p_user_id: userId,
      });
      assertOk(error);
    },

    /** Peers see active members; administrators also see who has not answered. */
    async roster(cohortId: string): Promise<CohortMember[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("cohort_roster", { p_cohort_id: cohortId });
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        userId: String(r.user_id),
        fullName: str(r.full_name),
        memberRole: (r.member_role === "mentor" ? "mentor" : "learner") as CohortMemberRole,
        status: String(r.status) as CohortMemberStatus,
        joinedAt: str(r.joined_at),
        invitedAt: str(r.invited_at),
      }));
    },

    async sessions(cohortId: string): Promise<CohortSession[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("cohort_session_list", { p_cohort_id: cohortId });
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        sessionId: String(r.session_id),
        title: str(r.title),
        status: str(r.status),
        scheduledAt: str(r.scheduled_at),
        sessionTimezone: str(r.session_timezone),
        pricePaise: num(r.price_paise),
        capacity: num(r.capacity),
        mentorId: str(r.mentor_id),
        mentorName: str(r.mentor_name),
        attachedAt: str(r.attached_at),
      }));
    },

    /**
     * 162. Held orders this cohort's staff may return.
     *
     * ⚠️  NOT `payments.orderForSession` IN A LOOP. That reads the table, and
     *     `payment_orders_party_read` grants cohort staff nothing — the loop
     *     returns nulls against real Postgres however well it works offline.
     *     One security-definer call, carrying the same predicates the write
     *     path enforces.
     */
    async refundableOrders(cohortId: string): Promise<CohortRefundableOrder[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("cohort_refundable_orders", { p_cohort_id: cohortId });
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        orderId: String(r.order_id),
        sessionId: String(r.session_id),
        sessionTitle: str(r.session_title),
        learnerId: String(r.learner_id),
        learnerName: str(r.learner_name),
        amountPaise: num(r.amount_paise),
        refundedPaise: num(r.refunded_paise),
        status: str(r.status) ?? "",
        paidAt: str(r.paid_at),
      }));
    },

    /** Which cohorts a session is already shown to. */
    async forSession(sessionId: string): Promise<
      { cohortId: string; name: string | null; institutionName: string | null }[]
    > {
      const sb = await client();
      const { data, error } = await sb.rpc("session_cohorts", { p_session_id: sessionId });
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        cohortId: String(r.cohort_id),
        name: str(r.name),
        institutionName: str(r.institution_name),
      }));
    },

    /**
     * Attaching changes visibility only — every learner still buys their own
     * seat. Refuses `CONFLICT` across tracks and `FORBIDDEN` when the
     * session's mentor is not on the roster.
     */
    async attachSession(cohortId: string, sessionId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("attach_session_to_cohort", {
        p_cohort_id: cohortId, p_session_id: sessionId,
      });
      assertOk(error);
    },

    async detachSession(cohortId: string, sessionId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("detach_session_from_cohort", {
        p_cohort_id: cohortId, p_session_id: sessionId,
      });
      assertOk(error);
    },

    /**
     * ⚠️  Returns id and display name ONLY. Never widen this to email or
     *     phone: it is reachable by anybody who can guess a username, which
     *     is the whole point of usernames existing (034).
     */
    async findByUsername(username: string): Promise<{ userId: string; fullName: string | null } | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("find_profile_by_username", {
        p_username: username,
      });
      assertOk(error);

      const rows = asRows<Record<string, unknown>>(data);
      const first = rows[0];
      return first ? { userId: String(first.user_id), fullName: str(first.full_name) } : null;
    },

    // ═══════════════════════════════════════════════════════════════════
    //  157/158 — WHO SETS THE REFUND TERMS (reads added by 165)
    // ═══════════════════════════════════════════════════════════════════

    /** The institution's own policy. Null when it has never set one. */
    async refundPolicy(institutionId: string): Promise<InstitutionRefundPolicy | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("institution_refund_policy_get", {
        p_institution_id: institutionId,
      });
      assertOk(error);

      const r = asRows<Record<string, unknown>>(data)[0];
      if (!r) return null;
      return {
        allowedTiers: Array.isArray(r.allowed_tiers) ? r.allowed_tiers.map(String) : [],
        requiredTier: str(r.required_tier),
        setBy: str(r.set_by),
        setByName: str(r.set_by_name),
        reason: str(r.reason),
        updatedAt: str(r.updated_at),
      };
    },

    async setRefundPolicy(input: {
      institutionId: string;
      allowedTiers: string[];
      requiredTier?: string | null;
      reason: string;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("set_institution_refund_policy", {
        p_institution_id: input.institutionId,
        p_allowed_tiers: input.allowedTiers,
        p_required_tier: input.requiredTier ?? null,
        p_reason: input.reason,
      });
      assertOk(error);
    },

    // ── Institution-owned teachers ─────────────────────────────────────

    async mentors(institutionId: string): Promise<InstitutionMentor[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("institution_mentor_list", {
        p_institution_id: institutionId,
      });
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        userId: String(r.user_id),
        fullName: str(r.full_name),
        verifiedTitle: str(r.verified_title),
        status: String(r.status) as InstitutionMentor["status"],
        invitedAt: str(r.invited_at),
        respondedAt: str(r.responded_at),
        canSetOwnTerms: r.can_set_own_terms === true,
      }));
    },

    async inviteMentor(institutionId: string, userId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("invite_institution_mentor", {
        p_institution_id: institutionId, p_user_id: userId,
      });
      assertOk(error);
    },

    /** The teacher's own side. Consent, not notification. */
    async myInstitutionInvites(): Promise<MyInstitutionInvite[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_institution_mentor_invites", {});
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        institutionId: String(r.institution_id),
        institutionName: str(r.institution_name),
        institutionKind: str(r.institution_kind),
        verified: r.verified === true,
        status: String(r.status) as MyInstitutionInvite["status"],
        invitedAt: str(r.invited_at),
        invitedByName: str(r.invited_by_name),
      }));
    },

    async respondToInstitutionInvite(institutionId: string, accept: boolean): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("respond_institution_mentor", {
        p_institution_id: institutionId, p_accept: accept,
      });
      assertOk(error);
    },

    async removeMentor(institutionId: string, userId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("remove_institution_mentor", {
        p_institution_id: institutionId, p_user_id: userId,
      });
      assertOk(error);
    },

    // ── Delegation: the college asks, staff decide ─────────────────────

    async delegationRequests(institutionId: string): Promise<DelegationRequest[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("delegation_requests_for_institution", {
        p_institution_id: institutionId,
      });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map(toDelegationRequest);
    },

    async requestDelegation(input: {
      institutionId: string; mentorId: string; reason: string;
    }): Promise<{ requestId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_refund_policy_delegation", {
        p_institution_id: input.institutionId,
        p_mentor_id: input.mentorId,
        p_reason: input.reason,
      });
      assertOk(error);
      return { requestId: String(data) };
    },

    async withdrawDelegation(requestId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("withdraw_refund_policy_delegation", {
        p_request_id: requestId,
      });
      assertOk(error);
    },

    async adminDelegationRequests(status: string | null = "pending"): Promise<AdminDelegationRequest[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_delegation_requests", { p_status: status });
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        ...toDelegationRequest(r),
        institutionId: String(r.institution_id),
        institutionName: str(r.institution_name),
        institutionVerified: r.institution_verified === true,
        mentorTitle: str(r.mentor_title),
        requestedByName: str(r.requested_by_name),
        mentorCanSetPolicy: r.mentor_can_set_policy === true,
      }));
    },

    async decideDelegation(requestId: string, approve: boolean, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("decide_refund_policy_delegation", {
        p_request_id: requestId, p_approve: approve, p_reason: reason,
      });
      assertOk(error);
    },

    // ── Per-class terms inside a cohort ────────────────────────────────

    /**
     * Who owns the terms on this class, and why.
     *
     * The `detail` string is rendered verbatim: it is the database's own
     * explanation of a rule with four outcomes, and paraphrasing it in the UI
     * would give us two versions of the answer that can drift apart.
     */
    async refundTermsOwner(sessionId: string, cohortId: string): Promise<RefundTermsOwner> {
      const sb = await client();
      const { data, error } = await sb.rpc("refund_terms_owner", {
        p_session_id: sessionId, p_cohort_id: cohortId,
      });
      assertOk(error);

      const r = asRows<Record<string, unknown>>(data)[0] ?? {};
      return {
        owner: (["mentor", "institution", "both", "platform"].includes(String(r.owner))
          ? String(r.owner) : "mentor") as RefundTermsOwner["owner"],
        institutionId: str(r.institution_id),
        detail: String(r.detail ?? ""),
      };
    },

    async classTermsState(cohortId: string, sessionId: string): Promise<ClassTermsState> {
      const sb = await client();
      const { data, error } = await sb.rpc("cohort_class_terms_state", {
        p_cohort_id: cohortId, p_session_id: sessionId,
      });
      assertOk(error);
      return (data == null ? "not_proposed" : String(data)) as ClassTermsState;
    },

    async proposeClassTerms(cohortId: string, sessionId: string, tier: string): Promise<ClassTermsState> {
      const sb = await client();
      const { data, error } = await sb.rpc("propose_cohort_class_terms", {
        p_cohort_id: cohortId, p_session_id: sessionId, p_tier: tier,
      });
      assertOk(error);
      return String(data) as ClassTermsState;
    },

    async agreeClassTerms(cohortId: string, sessionId: string): Promise<ClassTermsState> {
      const sb = await client();
      const { data, error } = await sb.rpc("agree_cohort_class_terms", {
        p_cohort_id: cohortId, p_session_id: sessionId,
      });
      assertOk(error);
      return String(data) as ClassTermsState;
    },

    async escalateClassTerms(cohortId: string, sessionId: string, reason: string): Promise<ClassTermsState> {
      const sb = await client();
      const { data, error } = await sb.rpc("escalate_cohort_class_terms", {
        p_cohort_id: cohortId, p_session_id: sessionId, p_reason: reason,
      });
      assertOk(error);
      return String(data) as ClassTermsState;
    },

    async arbitrateClassTerms(input: {
      cohortId: string; sessionId: string; tier: string; reason: string;
    }): Promise<ClassTermsState> {
      const sb = await client();
      const { data, error } = await sb.rpc("arbitrate_cohort_class_terms", {
        p_cohort_id: input.cohortId, p_session_id: input.sessionId,
        p_tier: input.tier, p_reason: input.reason,
      });
      assertOk(error);
      return String(data) as ClassTermsState;
    },

    async escalatedClassTerms(): Promise<EscalatedClassTerms[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_escalated_class_terms", {});
      assertOk(error);

      return asRows<Record<string, unknown>>(data).map((r) => ({
        cohortId: String(r.cohort_id),
        cohortName: str(r.cohort_name),
        institutionName: str(r.institution_name),
        sessionId: String(r.session_id),
        sessionTitle: str(r.session_title),
        mentorId: String(r.mentor_id),
        mentorName: str(r.mentor_name),
        mentorIsOwnTeacher: r.mentor_is_own_teacher === true,
        proposedTier: str(r.proposed_tier),
        proposedByName: str(r.proposed_by_name),
        mentorAgreed: r.mentor_agreed === true,
        institutionAgreed: r.institution_agreed === true,
        escalatedAt: str(r.escalated_at),
        escalatedByName: str(r.escalated_by_name),
        escalationReason: str(r.escalation_reason),
      }));
    },
  };
}

/** Shared by the institution's own view and the staff queue. */
function toDelegationRequest(r: Record<string, unknown>): DelegationRequest {
  return {
    id: String(r.id),
    mentorId: String(r.mentor_id),
    mentorName: str(r.mentor_name),
    status: String(r.status) as DelegationRequest["status"],
    requestReason: String(r.request_reason ?? ""),
    requestedAt: str(r.requested_at),
    decisionReason: str(r.decision_reason),
    decidedAt: str(r.decided_at),
  };
}
