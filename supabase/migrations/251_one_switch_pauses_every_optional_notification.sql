-- ═══════════════════════════════════════════════════════════════════════
--  251 — ONE SWITCH PAUSES EVERY OPTIONAL NOTIFICATION
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's rule (8 Oct): the admin decides whether an optional feature
--  exists at all; each person decides whether THEY hear about it. An outside
--  review traced two places the second half did not hold:
--
--    · follow announcements (`mentor_published*`) skip the feed opt-in by
--      design — following a named person is consent, and unfollowing ends
--      it. True, but a person had no way to go quiet WITHOUT unfollowing;
--    · turning email and WhatsApp off is a channel choice, not a mute: the
--      notice still lands in the bell.
--
--  `optional_paused` is that missing person-level master. When true, no
--  optional notice is created for them at all — feed suggestions, marketing
--  AND follow announcements — while the follow itself, their saved searches,
--  their results and everything they can find stay exactly as they were.
--  Transactional notices (classes, payments, refunds, account) never consult
--  this table and still always arrive.
--
--  Default FALSE: a new column must not silently change what anybody who
--  already chose receives. Pausing is an act; so is resuming, and resuming
--  restores their category choices untouched (they are separate columns).
--  RLS: `notification_preferences_self` (008) already covers every column.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.notification_preferences
  add column if not exists optional_paused boolean not null default false;

comment on column public.notification_preferences.optional_paused is
  'The person''s master pause for OPTIONAL notifications: feed suggestions, marketing and follow announcements. Does not unfollow, does not touch search or results, never affects transactional notices. Default false (251).';

do $proof$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'notification_preferences'
                    and column_name = 'optional_paused' and column_default = 'false' and is_nullable = 'NO') then
    raise exception '251: optional_paused is missing or not "not null default false"';
  end if;
end $proof$;
