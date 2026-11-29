# MentorPool V13 — expertise modes and quiet discovery

V13 extends the V12 production candidate; it does not fork the application or introduce a second source of truth.

## Delivery templates

- **Class** — ordinary interactive learning.
- **Hands-on workshop** — preparation, materials/equipment, safety notes and optional learner showcase. This covers chef/kitchen teaching, crafts, repair, solar/fitter demonstrations and similar practical learning.
- **Webinar/masterclass** — presenter-first audio/video with receive-only audience media, MentorPool Q&A, polling, chat and text fallback. Attendee stage promotion is deliberately not advertised until a real moderated promotion workflow exists.
- **Consultation** — continues to use the existing advisory/offline consulting paths.
- **Research study** — separate consent-first recruitment, screening/survey questions, pseudonymous participant codes, optional recording consent, platform review and audited export.

## 360 and property/site media

`enable360Sessions` allows private panoramas, walkthrough links, floor plans and documents. MentorPool does not execute arbitrary external tour scripts. A professional 3D provider may be linked by HTTPS; MentorPool remains responsible for scheduling, permissions, consultation, questions and records rather than attempting Matterport-style reconstruction.

## Research boundary

Research is a separate high-risk vertical. A study is created as `draft`, must contain at least one screening/survey question, is explicitly submitted, then requires verification-scope review before recruiting. Public discovery never exposes participant identity. Researcher views use a pseudonymous participant code. Recording consent is separate. Data export is feature-gated and audited. MentorPool review is a platform-safety review and does not replace an institution's ethics/IRB process.

## Quiet hyper-personal discovery

V13 deliberately borrows the useful discovery principle from modern content/commerce feeds without copying addictive mechanics. It uses:

- explicit search text and saved learning interests;
- existing session/campaign/verified Learning Partner/opt-in peer candidates;
- curated related-skill edges (for example QA → automation testing, fitter/electrician → solar technician);
- optional explicit timing/level words such as `interview`, `urgent`, `beginner`, `advanced`;
- optional learner feedback such as `Not for me`.

It does **not** infer hidden sentiment, mental state, health, religion, politics, caste, sexuality or another protected/sensitive trait. Calling those signals "sentiment" would overstate what is useful and create privacy/noise risk. The implementation calls them explicit intent hints.

The `/for-you` experience is finite, not infinite. A learner chooses a maximum card count and a digest cadence of weekly, biweekly or monthly. If no result crosses the usefulness threshold, the system shows no recommendation rather than unrelated filler.

Digest generation respects the full feature-flag model for each learner: global/master state, learner audience and per-user override. The background RPC is executable only by `service_role`.

## Feature flags

V13 connected flags:

- `enableHandsOnWorkshops`
- `enableWebinars`
- `enableWebinarQna`
- `enableWebinarPolls`
- `enable360Sessions`
- `enableResearchStudies`
- `enableResearchInterviewRecording`
- `enableResearchDataExport`
- `enableHyperPersonalRecommendations`
- `enableRecommendationBehaviorSignals`
- `enableRecommendationDigests`
- `enableRecommendationIntentTone`

`enableWebinarStagePromotion` remains planned/not connected. All connected optional capabilities still resolve through the existing global/audience/user feature controls; master OFF wins.

## Production dependencies

No new mandatory vendor is introduced. V13 reuses the V12 topology:

- Cloudflare — hosting/CDN and RealtimeKit media when enabled;
- Supabase — Postgres/Auth/RLS/private storage;
- Razorpay — only when money features are enabled.

Research, webinars, workshops and 360 support are application verticals on those existing seams.
