# UI/UX system and workflow standards

MentorPool uses proven learning-marketplace patterns—clear outcomes, trust before payment, expert proof, progressive onboarding and transparent work status—without copying another company’s visual identity, text or page composition.

## Product principles

1. **Outcome first.** Search and landing copy begin with what the learner wants to achieve.
2. **Trust before transaction.** Verification, delivery format, schedule, price, refund terms and public Q&A appear before checkout.
3. **Demand is visible.** Learning pools show group progress and the economic reason a class can run.
4. **One primary action.** Each screen has a clear next step and subordinate secondary actions.
5. **Explain disabled states.** A capability switched off by a flag says why; it does not silently disappear where that would look broken.
6. **Honest evidence.** Self-declared, linked, endorsed, platform-issued and provider-verified credentials look different.
7. **Progressive disclosure.** Advanced refund, co-teaching, institution and connector controls appear only in the relevant workflow.
8. **Mobile first.** Header, forms, cards, tables and dialogs must work at 360 px before desktop refinement.

## Information architecture

### Primary desktop navigation

- Discover
- Search
- Advisory (when enabled)
- Your learning (signed in)
- Explore grouped menu
- Notifications/role/admin
- Help

### Explore groups

- Learn
- Trust and proof
- Community
- Institutions

### Mobile

- compact brand
- notification/role/admin triggers when relevant
- one hamburger with the same learner destinations, including Institutions
- no horizontal link overflow

## Terminology

| Internal/domain | Public default |
|---|---|
| mentor | Learning Partner |
| one-to-one mentor | Industry Advisor |
| student | Learner |
| campaign | Learning pool/request |
| session | Class |
| series/multi-session | Cohort programme |

Internal DB/API names remain stable. Public labels use `src/config/terminology.ts` and environment overrides.

## Core journeys

### Learner

1. describe/search outcome;
2. compare class or pool using trust evidence;
3. ask bounded public pre-join question;
4. reserve/join;
5. attend/reconnect/chat/pulse;
6. resume recording and switch subtitles;
7. receive progress/certificate;
8. publish selected proof to credential profile;
9. receive an explainable next-step suggestion.

### Learning Partner

1. create learner profile then request partner role;
2. submit domain evidence and verification;
3. see demand or publish a class;
4. set schedule, group size, price, milestones/refund terms;
5. answer pre-join questions;
6. deliver live class and materials;
7. publish recording/captions;
8. review attendance and earnings;
9. onboard opaque Razorpay linked account for settlement.

### Administrator

1. enter scoped console;
2. work oldest/highest-risk queues first;
3. review evidence with reason;
4. stage feature targeting while master remains off;
5. use emergency master OFF when needed;
6. view audits, delivery failures and reconciliation differences;
7. never edit immutable financial/support evidence directly.

## Visual system

- Neutral white/slate surfaces with indigo/blue/teal trust accents.
- High contrast for core text; colour is never the only status signal.
- 8–16 px radii depending on hierarchy.
- Compact badges for state/risk/verification.
- Cards are used for decision units, not every paragraph.
- Tables collapse into stacked records or horizontal scroll on mobile.
- Skeleton/pending state for network operations; `aria-live` for outcomes.
- Reduced-motion preference is respected.
- All dialog/menu/popover triggers have accessible names and keyboard support.

### Runtime brand and theme (177/178) — `/admin/branding`

The product name, short name, slogan, tagline, description, logo path and four
colour tokens are editable **at runtime, in production, without a deploy**.

Why this needed building at all: `src/config/brand.ts` reads `NEXT_PUBLIC_*`
variables, and **Next inlines every `NEXT_PUBLIC_*` value at build time** — it
is a compile-time text substitution, not a runtime lookup. So changing the
brand name on Render changed nothing until a rebuild. Colour was worse: the
tokens live in `globals.css` and Tailwind compiles them, making a palette
change a code change by definition.

How it behaves, and the parts that are easy to get wrong:

| | |
|---|---|
| **Values are three numbers** | `theme.*` takes `H S% L%` and nothing else — the triple `hsl(var(--primary))` consumes. Enforced by a CHECK constraint **and** re-validated in `src/lib/branding/runtime.ts` before rendering. These values land inside a `<style>` element, and no escaping can make hostile CSS safe there (a literal `</style>` ends the element whatever React does), so the defence is that a hostile value cannot pass the pattern. Anything failing it is **dropped, not escaped**. |
| **Light mode only** | An override emits `:root:not(.dark)`. `.dark` and `:root` have **equal specificity** and both match `<html>`, so a bare `:root{…}` injected after the stylesheet wins on source order and would replace the hand-tuned dark palette with light values — a light background token under light foreground text is white-on-white. Dark mode keeps its own palette, and the console says so. |
| **`--ring` follows `--primary`** | A focus ring left in the old brand colour reads as a rendering bug, and visible focus is a requirement here rather than polish. |
| **The flag is the undo button** | `enableRuntimeBranding` gates the **read**, not the write. Rows survive it being switched off, so an operator who sets an unreadable palette in production recovers with one toggle instead of needing SQL — and their work is still there when they switch it back on. |
| **Empty means "use the built-in value"** | Never an empty string. Clearing a key deletes the row. A blank or invalid stored value falls back, because an unbranded page is a worse outage than a stale brand. |
| **The logo is a storage path** | Never a URL — the portability seam, and also so an admin cannot point the logo at an arbitrary host. |
| **Contrast is checked and advisory** | The console warns below 4.5:1 for body text on background. Not a hard block: the tokens interact (cards, muted text, borders) and a rule narrow enough to be right for one pair would be wrong for the rest. |
| **A change is not instant** | ~5s cache plus one navigation. There is no push — see the feature-flag note in `CLAUDE.md`. |

Proof: 28 unit tests (`src/lib/branding/runtime.test.ts`, two of which parse
the migration SQL and `globals.css` so the copies cannot drift) and
`npm run probe:branding` — 30 assertions over HTTP against real Postgres,
covering authorisation, injection refusal, flag gating, clearing and the audit
row.

## Industry benchmark translation

- **Large learning platforms:** goal/search-first discovery, structured programmes, outcomes and progress.
- **Tutor marketplaces:** visible expert evidence, availability and clear engagement boundaries.
- **Freelance marketplaces:** scoped work/engagement state, reviews, dispute transparency and protected payment.
- **Assessment/credential products:** verifiable evidence and explicit issuer/method labels.

Use the pattern, not the brand. Never reproduce proprietary copy, icons, illustrations or page layouts.

## Release acceptance checklist

- 360/390/768/1024/1440 px viewport pass.
- iOS Safari, Android Chrome, desktop Chrome/Firefox/Edge pass.
- Keyboard-only completion of login, discovery, checkout, live room, support and credential publication.
- Screen-reader labels, focus return, error announcements and menu/dialog trapping.
- No layout shift that hides the primary action.
- Empty, loading, success, validation, permission, feature-disabled and provider-failure states.
- Price in rupees but stored/submitted in integer paise.
- Refund/non-delivery terms shown before payment.
- Public proof contains no private identifiers or reviewer notes.
