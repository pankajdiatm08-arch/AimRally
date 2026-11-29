# Promote connections — an organiser's own channel, connected with a credential (237)

Owner request (F27/F28, 4 Oct 2026): organisers "will pass their credential or
link for those channel". Promote (228) shipped link-only; this is the
credential half, as a separate module behind its own flag, shipped **off**.

## What it does

1. The organiser opens their pool, finds **Share to your own channels** (below
   "Promote this pool"), picks **Telegram**, and pastes their bot's token with
   the channel's `@name` (or the numeric id of a private channel).
2. The server asks Telegram three questions with that token — `getMe`,
   `getChat`, `getChatMember` — and connects only if the bot may post there.
3. The token goes into the secret store; the database keeps an opaque
   reference. The token is never returned, displayed or logged again.
4. **Share this pool to …** posts the pool's announcement (`sendMessage`, plain
   text). The text is the platform's post **in the pool's language from DATA**,
   filled by 228's template code with the pool's title, price and a link
   carrying `?src=my_<id>`, so visits and joins are attributed exactly like a
   link-only channel. The share also marks that channel "Posted" in Promote.
5. **Disconnect** deletes the token. The connection can never post again.

WhatsApp Business, Facebook Page, Instagram, X and LinkedIn are listed and say
plainly that they are not available yet; the server and the database both
refuse to connect them. Nothing fakes success.

## How the credential is held

| Driver | Store | What the database keeps |
|---|---|---|
| `supabase` (QA, prod) | **Supabase Vault** via server-only functions `secret_vault_put / _reveal / _destroy` (237) | `vault:<uuid>` |
| `mock`, `pglite` | **AES-256-GCM files** written by the server (`src/lib/secrets/aesGcmFile.ts`), key `CHANNEL_SECRETS_KEY`, folder `CHANNEL_SECRETS_DIR` (default `.channel-secrets/`, git- and docker-ignored) | `aesgcm:<uuid>` |

- The seam is `src/lib/secrets` (`secrets()`, `providerFor(ref)`); a reference is
  only ever read by the store that wrote it.
- A Vault secret is named `app_secret:<purpose>:<owner>:<uuid>`, so reading one
  checks whose it is and what it is for. File secrets bind id, owner and purpose
  as GCM additional data, so a swapped file fails to decrypt.
- `secret_ref` is the ONLY reference-shaped column in Promote. A CHECK
  constraint lets it hold only `vault:`/`aesgcm:` references; every text column
  refuses a token-shaped string; sessions cannot SELECT the column (column
  privilege); 237's in-chain block proves each by trying to break it.
- Connecting, revealing and recording a send are **server-only** (service role):
  the server is what verified the token and saw the platform's answer.
- A token the platform later rejects (revoked in @BotFather) is cleared on the
  first failed post; the panel then says "Needs reconnecting".
- Disconnecting works even with the feature switched off — a switch must never
  trap a credential.

## Limits

10 active connections per organiser · 5 posts per channel per hour · 30 posts
per organiser per hour · one share per idempotency key, and a second click
while the first is still sending is the first click · 10 credential checks per
person per 10 minutes (in-process, only for platforms that are available).

## Switching it on

1. Promote must be on (`enablePromoteChannels`); connections is its child.
2. In `/admin/flags`, set `enablePromoteChannelConnections` to rollout `all`
   and its audiences (learner/mentor) explicitly. `rollout='none'` is the kill
   switch.
3. **Local drivers:** set `CHANNEL_SECRETS_KEY` (32 random bytes as hex:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
   Without it, connecting refuses (fail closed).
4. **Supabase:** Vault is installed on every project; 237's migration probe
   round-trips a real secret when applied and fails loudly if Vault is unusable.
   The server needs `SUPABASE_SERVICE_ROLE_KEY`.
5. **Real posting:** `PROMOTE_TELEGRAM_LIVE=1`. Without it a non-production
   server runs a labelled **dry run** (contacts nobody; the panel says so) and a
   production server has Telegram **not available**.

The copy — each platform's name, description, help text, and the post in each
language — is data in `promotion_connection_platforms`, edited by staff with
the `platform` scope through `PUT /api/promote/admin/connection-platforms/<platform>`
(audited with before/after). A console screen for it is on the STATUS "next" list.

## Telegram setup (for an organiser)

1. In Telegram open **@BotFather**, send `/newbot`, follow the steps; it replies
   with the bot's token.
2. Add the bot to your channel as an **administrator** allowed to **post messages**.
3. Paste the token and the channel's `@name` (private channel: its id, which
   starts `-100`).
4. To stop the bot everywhere, also revoke the token in @BotFather.

## Dry-run conventions (tests and QA)

A bot id starting `4010` is rejected outright; `4019` connects and then every
post is rejected (a token revoked after connecting); a channel `@notfound…` does
not exist; `@noadmin…` has the bot as a plain member; `@person…` is a private
chat with a person.

## Tests

- `npx vitest run src/lib/promote/connections/connections.test.ts` — AES store,
  Telegram over both transports (HTTP against a local stand-in), boundary,
  announcement from data, limits pinned to 237.
- 237's in-chain proof runs on every PGlite boot (and on QA when applied).
- `node scripts/probe-promote-connections.mjs <base> [--secrets-dir …] [--server-log …]`
  — F27, F28, H35 and S4-N1…N15 plus S3 #129/#131, evidence cards in
  `screenshots/new-features/promote-connections/`, rows in
  `reports/owner-suites/S4-promote-channels-36-connections.json`. Driver-agnostic.
