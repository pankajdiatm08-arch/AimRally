# V11 features, flags and testing guide

V11 adds three business surfaces and one deployment profile while preserving the existing search, query-string filters, pagination, role model and feature-flag precedence.

## 1. Offline consulting invitations

A learner can invite a verified Learning Partner to a dated in-person engagement in a city and public venue category.

### Privacy and safety boundary

Stored/displayed before acceptance:

- city code and label
- optional coarse area
- venue category such as campus, coworking or public library
- date, duration, capacity and expected outcome
- logistics note with contact/address detection

Never exposed by the workflow:

- GPS coordinates
- home address
- learner or partner phone/email
- off-platform messaging handle

### Cost planner

The quote may itemise integer-paise values for:

- professional fee
- transport
- accommodation
- venue
- equipment rental
- consumables
- maintenance
- contingency

The total is database-generated. `enableOfflineCostPlanner` is enforced in the UI, service, mock driver and PostgreSQL trigger. If disabled, every money field and the cost-responsibility note must be empty/zero.

Automated collection remains disconnected behind `enableOfflineConsultingPayments`; the platform must not collect offline expense money until cancellation, evidence, refund and tax rules are separately approved.

### Flags

| Flag | Default | Purpose |
|---|---:|---|
| `enableOfflineConsulting` | off | create, invite, accept/decline and manage public-venue consulting requests |
| `enableOfflineCostPlanner` | off | attach an itemised quote before acceptance |
| `enableOfflineConsultingPayments` | off, not connected | future automated collection/settlement |

## 2. Explainable smart discovery

One paginated search combines:

- scheduled classes
- learner-created pools
- verified Learning Partners
- adult, opted-in learning intent

Ranking uses text, topic tokens, track/domain, language, learner interests, current group state and recency. Each item returns plain-language `rankReasons`.

When recommendation diversity is enabled, results are relevance-ranked within type and round-robin interleaved so one abundant entity type does not consume the whole page.

### Peer-intent privacy

A peer suggestion is not a Tinder profile. It requires:

- adult confirmation
- Learning Circles opt-in
- explicit sharing of that search intent
- an unexpired signal

The recommendation row exposes the search-signal identifier, not the peer's authentication/profile ID, phone, email or exact location. Connection proceeds through the existing privacy-safe mutual/circle workflow.

### Flags

| Flag | Default | Purpose |
|---|---:|---|
| `enableSmartRecommendations` | on | unified explainable recommendation feed |
| `enableRecommendationDiversity` | on | balanced entity-type interleaving |
| `enablePeerIntentSuggestions` | off | include opted-in adult peer intent |
| `enableLearningShares` | on | quiet device/copy-link sharing without public like counters |

## 3. Learning Partner skill endorsements

A learner can endorse a specific Learning Partner skill only after recorded attendance in a class delivered by that partner. Public profiles show aggregate skill counts, not the learner identities.

Flag: `enableMentorSkillEndorsements`.

This is deliberately different from a generic recommendation:

- skill-specific
- attendance-backed
- one learner/session/skill relationship
- revocable/moderatable according to the migration rules
- no paid endorsement path

## 4. Daily, weekly and one-off assessments

A verified Learning Partner can create objective tests, add questions, publish a template, create a manual/daily/weekly run and assign learners.

Capabilities include:

- one-off, daily and weekly runs
- deterministic scheduling/idempotency
- optional question randomisation
- optional answer-order randomisation
- objective scoring
- pass threshold
- learner-owned result publication
- optional attendance context when linked to a class
- revocable public code
- quiet LinkedIn/device/link sharing

The answer key is never returned in the learner attempt payload.

### Flags

| Flag | Default | Purpose |
|---|---:|---|
| `enableAssessments` | off | templates, attempts and private scoring |
| `enableScheduledAssessments` | off | daily/weekly automatic runs |
| `enableAssessmentRandomization` | off | question/answer order randomisation |
| `enableAssessmentPublicResults` | off | learner-controlled public proof page |
| `enableAssessmentSocialSharing` | off | share sheet/LinkedIn link composition |

A learner result remains private by default. The creator cannot force a learner to publish a mark.

## 5. Quiet engagement rules

The product intentionally borrows useful interaction patterns—not branding or layouts—from strong learning, creator and marketplace products:

- outcome-first search
- human-readable ranking reasons
- finite pages instead of infinite scroll
- device share sheet instead of a public popularity race
- saved learning intent instead of addictive notification pressure
- real seat/group state rather than fabricated urgency
- reciprocal, private peer matching rather than swiping exposed profiles
- portable achievements/results controlled by the learner
- clear primary action per screen

Do not add:

- autoplay feed video
- global follower/like counters
- public exact location
- one-sided peer interest exposure
- fake scarcity timers
- “guaranteed job/earnings” language
- broad contests without a sponsor, rubric, anti-plagiarism and unpaid-work boundary

## 6. Required test matrix

### Unit/contract

- offline total arithmetic and feature-gate precedence
- self-dealing and block checks
- contact/address rejection
- recommendation ranking reasons and diversity order
- pagination stability
- peer ID minimisation
- attendance-backed endorsement refusal/success
- assessment schedule idempotency
- randomisation without answer-key leakage
- scoring and pass threshold
- private-by-default publication
- revocation/public-code behaviour

### Component

- cost planner fields hidden/zeroed when disabled
- search filters persist in URL
- previous/next pagination links preserve filters
- recommendation reason rendered
- peer safety explanation rendered
- result publishing uses explicit controlled checkboxes
- mobile cards have one visible primary action

### Database/SIT

- RLS owner/partner/admin boundaries
- concurrent offline accept
- concurrent assessment scheduler
- direct RPC cannot bypass feature flags
- endorsement requires real attendance
- public projections omit private IDs
- cron creates no duplicate daily/weekly run

### Browser E2E

1. Fresh learner searches “solar technician safety”.
2. Results include an explainable class, pool, verified partner and—only if opted in—a privacy-safe peer intent.
3. Learner saves/shares search intent.
4. Learner opens a session, asks a bounded pre-join question and reserves a seat.
5. Learner invites a Learning Partner to an offline public-venue session in a city.
6. Cost planner appears only after its flag is enabled.
7. Learning Partner accepts and invites another learner.
8. Learning Partner creates a weekly objective assessment.
9. Learner completes it; score remains private.
10. Learner opts to publish score and attendance, then uses the LinkedIn/device share action.
11. Learner endorses the Learning Partner's demonstrated skill after attendance.

### Responsive/accessibility

Test at minimum:

- 360×800 Android-sized viewport
- 390×844 iPhone-sized viewport
- 768×1024 tablet
- 1366×768 laptop
- 1920×1080 desktop

Test keyboard order, focus return, dialog trapping, screen-reader names, reduced motion, zoom at 200%, form errors and low-bandwidth/offline transitions.

## 7. Lower-environment activation order

```text
1. enableSmartRecommendations
2. enableRecommendationDiversity
3. enableLearningShares
4. enableMentorSkillEndorsements
5. enableOfflineConsulting
6. enableOfflineCostPlanner for selected test users
7. enableAssessments
8. enableScheduledAssessments for selected partners
9. enableAssessmentRandomization
10. enableAssessmentPublicResults for selected learners
11. enableAssessmentSocialSharing
12. enablePeerIntentSuggestions only after safety review
```

Every change requires an audit reason. Keep the master switch available as the emergency stop.
