# The AI UI/UX review loop

A dev tool, not product code. It screenshots the real app, page by page and
journey by journey, and asks AI reviewers for feedback on typeface, colour,
layout, copy, trust and money clarity, accessibility, mobile ergonomics,
workflow friction and use-case fit. **Every finding gets a human judgement**
in `docs/ui-review/DECISIONS.md`: adopted, declined or deferred, with a
reason. Nothing is applied blindly.

## Run it

```bash
npm run review:ui -- http://127.0.0.1:4300 --dry-run              # capture only, call nobody
npm run review:ui -- http://127.0.0.1:4300 --providers gemini       # live, Gemini vision
npm run review:ui -- http://127.0.0.1:4300 --only home,class        # a subset
node scripts/review-ui-with-ai.mjs --aggregate <runId>              # merge reviewer files
```

Run it after each build or test cycle. Each run writes
`reports/ui-review/<runId>/`, containing `report.md`, `report.json`, the
screenshots, and a `visual-pack/` for Claude reviewers, whose JSON files are
merged from `reviewers/`. Findings are ranked by severity × how many
reviewers agree, and diffed against the previous run (new / still open /
resolved).

## Reviewers

| Provider | Needs | Sees |
|---|---|---|
| Gemini (`gemini-2.5-flash`; `UI_REVIEW_GEMINI_MODEL` overrides) | `GEMINI_API_KEY` in `.env.local` | screenshots |
| Pollinations (`text.pollinations.ai`) | nothing — keyless | a text description: headings, buttons, labels, fonts and sizes, colour pairs with contrast ratios, tap targets, overflow |
| Groq / OpenRouter free vision | `GROQ_API_KEY` / `OPENROUTER_API_KEY` | screenshots |
| Claude (the main session's UI reviewers) | — | the visual pack |

Free-tier limits apply: calls are sequential, back off on 429, and stop a
provider on an auth or quota error. `UI_REVIEW_MAX_CALLS` (default 60) caps a
day.

Google Search and Bing are not used. Their terms forbid automated use, and
they captcha bots.

## Privacy — the owner's approval is required

A live run **sends screenshots and page text of local/QA demo data** to the
chosen provider, and free tiers may retain inputs. The tool refuses anything
that is not a local or QA host, or a server reporting
`deploymentProfile=production`, unless `--allow-prod` is given. Never run it
against production data. The permission system blocks a live run until the
owner approves it; the owner approved Gemini on 6 Oct 2026.

## Pages, journeys, rubric

- `tests/ui-review/pages.json`: 19 pages with real seed ids.
- `tests/ui-review/journeys.json`: 6 journeys (discover → join → checkout →
  receipt; start a pool and invite; organiser campaign → promote; partner
  verification → accept; search with no results → recovery; notification →
  action). Steps that change data are skipped unless `--allow-mutations` is
  passed.
- `tests/ui-review/rubric.md`: the product context and the owner's design
  direction (polished, handcrafted, not a generic "made by AI" look, English
  copy, mobile-first at 390px, WCAG AA). It is editable without a code change.
