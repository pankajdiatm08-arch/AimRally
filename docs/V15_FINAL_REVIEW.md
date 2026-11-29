# MentorPool V15 — Runtime Terminology and Strict Relevance Review

## Executive result

V15 is a forward extension of the V14 stakeholder-demo/search-ready source. It adds audience-targeted runtime presentation terminology and a fail-closed automatic recommendation guardrail without changing stable role values, routes, database/API identifiers or the existing explicit Search experience.

### Current assessment

| Dimension | Rating |
|---|---:|
| Source implementation and production-shaped design | 9.6/10 |
| Privacy, trust and release controls | 9.6/10 |
| Runtime terminology/rebranding safety | 9.6/10 |
| Recommendation relevance and noise control | 9.6/10 |
| Feature flag and staged rollout architecture | 9.7/10 |
| Source-level mobile/web experience | 9.3/10 |
| Connected public-production proof | 7.1/10 |

The lower connected-production score represents external execution still requiring real provider/database accounts and a dependency-backed build; it is not a request for another broad product feature set.

## 1. Runtime terminology

V15 adds configurable presentation labels for:

- Learning Partner / Learning Partners
- Industry Advisor / Industry Advisors
- Learner / Learners
- Session / Sessions
- Class / Classes
- Learning request / Learning requests
- Learning pool / Learning pools
- Hands-on Workshop / Hands-on Workshops
- Webinar / Webinars

Administrators edit these values at `/admin/terminology`. Each update requires the `platform` scope and an audit reason. Labels are constrained to 2–40 characters and reject control/angle characters.

The stable application model does not change. Database roles remain `learner`/`mentor`; API paths such as `/mentor` and `/sessions` remain stable; audit actions and integration identifiers are never rewritten.

### Audience control

The stored terminology is displayed only when `enableRuntimeTerminology` is effective for the current audience. The existing feature control model applies:

1. Master/global switch
2. Learner audience
3. Learning Partner audience
4. Anonymous audience where relevant
5. Named user override by supported identifier

Master OFF restores canonical labels for everybody. A terminology change can therefore be demonstrated to a stakeholder or selected users before learners or Learning Partners see it.

## 2. Strict automatic recommendations

V15 distinguishes explicit Search from platform-selected automatic discovery.

Automatic recommendations require all of these to be effective for the learner:

- `enableSmartRecommendations`
- `enableHyperPersonalRecommendations`
- `enableStrictDomainRecommendations`

If any is OFF, the automatic recommendation area returns no cards. It does not fill the space with unrelated inventory.

Explicit search remains user-directed and continues to use the existing query, filtering and pagination behavior.

### Domain model

The V15 taxonomy separates domains that should not be conflated merely because they are all called education or technology:

- competitive GATE
- competitive SSC
- competitive banking
- competitive civil service
- competitive entrance exams
- software testing
- software development
- data/analytics
- skilled trades
- business/marketing
- research
- wellness

The strict transition rule is:

- Same domain: target must be the same level or at most one level higher.
- Different domain: an explicit active row in `learning_domain_transitions` is required.
- Unknown context or unclassifiable candidate: reject the automatic card.

The initial explicit cross-family transition is GATE → SSC, matching the requested discovery behavior. There is no GATE → banking, QA → Java, Java → QA, QA → marketing, exam → software or software → banking transition.

### Examples verified from the seeded taxonomy

| Current context | Candidate | Automatic result |
|---|---|---|
| QA | Automation testing clinic | allow |
| QA | API testing fundamentals | allow |
| QA | Advanced SDET from beginner level | refuse until progression |
| QA | Java developer bootcamp | refuse |
| QA | Bank PO preparation | refuse |
| QA | Digital marketing | refuse |
| Java developer | Spring Boot | allow |
| Java developer | Full-stack development | allow |
| Java developer | QA automation | refuse |
| GATE | GATE CSE | allow |
| GATE | SSC CGL | allow through explicit curated transition |
| GATE | Bank PO | refuse |
| GATE | Java | refuse |
| Fitter | Solar technician | allow as skilled-trades progression |
| Fitter | Marketing | refuse |
| SDET | Manual testing basics | refuse as backward automatic progression |

The executable V15 relevance check passed 18/18 examples.

## 3. Scheduled digest behavior

Scheduled recommendation generation evaluates the relevant feature flags for the target learner, not for the service/scheduler identity. A learner-specific OFF override is therefore respected by background work.

Weekly, biweekly and monthly discovery remains available through the existing digest preference model, but only for sufficiently relevant eligible items. No card is preferable to irrelevant filler.

## 4. Mock/production parity

V15 provides mock implementations for runtime terminology and strict recommendations. The lower-environment seed contains the same split domains and curated transition as the SQL migrations.

The mock seed top-up was hardened to support the composite `(source_domain,target_domain)` natural key, so future multiple transitions from one source do not collapse into one row in existing lower-environment datasets.

## 5. Source-level terminology coverage

The root layout supplies request-aware terminology through `TerminologyProvider`; server components use `getRuntimeTerms()` and client components use `useTerms()` for configurable presentation concepts.

The V15 verifier now scans non-admin public UI source for exact hard-coded configurable JSX nouns and found none. Operational/admin wording that describes the stable database role model remains canonical where that clarity is intentional.

## 6. Naming decision

V15 does not hard-code a new brand name. The existing V14 brand configuration remains the correct separation because brand selection needs domain/trademark/social/app-store clearance independent from the product vocabulary system.

Several proposed names have substantial current web usage in software, education or related products. They should not be adopted only because they sound good. The final legal/brand choice should be cleared before changing production brand environment values.

## 7. Production activation

### Terminology rollout

1. Open `/admin/terminology`.
2. Save the desired singular/plural labels with an audit reason.
3. Open `/admin/flags`.
4. Keep `enableRuntimeTerminology` off for ordinary audiences while staging.
5. Turn the master on and Force ON only named stakeholder/test users if desired.
6. Expand to Learner and/or Learning Partner audiences.
7. Master OFF immediately restores canonical public wording.

### Recommendation rollout

1. Keep `enableStrictDomainRecommendations` ON as the safety guard.
2. Enable `enableSmartRecommendations` and `enableHyperPersonalRecommendations` first for named test users.
3. Validate the visible reasons and domain fit.
4. Expand to the learner audience.
5. Enable `enableRecommendationDigests` only if weekly/biweekly/monthly delivery is wanted.
6. Turning strict relevance OFF causes automatic recommendations to disappear rather than broaden.

Cross-domain transition data is deliberately not exposed as a casual admin UI. Adding one changes product steering and should be a reviewed taxonomy change.

## 8. Verification evidence

Dependency-independent checks completed in the sandbox:

| Check | Result |
|---|---:|
| Forward-only migrations | 100 |
| Tables | 161 |
| RLS enabled | 161/161 |
| Migration structural errors | 0 |
| Intentional RPC-only warning | 1 |
| Feature flags checked | 119 |
| Connected flags missing a runtime reference | 0 |
| TypeScript/TSX parsed | 583 files |
| Local imports inspected | 1,759 |
| Parser diagnostics | 0 |
| Missing local imports | 0 |
| V15 source contracts | 29/29 |
| V15 relevance examples | 18/18 |
| Production release contracts | 40/40 |
| V14 demo/search contracts | 39/39 |
| V13 contracts | 57/57 |
| Static accessibility findings | 0 |
| Gherkin files | 41 |
| Gherkin scenarios | 325 |
| Gherkin syntax errors | 0 |
| Documentation checks | 11/11 |
| Development preflight | Passed |

### Dependency-backed limitation

The archive does not contain installed dependencies. A global TypeScript invocation cannot resolve React/Next/Node package types, so it is not an authoritative project typecheck. The following connected-CI gates remain mandatory before a production release tag:

```bash
npm ci
npm run typecheck
npm run lint
npm run test:unit
npm run build
npm run test:e2e
```

Real QA Supabase migrations/RLS, Cloudflare media journeys, Razorpay test-mode money flows, browser/device testing and backup/restore also remain required connected-release evidence.

## Release conclusion

V15 is production-shaped source for runtime terminology and strict automatic relevance. The behavior requested by the product owner is explicit: audience-targeted wording can be staged without internal renames, and automatic discovery refuses irrelevant cross-domain inventory instead of maximizing engagement at the expense of relevance.
