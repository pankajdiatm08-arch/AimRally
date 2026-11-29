# MentorPool V10 retained review personas

Use:

```dotenv
DB_DRIVER=mock
MOCK_DATA_DIR=review-data/2026-08-08-v10
NEXT_PUBLIC_APP_ENV=development
```

Sign in as the seeded staff administrator and open `/admin/test-lab`. The Test Lab lists these persistent `@review.mock.local` personas.

| Username | Role | Scenario |
|---|---|---|
| `review_prejoin` | Learner | Read an answered public question, ask before joining, and exercise confidentiality wording |
| `review_partner` | Learning Partner | Answer or moderate pre-join questions and handle advisory requests |
| `review_attention_guard` | Learner | Contact-detail, duplicate and unanswered-question limit refusals |
| `review_circle_a` | Learner | Candidate discovery, private interest and mutual match |
| `review_circle_b` | Learner | Reciprocal match and opt-out withdrawal |
| `review_circle_other` | Learner | Incompatible-city and off-platform-contact refusal |
| `review_solar_learner` | Learner | Discover solar, fitter and gig-worker readiness classes |
| `review_solar_partner` | Learning Partner | Vocational publishing and advisory decline audit |
| `review_dual_advisor` | Learner + Learning Partner | Self-dealing refusal on an advisory request |
| `review_media` | Learner | Resume recording at seven seconds and switch English/Hindi subtitles |

Machine-readable evidence is in `journey-results.json`. A second isolated dataset and `SIT-REPORT.md` are produced by `review:sit` — never built (see `npm run docs:verify`).
