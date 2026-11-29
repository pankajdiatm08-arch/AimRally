# Campaign demand signals (migration 235)

**What it is.** A pool's organiser sees **"People asking for this"**: public
posts on other platforms (Reddit, Facebook groups, Telegram, WhatsApp, X,
YouTube comments, Instagram, Quora, LinkedIn, forums), written in **any
language** (Hindi, Marathi, Bengali, Tamil, Telugu, Urdu, Gujarati, Hinglish,
English…), that ask for what the pool offers. Each card shows the platform,
the language (or "Language uncertain"), the post verbatim in its own script,
the words that matched ("बीपीएससी → BPSC"), the score with its reasons, and a
**View original** link. The organiser marks it contacted / joined / dismissed,
or reports the original removed.

## How signals enter — nothing is scraped

| Way | Who | Where |
|---|---|---|
| Paste a link + the post's words | organiser or staff | the panel's "Add a post you have seen" · `POST /api/campaigns/:id/demand-signals` |
| Import a CSV/JSON platform export (columns `url, platform, text, posted_at`; any other column is ignored) | staff (`platform` scope) | `/admin/demand-signals` · `POST /api/admin/demand-signals/import` |
| A connector for an official API, with the organiser's own credentials | organiser | `POST /api/campaigns/:id/demand-signals/connector` — interface in `src/lib/demandSignals/connectors/`; only the in-repo **fake** provider ships (local drivers, or `DEMAND_SIGNALS_FAKE_CONNECTOR=1`). No live third-party call. |

The platform never opens a link and never contacts anybody.

## Privacy (DPDP Act)

- Stored: the excerpt (≤ 500 chars), the canonical https link, platform,
  detected language, matched terms, score. **Never** the poster's name,
  handle, phone or email — no column can hold one (asserted in 235).
- Contact details are **stripped** before storage (links, emails, UPI ids,
  @handles, phone numbers in ASCII or Indian digits, the name after "my name
  is / मेरा नाम"); what cannot be stripped precisely is **refused** by the
  existing off-platform scan. The DB CHECK refuses phone/email/link shapes
  and profile links again.
- Links that carry a handle are stored without it (`x.com/i/status/<id>`,
  LinkedIn `urn:li:activity`); profile links and `wa.me` are refused.
- A connector's credentials are used for one call and never stored.
- Deleted **90 days** after storage (`/api/cron/demand-signals-retention`
  plus a purge on every write); expired rows are invisible to every reader.
- Every status change is audited.

## Language and matching — free, deterministic, data-driven

- Script by Unicode range (code); Hindi/Marathi, Hinglish and English by
  word lists that live in **Postgres** (`demand_lexicon_terms`), Hinglish
  compared through a romanised-Hindi key (`romanKey`: chahie = chaiye =
  chahiya = chahiye).
- Topics: `demand_topic_concepts` + `demand_topic_terms` — every way of
  writing an exam/subject/skill/stage in every script, with tracks and
  families. `search_synonyms` (111) is applied first, read-only.
- Staff add/switch off terms at `/admin/demand-signals` (audited); the
  60-second cache picks it up with **no deploy**.
- The free-AI layer (`@/lib/ai`, tasks `understand_post`, `match_campaign`)
  is asked first when its own flags are on; it can only add concepts the
  vocabulary knows and move the score; every rule above stays deterministic.

## Switching it on

`enableCampaignDemandSignals` ships `rollout='none'` with every audience
false. In `/admin/flags`: rollout **all**, then learners **on** and partners
**on** (organisers are learners; accepted partners organise too). Leave
signed-out **off**. To build the vocabulary or import before organisers see
it, rollout **all** with all audiences off reaches staff only.

Probe: `node scripts/probe-campaign-demand-signals.mjs <base>` · tests:
`npx vitest run src/lib/demandSignals src/lib/db/pglite/demandSignals.test.ts`.
