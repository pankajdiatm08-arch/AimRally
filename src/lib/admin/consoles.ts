import type { Terms } from "@/config/terminology";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ADMIN CONSOLE INDEX — ONE LIST, TWO SURFACES
 * ═══════════════════════════════════════════════════════════════════════
 *  There are 24 admin pages, no `/admin` index and no `/admin/layout.tsx`.
 *  Reaching any console meant opening the header dropdown or knowing the
 *  URL — `AdminNav.tsx`'s own header records that before it existed there
 *  were "zero links in the header" and an admin "had no way to discover a
 *  single one of these screens".
 *
 *  ⚠️  EXTRACTED RATHER THAN COPIED. The list was a component-local `const`
 *      inside `AdminNav`. An index page that re-declared it would drift
 *      within a sprint — one surface gaining a console the other never
 *      shows is exactly the discoverability problem again, one level up.
 *
 *  ⚠️  A FUNCTION OF `terms`, NOT A CONSTANT. Several labels use the runtime
 *      terminology ("Learning Partner credential review"), which is
 *      operator-editable at runtime, so the list cannot be frozen at module
 *      load.
 *
 *  ⚠️  GROUPING IS FOR THE READER, NOT FOR AUTHORISATION. Every destination
 *      still enforces its own scope server-side and EXPLAINS a missing one
 *      rather than hiding — `/admin/payouts` says "you need the finance
 *      scope". Showing every console and letting the destination refuse is
 *      the pattern used throughout this codebase: a control that vanishes
 *      reads as a bug, a control that explains itself reads as a permission.
 */
export type AdminConsole = {
  href: string;
  label: string;
  hint: string;
  /**
   * A console that belongs to a feature which ships OFF. While that flag is
   * off for the viewer the entry is absent from both surfaces, so switching
   * a new feature on is the only thing that adds it to existing navigation.
   * The page itself stays reachable by URL and states the flag's position.
   */
  flag?: string;
};
export type AdminConsoleGroup = { title: string; blurb: string; consoles: AdminConsole[] };
/** Resolved flags for the viewer. Omitted → every flagged console is hidden (fails closed). */
export type ConsoleFlags = Readonly<Record<string, boolean | undefined>>;

export function adminConsoleGroups(terms: Terms, flags: ConsoleFlags = {}): AdminConsoleGroup[] {
  return allConsoleGroups(terms)
    .map((g) => ({ ...g, consoles: g.consoles.filter((c) => !c.flag || flags[c.flag] === true) }))
    .filter((g) => g.consoles.length > 0);
}

function allConsoleGroups(terms: Terms): AdminConsoleGroup[] {
  return [
    {
      title: "Money",
      blurb: "Anything that moves funds, or decides who may move them.",
      consoles: [
        { href: "/admin/payouts", label: "Release payouts", hint: `Held funds on delivered ${terms.sessionsLower}` },
        { href: "/admin/refunds", label: "Refund controls", hint: "Who may refund, who may set terms, and the rail" },
        { href: "/admin/commission", label: "Commission rules", hint: "Priority-based global, track, partner and session take-rate rules" },
        // This is a control plane, not a customer surface. It remains in
        // navigation while the customer feature is off so admins can prepare
        // terms and respond to a rights issue without first exposing sales.
        { href: "/admin/recording-downloads", label: "Recording downloads", hint: "Rights review and personal offline-copy terms; customer rollout stays separately gated" },
        { href: "/admin/payout-onboarding", label: "Payout onboarding", hint: "Record Razorpay linked-account and KYC status" },
        { href: "/admin/gst-limit", label: "GST limit tracker", hint: "Sales this financial year against the GST registration threshold" },
      ],
    },
    {
      title: "Configuration",
      blurb: "Runtime switches. These take effect without a deploy.",
      consoles: [
        { href: "/admin/flags", label: "Feature flags", hint: "Master, audience, and per-user overrides" },
        { href: "/admin/terminology", label: "Terminology", hint: "Audience-targeted public nouns without changing internal roles" },
        { href: "/admin/branding", label: "Brand and theme", hint: "Product name, slogan, logo and palette — no deploy needed" },
        { href: "/admin/contact", label: "Contact details", hint: "Support email, phone and postal address on the public contact page — audited, no deploy" },
        { href: "/admin/onboarding", label: "Onboarding", hint: "Required fields and contextual signup questions" },
        { href: "/admin/seasonal", label: "Seasonal spotlights", hint: "Source-attributed exam, application and hiring moments" },
        { href: "/admin/media-budget", label: "Live media budget", hint: "Hard monthly ceiling with video → audio → text fallback" },
        { href: "/admin/recording-retention", label: "Recording retention", hint: "Hosted class-recording lifetime and private-file cleanup" },
      ],
    },
    {
      title: "Trust and safety",
      blurb: "Everything where a human decides whether something is allowed to stand.",
      consoles: [
        { href: "/admin/queue", label: "Operations queue", hint: "Everything waiting on a human" },
        { href: "/admin/verifications", label: "Verifications", hint: `${terms.partner} credential review` },
        { href: "/admin/partner-onboarding", label: `How new ${terms.partnersLower} join`, hint: "Documents, one-tap approval or instant; per-track proof; record checks shown as badges" },
        { href: "/admin/learner-credentials", label: `${terms.learner} credentials`, hint: "DigiLocker and external-evidence review" },
        { href: "/admin/profile-links", label: "Profile links", hint: "Allowlisted links pending review" },
        { href: "/admin/media", label: "Photograph review", hint: "Profile photographs waiting to be approved — reviewing an image, not an identity" },
        { href: "/admin/reconciliation", label: "Reconciliation", hint: "Daily ledger against the aggregator, plus orders no webhook can reach" },
        // 214. Not gated on `enablePoolFaq`, for the same reason
        // /admin/media is not gated on `enableProfilePhotos`: switching
        // the feature off does not un-write what is already pending.
        { href: "/admin/faq-review", label: "FAQ review", hint: "Answers that mention a guaranteed outcome or trip the off-platform scan" },
        { href: "/admin/reviews", label: "Reported reviews", hint: "Reviews flagged for a safety decision" },
        { href: "/admin/topics", label: "Topic moderation", hint: "Topics from creators currently under review" },
        { href: "/admin/support", label: "Support conversations", hint: "The contact-centre inbox" },
      ],
    },
    {
      title: "Discovery",
      blurb: "How learners find things, and how those things are named.",
      consoles: [
        { href: "/admin/search-synonyms", label: "Search synonyms", hint: "Terms that should match each other, e.g. CV / resume" },
        // Taxonomy authoring ships off. Once a platform admin enables it, this
        // entry appears in both admin navigation surfaces without a deploy;
        // the page and API independently check the same effective admin flag.
        { href: "/admin/learning-catalog", label: "Learning catalog", hint: "Prepare categories and dormant learning tracks", flag: "enableAdminManagedTaxonomy" },
        { href: "/admin/topics/merge", label: "Merge topics", hint: "Combine a near-duplicate into its survivor" },
        { href: "/admin/analytics", label: "Product insights", hint: "First-party funnel and activity metrics" },
        // 228. The PAGE is not gated, like /admin/faq-review: the catalog is
        // built before organisers are switched on, and pending suggestions
        // stay reviewable after a switch-off. The ENTRY is, so a feature that
        // ships off adds nothing to existing navigation (owner, 3 Oct 2026).
        // To build the catalog first: rollout `all` with all three audiences
        // off reaches staff only, or `listed` with a per-user override.
        { href: "/admin/promotion-channels", label: "Promotion channels", hint: "Public places organisers may share a pool, and suggestions waiting for review", flag: "enablePromoteChannels" },
        // 235. Entry gated like Promote's: a feature that ships off adds nothing to navigation.
        { href: "/admin/demand-signals", label: "Demand signals", hint: "Posts asking for a pool, imports, and the multilingual vocabulary the matcher reads", flag: "enableCampaignDemandSignals" },
      ],
    },
    /*
     * ⚠️  LEADOPS IS DELIBERATELY ABSENT FROM THIS LIST, AND FROM /admin
     *     ENTIRELY.
     *
     *     It lives at `/sales`, behind its own credential gate, and is
     *     not an admin console. A `growth` group was briefly added here
     *     and then withdrawn on the owner's instruction: LeadOps must
     *     not appear in admin navigation or be reachable from an admin
     *     page. It is also the only surface in the product whose tables
     *     no admin scope can read — RLS with no policy at all.
     */
    {
      title: "Tooling",
      blurb: "Lower environments only.",
      consoles: [
        { href: "/admin/test-lab", label: "Test Lab", hint: "Create a persona in any state — mock mode only" },
      ],
    },
  ];
}

/** Flat list, for the header dropdown where grouping would cost a click. */
export function adminConsoles(terms: Terms, flags: ConsoleFlags = {}): AdminConsole[] {
  return adminConsoleGroups(terms, flags).flatMap((g) => g.consoles);
}
