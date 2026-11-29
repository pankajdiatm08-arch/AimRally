-- ═══════════════════════════════════════════════════════════════════════════
--  176 — Marketing and digest consent must be OFF by default.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Migration 008 created `notification_preferences` with:
--
--     preferred_channel text    not null default 'whatsapp'
--     marketing_opt_in  boolean not null default true
--     feed_opt_in       boolean not null default true
--
-- So every account came into existence already opted in to marketing and to
-- personalised digests, on WhatsApp. The UI describes these as optional — and
-- the data said the opposite.
--
-- ⚠️  A PRE-TICKED BOX IS NOT CONSENT, AND THIS PRODUCT IS INDIA-FIRST.
--
--     The DPDP Act 2023 requires consent to be free, specific, informed and
--     unambiguous, given by a clear affirmative action. A default of `true`
--     is none of those: nobody performed an action. WhatsApp promotional
--     delivery additionally sits under Meta's own opt-in rules, and TRAI's
--     commercial-communication regime treats unconsented promotional
--     messaging as a violation with the SENDER liable.
--
--     It is also simply against this product's own grain. Its copy leans on
--     trust — "Held by our licensed payment provider, not by us" — and the
--     first thing it did to a new account was assume permission to market
--     to them.
--
-- ⚠️  TRANSACTIONAL NOTICES ARE NOT AFFECTED AND MUST NOT BE.
--
--     Payment receipts, class changes, refunds and no-show notices are not
--     marketing; `/settings/notifications` already shows them as visibly
--     locked, which is correct. This migration touches only the two
--     promotional switches and the channel preference.
--
-- ⚠️  EXISTING ROWS ARE DELIBERATELY LEFT ALONE.
--
--     Changing a DEFAULT affects rows created from now on. Retroactively
--     flipping people who may have genuinely opted in would be a product and
--     legal decision, not a schema one — and silently revoking a real
--     consent record is its own kind of wrong. No production data exists yet
--     (nothing has run against a connected Supabase project), so in practice
--     the only affected rows are seeded demo ones. If a real database ever
--     needs the sweep, it belongs in its own migration with an audit trail.
--
-- `preferred_channel` moves to `email`: it is the channel that carries no
-- separate promotional consent regime, so it is the safe thing to assume
-- when nobody has chosen. A learner picking WhatsApp is one tap.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.notification_preferences
  alter column marketing_opt_in set default false;

alter table public.notification_preferences
  alter column feed_opt_in set default false;

alter table public.notification_preferences
  alter column preferred_channel set default 'email';

comment on column public.notification_preferences.marketing_opt_in is
  'Promotional messaging. Defaults to FALSE (176): consent requires a clear '
  'affirmative action, so a pre-ticked default is not consent. Transactional '
  'notices are separate and are never gated on this.';

comment on column public.notification_preferences.feed_opt_in is
  'Personalised digests. Defaults to FALSE (176), same reasoning as '
  'marketing_opt_in.';

comment on column public.notification_preferences.preferred_channel is
  'Defaults to email (176). WhatsApp promotional delivery carries its own '
  'opt-in regime, so it is not assumed for somebody who has chosen nothing.';
