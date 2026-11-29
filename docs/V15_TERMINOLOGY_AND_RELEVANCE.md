# V15 — runtime terminology and strict learning relevance

V15 keeps the stable application model intact while making public nouns and automatic discovery safer to operate in production.

## Runtime terminology

The canonical database/API vocabulary remains `mentor`, `learner`, `session` and `campaign`. Public presentation labels are stored in `runtime_terminology` and resolved only when `enableRuntimeTerminology` is effective for the current audience. The existing flag evaluator supplies master/global, learner, Learning Partner, anonymous and named-user Force ON/OFF controls; master OFF wins.

Administrators edit public labels at `/admin/terminology`. Changes require the platform scope and an audit reason. Supported presentation concepts are Learning Partner, advisor, learner, generic session, class, learning request/campaign, learning pool, hands-on workshop and webinar, with singular/plural forms. The rename never rewrites routes, role values, database columns, audit actions or integration identifiers.

## Strict automatic relevance

`enableStrictDomainRecommendations` is a guardrail. Automatic cards are shown only when both hyper-personal recommendations and strict relevance are effective for that learner. If either is OFF, the automatic surface is empty; it never falls back to unrelated inventory.

The classifier stores a domain family and level. Same-family automatic progression must be at the same level or at most one level higher. Cross-family movement is impossible unless an explicit row exists in `learning_domain_transitions`.

The initial taxonomy deliberately separates:

- GATE, SSC, banking, civil-service and entrance examinations;
- software testing from software development;
- data/analytics;
- skilled trades;
- marketing/business;
- research;
- wellness.

The only initial cross-family exam edge is the explicitly curated GATE → SSC transition requested for discovery. There is no GATE → banking, QA → Java, Java → QA, engineering → marketing, or exam → software edge.

Explicit search remains user-directed. A QA learner who deliberately searches for Java can see Java search results; MentorPool simply will not push Java automatically onto that learner's page.

## Failure direction

Unknown or unclassifiable learner context yields no automatic cards. A disabled strict-relevance flag yields no automatic cards. This is intentional: an empty recommendation area is preferable to irrelevant noise that teaches users to ignore the product.

## Production activation

### Stage terminology to selected people first

1. Open `/admin/terminology`, enter the singular/plural labels and save with an audit reason.
2. Open `/admin/flags` and find `enableRuntimeTerminology`.
3. Keep the master ON only when you are ready to evaluate the stored terminology. Leave Learner/Learning Partner/Anonymous on `Master`, or pin them OFF while staging.
4. Use **User overrides → Force ON** for stakeholder/test usernames or user IDs. Those users see the configured vocabulary while other audiences keep canonical wording.
5. Expand to Learner or Learning Partner audiences, then globally if desired. Master OFF immediately restores canonical wording for everyone.

Example terminology packs can be configured without changing code: Learning Partner → Expert/Coach/Guide; Learner → Student/Member/Participant; Session → Clinic/Meet/Class; Learning request → Need/Request; Learning pool → Circle/Group. Internal identifiers remain unchanged.

### Stage automatic recommendations safely

Automatic cards require all of these effective for the learner:

- `enableSmartRecommendations`
- `enableHyperPersonalRecommendations`
- `enableStrictDomainRecommendations`

Turning any one OFF yields no automatic cards. `enableRecommendationDigests` separately controls scheduled weekly/biweekly/monthly delivery.

Recommended rollout is named internal users first, then a small learner audience, then the learner audience generally. Do not create a generic fallback that fills empty space with unrelated inventory.

## Initial relevance examples

| Current context | Automatic candidate | Result |
|---|---|---|
| QA | Automation testing | allow |
| QA | API testing | allow |
| QA | advanced SDET from beginner | refuse until the learner advances |
| QA | Java development | refuse |
| QA | Bank PO / marketing | refuse |
| Java developer | Spring Boot | allow |
| Java developer | Full-stack development | allow |
| Java developer | QA | refuse |
| GATE | GATE CSE | allow |
| GATE | SSC CGL | allow only because an explicit curated transition exists |
| GATE | Bank PO / Java | refuse |
| Fitter | Solar technician | allow as the next skilled-trades level |
| Fitter | Marketing | refuse |

The transition table is deliberately not a casual operator-controlled UI. A new cross-domain transition changes product steering, so it should be reviewed and shipped as controlled taxonomy data rather than created accidentally from the feature console.

## Automatic page surfaces

Strict relevance now applies beyond the dedicated For-you page. For a signed-in learner, the landing-page Upcoming area and Discover-without-query never fall back to global inventory. If no same-field/same-or-next-level candidate is strong enough, the product shows an honest empty state and a link to explicit Search.

Explicit Search remains the escape hatch for deliberate exploration. This distinction is intentional: automatic placement is conservative; user-directed exploration is broad.

## Level hardening

Migration 100 closes a subtle cross-domain transition loophole. Even an explicitly curated transition must now keep the learner at the same level or move at most one level higher. A level-2 GATE context cannot be pushed backward to level-1 SSC merely because a GATE→SSC transition exists.
