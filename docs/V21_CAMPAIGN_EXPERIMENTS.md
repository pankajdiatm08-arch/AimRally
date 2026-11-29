# V21 — Feature-flagged campaign growth and assessed credentials

## Release posture

All four V21 switches are deployed **OFF** with rollout `none`. `none` is the
existing emergency kill switch and wins over user overrides. Nothing in this
tranche changes campaign viability, booking, checkout, payment, refund, payout,
live delivery or recording state while the switches are off.

| Flag | Purpose | Default |
| --- | --- | --- |
| `enableCampaignWaitingRoom` | Pre-launch resources, learner questions and aggregate voting for committed campaign parties | OFF / `none` |
| `enableCampaignSocialCards` | First-party WhatsApp, Instagram, LinkedIn/X and QR assets using live campaign progress | OFF / `none` |
| `enableSkillCredentials` | Issue an assessment-backed skill credential after completed delivery + attendance + passed assessment + evidence + endorsement | OFF / `none` |
| `enableSkillCredentialOpenBadgePreview` | Expose an unsigned Open Badges 3.0-aligned metadata preview for a valid skill credential | OFF / `none` |

The normal flag console can promote any switch through `listed` users first or
`all` later, with the existing learner/mentor/anonymous audience pins and
per-user overrides. Turning a master rollout back to `none` stops new feature
activity immediately.

## Campaign waiting room

The waiting room is deliberately small. It is not a second social network and
it does not move money or start a session. A campaign originator/assigned
Learning Partner can publish an intro, resource, checklist or HTTPS/internal
link. A committed campaign participant can submit a question and vote on a
question. The read projection returns question text and aggregate votes but not
the author/member identity.

The three underlying tables have RLS enabled with **no direct read/write
policies**. Access is only through security-definer RPCs that re-check the flag,
authentication and campaign-party relationship. Turning the feature off leaves
the data intact but makes the room inaccessible until it is deliberately
re-enabled.

## Campaign social kit

Assets are generated from the canonical campaign aggregate, not browser-supplied
counts. The generator supports:

- WhatsApp status — 1080×1920 PNG
- Instagram square — 1080×1080 PNG
- LinkedIn/X — 1200×627 PNG
- QR — SVG to the canonical campaign URL
- Native Share and Copy Link from the campaign page

The copy says how many learners are genuinely committed, the actual unlock
threshold and how many more are needed. It never invents a "seats left" number.
Image generation is protected by the shared cross-instance `socialCard` rate
limit before rendering.

Turning the flag off stops new first-party asset generation. An image somebody
already downloaded or posted to another network obviously cannot be remotely
recalled; the destination QR/link continues to show the current campaign state.

## Assessment-backed skill credential

This is intentionally separate from the existing attendance certificate.
Issuance is refused unless all of the following are true:

1. the skill-credential flag resolves ON for the issuer (or an admin recovery action),
2. the assessment attempt is graded and passed,
3. the assessment is tied to a session,
4. that session is completed,
5. the learner has recorded attendance,
6. the issuer is the lead Learning Partner or an accepted co-teacher,
7. an HTTPS project/evidence URL, criteria text and explicit endorsement are supplied.

One assessment attempt can mint at most one credential. Public verification is
**not** behind the issuance kill switch: credentials already issued remain
verifiable if the experiment is stopped. Revocation also remains available when
issuance is off. The public page describes the claim as LearnRelay evidence and
does not imply sponsorship or certification by the Learning Partner's employer.

## Open Badges interoperability preview

The preview is a separate flag because portability should be evolvable without
changing the underlying LearnRelay credential. It maps a valid claim to
Verifiable Credential / OpenBadgeCredential-shaped metadata and includes the
learner subject, achievement, criteria, score and evidence. It explicitly says
that the payload has no cryptographic proof and is not a 1EdTech-certified
credential. Production conformance/signing is a future interoperability step,
not something this release pretends to provide.

## Tests

`npm run test:v21-flags` is dependency-free and executes both OFF and ON
behavioural models. `npm run verify:v21-campaign-experiments` pins those
behaviours to the SQL/API/UI implementation and invokes the ON/OFF model. It is
part of `verify:contracts`, therefore CI cannot silently omit the V21 contracts.

A Vitest mock-RPC suite also lives at
`src/lib/db/mock/v21CampaignExperiments.test.ts` for the normal dependency-backed
unit run. Real RLS, triggers and Postgres function bodies still require the QA
Supabase run; the mock does not claim to prove those boundaries.
