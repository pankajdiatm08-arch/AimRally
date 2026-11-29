/**
 * Canonical presentation terminology.
 *
 * Stable database roles, API paths, column names and audit actions deliberately
 * remain `mentor`, `learner`, `session`, `campaign`, etc. Runtime wording may
 * replace only the presentation layer when `enableRuntimeTerminology` resolves
 * ON for the current anonymous/learner/Learning-Partner/user-id audience.
 */
export type Terms = {
  partner: string; partnerLower: string; partners: string; partnersLower: string;
  advisor: string; advisorLower: string; advisors: string; advisorsLower: string;
  learner: string; learnerLower: string; learners: string; learnersLower: string;
  session: string; sessionLower: string; sessions: string; sessionsLower: string;
  classLabel: string; classLower: string; classes: string; classesLower: string;
  campaign: string; campaignLower: string; campaigns: string; campaignsLower: string;
  pool: string; poolLower: string; pools: string; poolsLower: string;
  workshop: string; workshopLower: string; workshops: string; workshopsLower: string;
  webinar: string; webinarLower: string; webinars: string; webinarsLower: string;
};

const env = (key: string, fallback: string) => process.env[key]?.trim() || fallback;

const raw = {
  partner: env("NEXT_PUBLIC_PARTNER_LABEL", "Learning Partner"),
  partners: env("NEXT_PUBLIC_PARTNER_LABEL_PLURAL", "Learning Partners"),
  advisor: env("NEXT_PUBLIC_ADVISOR_LABEL", "Industry Advisor"),
  advisors: env("NEXT_PUBLIC_ADVISOR_LABEL_PLURAL", "Industry Advisors"),
  learner: env("NEXT_PUBLIC_LEARNER_LABEL", "Learner"),
  learners: env("NEXT_PUBLIC_LEARNER_LABEL_PLURAL", "Learners"),
  session: env("NEXT_PUBLIC_SESSION_LABEL", "Session"),
  sessions: env("NEXT_PUBLIC_SESSION_LABEL_PLURAL", "Sessions"),
  classLabel: env("NEXT_PUBLIC_CLASS_LABEL", "Class"),
  classes: env("NEXT_PUBLIC_CLASS_LABEL_PLURAL", "Classes"),
  /**
   * ⚠️  "ASPIRANT" AND "QUALIFIER" WERE CONSIDERED AND REJECTED. Do not
   *     re-open this without reading the reason.
   *
   *     `runtime_terminology.key` is a PRIMARY KEY (098) — these values are
   *     ONE GLOBAL SET, not per-audience. Only the `enableRuntimeTerminology`
   *     flag is audience-targeted. So there is nowhere to hide an exam-only
   *     word: "Qualifier" is meaningless for a wellness or vocational
   *     partner and "Aspirant" only fits exam verticals, so adopting them
   *     breaks four domains in the schema to serve one.
   *
   * ⚠️  "Learning request" / "Learning pool" ARE STILL THE WRONG WORDS.
   *     "Batch" is what this mechanic actually is and it survives every
   *     vertical — coaching, gyms, yoga and vocational courses all run
   *     batches. The rename has NOT been done because it is not a config
   *     change: ~50 hardcoded "learning pool" literals exist across ~20
   *     files, most without `terms` in scope, and `notifications/templates.ts`
   *     hardcodes it 14 times without importing the terminology system at
   *     all — so an operator who renames this in /admin/terminology today
   *     still gets "learning pool" in every notification. Fix the literals
   *     and templates.ts in one pass, then change these two defaults.
   */
  campaign: env("NEXT_PUBLIC_CAMPAIGN_LABEL", "Learning request"),
  campaigns: env("NEXT_PUBLIC_CAMPAIGN_LABEL_PLURAL", "Learning requests"),
  pool: env("NEXT_PUBLIC_POOL_LABEL", "Learning pool"),
  pools: env("NEXT_PUBLIC_POOL_LABEL_PLURAL", "Learning pools"),
  workshop: env("NEXT_PUBLIC_WORKSHOP_LABEL", "Hands-on Workshop"),
  workshops: env("NEXT_PUBLIC_WORKSHOP_LABEL_PLURAL", "Hands-on Workshops"),
  webinar: env("NEXT_PUBLIC_WEBINAR_LABEL", "Webinar"),
  webinars: env("NEXT_PUBLIC_WEBINAR_LABEL_PLURAL", "Webinars"),
};

type RawTerms = typeof raw;

function expand(v: RawTerms): Terms {
  const lower = (value: string) => value.toLocaleLowerCase("en-IN");
  return {
    ...v,
    partnerLower: lower(v.partner), partnersLower: lower(v.partners),
    advisorLower: lower(v.advisor), advisorsLower: lower(v.advisors),
    learnerLower: lower(v.learner), learnersLower: lower(v.learners),
    sessionLower: lower(v.session), sessionsLower: lower(v.sessions),
    classLower: lower(v.classLabel), classesLower: lower(v.classes),
    campaignLower: lower(v.campaign), campaignsLower: lower(v.campaigns),
    poolLower: lower(v.pool), poolsLower: lower(v.pools),
    workshopLower: lower(v.workshop), workshopsLower: lower(v.workshops),
    webinarLower: lower(v.webinar), webinarsLower: lower(v.webinars),
  };
}

/** Request-unaware fallback used by logs, tests and metadata generation. */
export const terms: Terms = expand(raw);

/** Map the runtime key/value projection returned by effective_runtime_terminology. */
export function termsFromRecord(record: Record<string, string> | null | undefined): Terms {
  if (!record) return terms;
  return expand({
    partner: record.partner || terms.partner,
    partners: record.partners || terms.partners,
    advisor: record.advisor || terms.advisor,
    advisors: record.advisors || terms.advisors,
    learner: record.learner || terms.learner,
    learners: record.learners || terms.learners,
    session: record.session || terms.session,
    sessions: record.sessions || terms.sessions,
    classLabel: record.class || terms.classLabel,
    classes: record.classes || terms.classes,
    campaign: record.campaign || terms.campaign,
    campaigns: record.campaigns || terms.campaigns,
    pool: record.pool || terms.pool,
    pools: record.pools || terms.pools,
    workshop: record.workshop || terms.workshop,
    workshops: record.workshops || terms.workshops,
    webinar: record.webinar || terms.webinar,
    webinars: record.webinars || terms.webinars,
  });
}
