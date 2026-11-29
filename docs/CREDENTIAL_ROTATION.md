# Rotating the credentials that were shared on 7 Oct 2026

**Why:** the private ZIP (with `.env.local`) was handed to an outside reviewer, which exposed the QA Supabase service-role key, the QA database password and the Razorpay **test** secrets. They are test/QA credentials — no production money or data — but anything that left the machine should be treated as known.

**Who:** only you can do this (dashboard access). Nothing in the code needs to change: every value is read from `.env.local` (and Render's environment for deployed QA). Keep the new values in `.env.local` as before — the rule stands that credentials live there and are never removed by the assistant. From now on, hand reviewers the **shareable** ZIP (no `.env.local`); the private ZIP is for your own machine only.

Order matters a little: rotate, update `.env.local` (and Render), restart, verify, **then** retire the old value, so nothing runs on a dead key.

## 1. Supabase QA — service-role key (`SUPABASE_SERVICE_ROLE_KEY_QA`, `SUPABASE_SERVICE_ROLE_KEY`)

1. Supabase dashboard → the QA project (ref in `SUPABASE_PROJECT_REF`) → **Project Settings → API Keys**.
2. If the project uses the new API keys: create a new **secret** key, copy it. If it still uses the legacy JWT keys: **JWT Settings → Generate a new JWT secret** (this rotates BOTH the anon and service-role keys — update `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` too).
3. Paste the new value(s) into `.env.local` (and the QA service on Render → Environment).
4. Restart the app; run `npm run qa:behaviour` and `node scripts/qa-app-journeys.mjs <qa-url>` — both should pass as before.
5. Revoke / delete the old secret key (new-keys model), or confirm the old JWT secret is gone (legacy model).
6. Supabase → **Logs → API**: look for requests using the old key after the time it was shared; there should be none from unknown IPs.

## 2. Supabase QA — database password (inside `SUPABASE_DB_URL_QA`)

1. Supabase dashboard → QA project → **Project Settings → Database → Reset database password**. Generate a strong one.
2. Update the password part of `SUPABASE_DB_URL_QA` in `.env.local`. If the password contains `$`, write it as `\$` (dotenv-expand eats a bare `$`; see CLAUDE.md).
3. Verify: `npm run migrate:pg -- --dry-run` should report "QA … nothing pending" (it connects and reads the ledger only). **Do not retry a refused password more than once** — failed logins count toward Supabase's IP ban.
4. The old password stops working the moment you reset it; nothing else to retire.

## 3. Razorpay — test key secret (`RAZORPAY_KEY_SECRET`, with `RAZORPAY_KEY_ID`)

1. Razorpay dashboard → switch to **Test Mode** → **Account & Settings → API Keys → Regenerate Test Key**.
2. Copy the new Key ID and Key Secret into `.env.local` (and Render, if QA runs payments).
3. Verify: `npm run probe:razorpay-live` (auth, a paise order, signature check) should pass.
4. Regenerating replaces the old pair; nothing else to retire.

## 4. Razorpay — webhook secret (`RAZORPAY_WEBHOOK_SECRET`)

1. Razorpay dashboard (Test Mode) → **Accounts & Settings → Webhooks** → edit the QA webhook → set a **new secret**.
2. Put the same value in `RAZORPAY_WEBHOOK_SECRET` in `.env.local` / Render.
3. Verify: `node scripts/qa-app-journeys.mjs <qa-url> --payments` (a forged event refused, a signed one accepted, a replay moves nothing) — on a server with `PAYMENTS_DRY_RUN=false`.

## 5. QA test-login passwords

The QA personas' passwords live in `.env.local` (written by `scripts/qa-test-personas.mjs`). To rotate them: `node scripts/qa-test-personas.mjs --apply` (new passwords, appended to `.env.local`, never printed). When you are done testing on QA, switch password login back off: `node scripts/qa-test-personas.mjs --password-login restore` (QA currently has `enableEmailPasswordLogin` ON for these logins — the build fingerprint shows it as the only QA flag differing from the seed).
