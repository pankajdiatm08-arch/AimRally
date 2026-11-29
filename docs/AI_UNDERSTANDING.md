# Free-AI understanding (migration 241)

The product can use a **free AI model** to understand free-form text that the
database vocabulary alone cannot: a learner's post in Hindi, Hinglish, Bengali
or Tamil, or a search such as "sql case interviews" that shares no word with
the class it should find. It is modelled on `pr_sentinel`'s provider chain.

**It ships OFF, and nothing depends on it.** With the flags off, with no key,
over quota, or on any error, every caller uses its deterministic path driven
by **database vocabulary** (seeded tables staff can edit), and nothing is sent
anywhere.

## Where it is used

| Task | Caller | Flag (child of `enableAiUnderstanding`) | Fallback |
|---|---|---|---|
| `expand_query` — related concepts for a search | `src/lib/recommendations/expandQuery.ts` (hyper ranking, 239) | `enableAiSearchUnderstanding` | `hyper_lexicon` concept links |
| `understand_post` — language, intent, concepts in a public post | `src/lib/demandSignals/aiAssist.ts` (235) | `enableAiDemandUnderstanding` | the demand-signal vocabulary tables |
| `match_campaign` — how well a post fits one campaign | same | `enableAiDemandUnderstanding` | same |

**AI output is never displayed as a fact.** It can only add concepts the
vocabulary already knows, or nudge a score. Eligibility (seats, privacy,
expiry, roster) is always decided by first-party data. AI reasons, where shown,
are labelled "AI:".

## Switching it on and off — no deploy

1. Put a key in the environment (Render → the service → Environment):
   `GEMINI_API_KEY` (free: <https://aistudio.google.com/apikey>), and
   optionally `GROQ_API_KEY` (<https://console.groq.com/keys>) or
   `OPENROUTER_API_KEY` (<https://openrouter.ai/keys>).
2. In **/admin/flags**, set `enableAiUnderstanding` to rollout **all**, then the
   child for the area you want (`enableAiSearchUnderstanding` and/or
   `enableAiDemandUnderstanding`).
3. **Kill switch:** set `enableAiUnderstanding` to **Off for everyone**
   (`rollout = 'none'`). Every area falls back within ~5 seconds plus one page
   load. A child can be switched off alone.

Flags are read platform-wide inside the layer, and a flag read that fails
counts as **off**.

## Providers, limits, failure

- The default chain is Gemini flash-lite → Gemini flash → Groq
  `llama-3.3-70b` → OpenRouter `:free` → Ollama (only when `OLLAMA_BASE_URL`
  is set, never in production). `AI_PROVIDERS_JSON` overrides it in
  pr_sentinel's shape: `[{"name":"gemini","model":"gemini/gemini-2.5-flash","api_key_env":"GEMINI_API_KEY"}]`.
- **Breakers.** An auth failure (401, "API key not valid") opens that
  provider's breaker. A hard-quota answer opens it for at least 60 s, or for
  1 h when the quota is per day; these are pr_sentinel's classifiers, ported
  exactly.
- **Retries.** Three attempts with 2 s → 4 s backoff, honouring the
  provider's retry hint; a hint over 20 s skips that provider.
- **Deadlines.** Search gets 4 s in total, demand signals 15 s. Past the
  deadline the answer is null.
- **Validation.** Every answer is checked against a Zod schema. Invalid JSON,
  extra poisoned keys or `confidence < 0.5` → null.
- **Budget.** `ai_settings` holds a daily call budget (200), editable by
  platform staff with an audited reason. A spent budget → null. Cache hits
  cost nothing.
- **Cache.** Answers are cached by a hash of task + model + normalised input
  (`ai_answer_cache`). The input itself is never stored.

## Privacy — only public, scrubbed text leaves

Before any provider sees text, `src/lib/ai/privacy.ts`:

- **strips** phone numbers (any script's digits, zero-width tricks
  included), emails, @handles and links;
- **refuses** (the call does not happen) UPI ids, spelled-out emails, an
  address with a space before the @, runs of 8+ digits, PAN and IFSC;
- **keeps** degree abbreviations such as B.Tech/BCA and B.Com/BBA. This is
  matched by shape, not by a word list.

Free tiers may retain prompts. Treat every call as published.

## Tables (241)

`ai_answer_cache`, `ai_usage_daily` and `ai_settings` have RLS on with no
policies, so they can only be reached through `service_role` functions that
check the role inside. `admin_ai_status` and `admin_set_ai_settings` require
the platform scope and write an audit row.

## Tests

- `npx vitest run src/lib/ai/engine.test.ts src/lib/ai/privacy.test.ts src/lib/ai/providers.test.ts`:
  99 tests, fakes only, no network.
- `npx vitest run src/lib/db/pglite/aiUnderstanding241.test.ts`: 16 tests on
  real Postgres, covering the switches, the budget, the cache, RLS and refusals.

## Known open items

- **Owner case S3 #74 (ledger row 35).** An AI-suggested concept can bring a
  SOLD-OUT class into `/search`. Plain search keeps sold-out classes, demoted,
  by design (230), and the linked branch inherits that. The fix is to keep
  AI-linked results to classes you can join (a migration on 239's linked
  branch).
- `/admin/ai` (a status page with provider states and a test box) is not built
  yet. The helpers exist: `aiSwitches()`, `aiEngine().providerStatuses()`,
  `store().ai.adminStatus()`, `aiForStaff(...)`.
