# MentorPool V10 — transparency, learning circles and vocational readiness

## Product decisions

V10 adds three tightly scoped capabilities rather than a generic social or contest layer:

1. **Pre-join questions** give a prospective learner enough information to decide whether a class fits without consuming unbounded Learning Partner time.
2. **Learning circles** help adult learners discover compatible peers in the same city using coarse, opt-in criteria. It is a mutual learning match, not dating and not a people-nearby map.
3. **Vocational readiness tracks** support solar-technician, industrial-fitter, field-service and gig-worker learning without claiming a statutory licence, placement or guaranteed earnings.

A generic contest system was deliberately not added. Unscoped contests introduce plagiarism, prize, moderation and gaming risks without proving that they improve class formation. A later **Skill Challenge** may be justified when an employer or institution sponsors it, publishes a rubric, owns the assessment purpose and does not use it as unpaid production work.

## Pre-join question controls

- Controlled by `enablePreJoinQuestions`, in addition to the parent `enableSessionQuestions` flag.
- Public only after the Learning Partner answers; unanswered questions remain visible only to the asker and the class creator.
- Public projection removes learner ID and name.
- Maximum two unanswered questions per learner per class by default.
- One new question per minute, five per day, and a class-level visible cap.
- Duplicate, promotional, contact-detail and off-platform wording is refused.
- Desired-state votes are idempotent, so a retry cannot accidentally remove a vote.
- The creator can close new questions and hide an inappropriate question with a reason and audit record.

## Learning-circle privacy model

- Adults only and explicit opt-in.
- Same-city matching by shared topics, languages, availability and online/in-person preference.
- “Same area” is a coarse label; MentorPool does not calculate or expose exact distance.
- No latitude, longitude, exact address, phone, email or direct-message handle is returned.
- One-sided interest is private. A connection is visible only after reciprocal interest.
- Blocking, declining or opting out removes active visibility.
- The feature is controlled by `enableLearningCircles` and ships off for production until safety review.

## Vocational readiness

`enableVocationalLearning` controls all starter vocational verticals. The master switch also controls discovery visibility for:

- solar technician readiness
- industrial fitter readiness
- field-service readiness
- gig-worker readiness

Product copy distinguishes readiness training from accredited certification, licences, employment guarantees and income promises.

## Trust and engagement

- `/trust` centralises verification, price, refund, payment and attendance explanations.
- `/passport` provides private achievements and explainable next steps rather than a public status contest.
- These apply the useful parts of trust-led retail and personalised habit-led engagement without importing unrelated loyalty mechanics.

## Retained lower-environment evidence

Generate and verify the isolated review data with:

```bash
`review:data` — never built (see `npm run docs:verify`)
`review:sit` — never built (see `npm run docs:verify`)
npm run verify:v10
```

The durable fixture lives in `review-data/2026-08-08-v10`. The SIT runner copies it to `review-data/2026-08-08-v10-sit`, so tests never mutate the manual-review dataset.
