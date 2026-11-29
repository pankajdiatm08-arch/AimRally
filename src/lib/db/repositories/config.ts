/** Audience-aware feature flags, learning tracks and shared rate limits. */
import type { EffectiveFeatureFlagRow, FeatureFlagOverrideRow, FeatureFlagRow, LearningCategoryRow, VerticalRow } from "../rows";
import type {
  ContactSettings, EffectiveFeatureFlag, FeatureFlagCategory, FeatureFlagLifecycle, FeatureFlagRecord,
  FeatureFlagRisk, FeatureFlagUserOverride, LandingSettings, LearningCategoryRecord, Role, VerticalCategory, VerticalRecord,
} from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
const category = (v: string | null): FeatureFlagCategory =>
  (["learning","delivery","money","trust","growth","support","operations","experimental"] as string[]).includes(v ?? "")
    ? v as FeatureFlagCategory : "operations";
const risk = (v: string | null): FeatureFlagRisk => v === "medium" || v === "high" ? v : "low";
const lifecycle = (v: string | null): FeatureFlagLifecycle => v === "beta" || v === "planned" ? v : "active";

/** What the page did before 262 made it a setting; what a missing row reads as. */
const LANDING_DEFAULT: VerticalCategory = "exam";
const categoryKey = (value: unknown): string | null => {
  const key = typeof value === "string" ? value.trim() : "";
  return /^[a-z][a-z0-9_]{2,39}$/.test(key) ? key : null;
};
const vertical = (r: VerticalRow): VerticalRecord => ({
  key: r.key,
  label: r.label,
  category: r.category,
  enabled: r.enabled,
  sortOrder: r.sort_order,
  requiresFeatureFlag: typeof r.config?.requiresFeatureFlag === "string" ? r.config.requiresFeatureFlag : null,
  searchExample: typeof r.config?.searchExample === "string" ? r.config.searchExample : null,
  creatorReachEligible: r.creator_reach_eligible === true,
});
const learningCategory = (r: LearningCategoryRow): LearningCategoryRecord => ({
  key: r.key,
  label: r.label,
  sortOrder: r.sort_order,
  active: r.active,
});

export function configRepo(client: ClientGetter) {
  return {
    async listFlags(): Promise<FeatureFlagRecord[]> {
      const sb = await client();
      const { data, error } = await sb.from("feature_flags")
        .select("key,label,enabled,rollout,learner_enabled,mentor_enabled,anonymous_enabled,description,category,risk_level,lifecycle,is_guardrail,is_connected,parent_key,updated_at,updated_by")
        .order("category").order("label");
      assertOk(error);
      return asRows<FeatureFlagRow>(data).map((r) => ({
        key: r.key, label: r.label ?? r.key, enabled: r.enabled,
        // Derived from `enabled` when absent, so a database still on 124
        // reads as the two states it actually has rather than as 'all'.
        rollout: r.rollout === "none" || r.rollout === "listed" || r.rollout === "all"
          ? r.rollout
          : r.enabled ? "all" : "none",
        // ⚠️  NOT coalesced to `r.enabled`. null IS the answer "follows the
        //     master switch" — collapsing it into a same-looking boolean is
        //     the bug that made the console unable to show inheritance.
        learnerEnabled: r.learner_enabled,
        mentorEnabled: r.mentor_enabled,
        anonymousEnabled: r.anonymous_enabled,
        description: r.description, category: category(r.category), riskLevel: risk(r.risk_level),
        lifecycle: lifecycle(r.lifecycle), isGuardrail: r.is_guardrail ?? false,
        isConnected: r.is_connected ?? true,
        // ⚠️  `""` IS NOT A PARENT. The CSV driver returns a blank cell as an
        //     empty string, and treating that as a key would have the console
        //     claim every root flag is suppressed by a flag called "".
        parentKey: r.parent_key == null || String(r.parent_key).trim() === ""
          ? null
          : String(r.parent_key),
        updatedAt: r.updated_at, updatedBy: r.updated_by,
      }));
    },
    async effectiveFlags(role: Role | null = null): Promise<EffectiveFeatureFlag[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("feature_flags_for_current_user", { p_role: role });
      assertOk(error);
      return asRows<EffectiveFeatureFlagRow>(data).map((r) => ({
        key: r.key, enabled: r.enabled,
        // ⚠️  `parent_off` (164) MUST BE IN THIS LIST. Anything unrecognised
        //     falls through to "master" below, which would tell an admin the
        //     master switch decided when a PARENT flag did — the one piece of
        //     information that explains a row reading false while its own
        //     value is true.
        source: (["master_off","user_override","not_on_list","anonymous","learner","mentor","master","parent_off"].includes(r.source)
          ? r.source : "master") as EffectiveFeatureFlag["source"],
      }));
    },
    /** Resolve a flag for a named recipient. Used by background delivery where auth.uid() is not the recipient. */
    async flagForUser(key: string, userId: string, role: Role | null = null): Promise<{ enabled: boolean; source: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("feature_flag_for_user", {
        p_key: key, p_user_id: userId, p_role: role,
      });
      assertOk(error);
      const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
      const row = rows[0] ?? {};
      return { enabled: row.enabled === true, source: String(row.source ?? "master") };
    },
    async runtimeTerminology(role: Role | null = null): Promise<Record<string,string>> {
      const sb = await client();
      const { data, error } = await sb.rpc("effective_runtime_terminology", { p_role: role });
      assertOk(error);
      const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
      return Object.fromEntries(rows.map((r) => [String(r.key ?? ""), String(r.value ?? "")]).filter(([k]) => k));
    },
    async runtimeTerminologySettings(): Promise<Record<string,string>> {
      const sb = await client();
      const { data, error } = await sb.from("runtime_terminology").select("key,value").order("key");
      assertOk(error);
      const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
      return Object.fromEntries(rows.map((r) => [String(r.key ?? ""), String(r.value ?? "")]).filter(([k]) => k));
    },
    async updateRuntimeTerminology(values: Record<string,string>, reason: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_update_runtime_terminology", { p_values: values, p_reason: reason });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return Number(row.updated ?? 0);
    },

    /**
     * Brand text, logo path and theme tokens an admin has overridden (177).
     *
     * ⚠️  AN EMPTY RESULT MEANS "USE THE COMPILED DEFAULTS", NOT "NO BRAND".
     *
     *     The table starts empty and stays empty until somebody changes
     *     something, so the common case returns `{}` and the caller falls
     *     back to `@/config/brand`. Treating an absent key as an empty string
     *     would blank the product's name on a fresh install.
     */
    async runtimeBranding(): Promise<Record<string,string>> {
      const sb = await client();
      const { data, error } = await sb.rpc("effective_runtime_branding", {});
      assertOk(error);
      const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
      return Object.fromEntries(
        rows.map((r) => [String(r.key ?? ""), String(r.value ?? "")]).filter(([k, v]) => k && v)
      );
    },

    /** One key at a time: a partial failure must not leave the palette half-applied. */
    async setBranding(key: string, value: string | null, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_branding", {
        p_key: key, p_value: value, p_reason: reason,
      });
      assertOk(error);
    },

    async listVerticals(includeDisabled = false): Promise<VerticalRecord[]> {
      const sb = await client();
      let q = sb.from("verticals").select("key,label,category,enabled,sort_order,creator_reach_eligible,config").order("sort_order");
      if (!includeDisabled) q = q.eq("enabled", true);
      const { data, error } = await q; assertOk(error);
      return asRows<VerticalRow>(data).map(vertical);
    },
    /** Active categories are public catalogue metadata; platform staff can also inspect staged rows. */
    async listLearningCategories(includeInactive = false): Promise<LearningCategoryRecord[]> {
      const sb = await client();
      let q = sb.from("learning_categories").select("key,label,sort_order,active").order("sort_order").order("label");
      if (!includeInactive) q = q.eq("active", true);
      const { data, error } = await q; assertOk(error);
      return asRows<LearningCategoryRow>(data).map(learningCategory);
    },
    /** Platform-only in SQL. A new category starts inactive; a stable key cannot be renamed. */
    async upsertLearningCategory(input: { key: string; label: string; sortOrder: number; active: boolean; reason: string }): Promise<LearningCategoryRecord> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_upsert_learning_category", {
        p_key: input.key,
        p_label: input.label,
        p_sort_order: input.sortOrder,
        p_active: input.active,
        p_reason: input.reason,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        key: categoryKey(row.key) ?? input.key,
        label: typeof row.label === "string" ? row.label : input.label,
        sortOrder: Number(row.sortOrder ?? input.sortOrder),
        active: row.active === true,
      };
    },
    /** Creates a dormant track only. Its separate release still goes through Release controls. */
    async createLearningTrack(input: { key: string; label: string; category: string; sortOrder: number; reason: string }): Promise<VerticalRecord> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_create_learning_track", {
        p_key: input.key,
        p_label: input.label,
        p_category: input.category,
        p_sort_order: input.sortOrder,
        p_reason: input.reason,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        key: typeof row.key === "string" ? row.key : input.key,
        label: typeof row.label === "string" ? row.label : input.label,
        category: categoryKey(row.category) ?? input.category,
        enabled: row.enabled === true,
        sortOrder: Number(row.sortOrder ?? input.sortOrder),
        requiresFeatureFlag: null,
        searchExample: null,
        creatorReachEligible: false,
      };
    },
    /**
     * Allows a reviewed *track* (not a raw profile field) to appear as an
     * anonymous campaign-audience segment. Platform-only in SQL and audited.
     */
    async setLearningTrackCreatorReachEligible(input: { key: string; eligible: boolean; reason: string }): Promise<{ key: string; creatorReachEligible: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_vertical_creator_reach_eligible", {
        p_key: input.key,
        p_eligible: input.eligible,
        p_reason: input.reason,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        key: typeof row.key === "string" ? row.key : input.key,
        creatorReachEligible: row.creatorReachEligible === true || row.creator_reach_eligible === true,
      };
    },
    async setFlag(scope: "flag" | "vertical", key: string, enabled: boolean, reason: string) {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_flag", { p_scope:scope,p_key:key,p_enabled:enabled,p_reason:reason });
      assertOk(error); return (data ?? { scope,key,enabled }) as { scope:string;key:string;enabled:boolean };
    },
    /** `enabled: null` resets the audience to "follow the master switch" — only valid off `global`. */
    async setFlagAudience(input: { key:string; audience:"global"|"learner"|"mentor"|"anonymous"; enabled:boolean|null; reason:string }) {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_flag_audience", {
        p_key:input.key,p_audience:input.audience,p_enabled:input.enabled,p_reason:input.reason,
      });
      assertOk(error); return (data ?? input) as { key:string;audience:string;enabled:boolean|null };
    },
    async setFlagUserOverrides(input: { key:string; identifiers:string[]; action:"set_on"|"set_off"|"clear"; reason:string }): Promise<{ resolved:{userId:string;username:string|null;fullName:string|null;action:string}[]; unresolved:string[]; ambiguous:string[] }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_flag_user_overrides", {
        p_key:input.key,p_identifiers:input.identifiers,p_action:input.action,p_reason:input.reason,
      });
      assertOk(error); const r=(data ?? {}) as Record<string,unknown>;
      return {
        resolved:Array.isArray(r.resolved) ? r.resolved as {userId:string;username:string|null;fullName:string|null;action:string}[] : [],
        unresolved:Array.isArray(r.unresolved) ? r.unresolved.map(String) : [],
        // One identifier matching two people is refused, not guessed — the
        // console has to be able to say which ones, or the admin is left
        // believing it worked. See migration 125.
        ambiguous:Array.isArray(r.ambiguous) ? r.ambiguous.map(String) : [],
      };
    },
    async setFlagRollout(input: { key:string; rollout:"none"|"listed"|"all"; reason:string }): Promise<{ key:string; rollout:string; listedUsers:number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_flag_rollout", {
        p_key:input.key,p_rollout:input.rollout,p_reason:input.reason,
      });
      assertOk(error); const r=(data ?? {}) as Record<string,unknown>;
      return { key:String(r.key ?? input.key), rollout:String(r.rollout ?? input.rollout), listedUsers:Number(r.listedUsers ?? 0) };
    },
    async flagOverrides(key: string): Promise<FeatureFlagUserOverride[]> {
      const sb = await client(); const { data,error } = await sb.rpc("admin_flag_overrides",{p_key:key}); assertOk(error);
      return asRows<FeatureFlagOverrideRow>(data).map((r)=>({userId:r.user_id,username:r.username,fullName:r.full_name,email:r.email,enabled:r.enabled,reason:r.reason,updatedAt:r.updated_at}));
    },

    async consumeRateLimit(input: { bucket:string; subject:string; max:number; windowSeconds:number }) {
      const sb=await client(); const {data,error}=await sb.rpc("consume_rate_limit",{p_bucket:input.bucket,p_subject:input.subject,p_max:input.max,p_window_seconds:input.windowSeconds}); assertOk(error);
      const r=(data??{}) as Record<string,unknown>; return {allowed:r.allowed===true,remaining:Number(r.remaining??0),retryAfterSeconds:Number(r.retry_after_seconds??0)};
    },
    async pruneRateLimits(): Promise<number> { const sb=await client(); const {data,error}=await sb.rpc("prune_rate_limits",{}); if(error)return 0; return Number(data??0); },

    /**
     * How long a session may sit idle, and how long the warning stays
     * answerable (migration 147). Read on every keep-alive, so it is a
     * single-row select rather than an RPC.
     */
    async sessionTimeout(): Promise<{ idleMinutes: number; graceMinutes: number }> {
      const sb = await client();
      const { data, error } = await sb.from("session_timeout_settings")
        .select("idle_minutes,grace_minutes").eq("id", 1).maybeSingle();
      assertOk(error);
      const row = (data ?? {}) as { idle_minutes?: number; grace_minutes?: number };
      // Column defaults, not zeroes: a missing row must not become "times
      // out immediately", which is what Number(undefined ?? 0) would give.
      return {
        idleMinutes: Number(row.idle_minutes ?? 20),
        graceMinutes: Number(row.grace_minutes ?? 5),
      };
    },

    async adminSetSessionTimeout(input: { idleMinutes: number; graceMinutes: number; reason: string }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_session_timeout", {
        p_idle_minutes: input.idleMinutes,
        p_grace_minutes: input.graceMinutes,
        p_reason: input.reason,
      });
      assertOk(error);
    },

    /**
     * 262. Which field the signed-out landing page features. A plain
     * single-row read (`landing_settings_read` is `using (true)`), like
     * `sessionTimeout` above, because the landing page reads it signed out.
     *
     * ⚠️  NEVER THROWS. This is the home page, and what it decides is an
     *     ORDER (rule 7: fail open only on cosmetics). An error or a missing
     *     row reads as 'exam', which is what the page did before this was a
     *     setting; a stored NULL is honoured as "no featured field".
     */
    async landingSettings(): Promise<LandingSettings> {
      const sb = await client();
      const { data, error } = await sb.from("landing_settings")
        .select("featured_category").eq("id", true).maybeSingle();
      if (error || !data) return { featuredCategory: LANDING_DEFAULT };
      const v = (data as { featured_category?: unknown }).featured_category;
      if (v === null || v === undefined || v === "") return { featuredCategory: null };
      return {
        featuredCategory: categoryKey(v),
      };
    },

    /** 262. Platform scope, a reason, an audit row — all enforced in the database. */
    async setLandingFeaturedCategory(category: VerticalCategory | null, reason: string): Promise<LandingSettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_landing_featured_category", {
        p_category: category, p_reason: reason,
      });
      assertOk(error);
      const v = (data as { featuredCategory?: unknown } | null)?.featuredCategory;
      return {
        featuredCategory: categoryKey(v),
      };
    },

    /**
     * 284. The published contact details — a plain single-row read
     * (`contact_settings_read` is `using (true)`), because /contact is read
     * signed out.
     *
     * ⚠️  NEVER THROWS. An unreadable row reads as "nothing set", and the
     *     page then falls back to the brand support email. A contact page
     *     that errors is worse than one that shows less.
     */
    async contactSettings(): Promise<ContactSettings> {
      const empty: ContactSettings = { supportEmail: null, supportPhone: null, postalAddress: null };
      try {
        const sb = await client();
        const { data, error } = await sb.from("contact_settings")
          .select("support_email,support_phone,postal_address").eq("id", true).maybeSingle();
        if (error || !data) return empty;
        const row = data as { support_email?: unknown; support_phone?: unknown; postal_address?: unknown };
        const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
        return {
          supportEmail: text(row.support_email),
          supportPhone: text(row.support_phone),
          postalAddress: text(row.postal_address),
        };
      } catch {
        return empty;
      }
    },

    /** 284. Platform scope, a reason, an audit row — all enforced in the database. */
    async setContactSettings(input: ContactSettings & { reason: string }): Promise<ContactSettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_contact_settings", {
        p_support_email: input.supportEmail, p_support_phone: input.supportPhone,
        p_postal_address: input.postalAddress, p_reason: input.reason,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
      return { supportEmail: text(r.supportEmail), supportPhone: text(r.supportPhone), postalAddress: text(r.postalAddress) };
    },
  };
}
export type ConfigRepo = ReturnType<typeof configRepo>;
