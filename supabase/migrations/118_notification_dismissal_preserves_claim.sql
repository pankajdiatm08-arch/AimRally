-- ═══════════════════════════════════════════════════════════════════════
--  118 — DISMISSAL HIDES A NOTIFICATION; IT DOES NOT DESTROY THE CLAIM
--
--  116 made a notification DELETED when read, added a FIFO count cap that
--  deletes the oldest, and deleted reminder-shaped rows when the action
--  they were about was taken. Every one of those is right about the BELL
--  and wrong about the TABLE, because `notification_log` is two things at
--  once:
--
--    1. the list the recipient sees, and
--    2. the idempotency ledger. 008 says it outright — "the unique
--       constraint on (user_id, event_type, entity_id) IS the idempotency
--       guarantee: a retried cron tick or a duplicate trigger call hits
--       that constraint and is a no-op rather than a second message."
--
--  Deleting a row deletes the claim, so the event becomes re-sendable. That
--  is not theoretical: `campaign_expiring` is announced by the sweep to
--  every member of a campaign inside `EXPIRY_WARNING_HOURS` (48), and
--  `src/lib/campaigns/service.ts` states the contract the sweep relies on —
--  "deduped per member by entity id, so a sweep running every hour still
--  sends exactly one warning each". Under 116, a member who CLEARED that
--  notice got it again on the next tick, and again after clearing it again:
--  up to ~48 duplicate WhatsApp messages over two days. The same applies to
--  `reminder_24h` / `reminder_1h` inside their windows, and the count cap
--  (default 5) triggered it with no user action at all — the sixth arrival
--  evicted an older claim.
--
--  ⚠️  SO DISMISSAL IS NOW A SOFT FLAG, AND THE RETENTION SWEEP IS THE ONLY
--      HARD DELETER LEFT. `dismissed_at` hides a row from the bell; the row
--      itself survives as the claim until `purge_old_notifications` removes
--      it by age. A re-send after the retention window (default 5 days) is
--      defensible — the same event genuinely recurring weeks later is worth
--      knowing about. A re-send forty minutes after someone cleared it is
--      not.
--
--  ⚠️  THE COUNT CAP NOW DISMISSES RATHER THAN DELETES, which is what it
--      always meant: it bounds what the bell SHOWS. Keeping the row costs
--      one flag and buys back the guarantee 008 built.
--
--  ⚠️  AND 116'S USER-FACING DELETE POLICY IS DROPPED. With nothing in the
--      app deleting a row any more, leaving a self-delete grant in place
--      would leave the ledger destructible by the one party with the most
--      reason to clear it — and would let this same regression walk back in
--      through any future caller.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  AND THE FLAG 116 NEVER ADDED
--
--  Every comparable feature in this codebase can be switched off at runtime;
--  the notification lifecycle could not. 116 shipped retention and a count
--  cap as unconditional behaviour, admin-CONFIGURABLE (`retention_days`,
--  `max_per_user`) but not switchable — `enableEmailNotifications` and
--  `enableWhatsAppNotifications` gate the channels, not this.
--
--  ⚠️  IT GATES THE AUTOMATIC LIFECYCLE ONLY — the time-based purge and the
--      FIFO cap. It does NOT gate a recipient clearing their own
--      notification: that is the user's own action on their own row, not a
--      platform policy, and taking it away would leave someone staring at a
--      bell they cannot clear.
--
--  ⚠️  AND "OFF" MEANS KEEP, which is the fail-closed direction here (rule
--      7). A flag failure that stops deletions is recoverable; one that
--      deletes is not.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enableNotificationRetention',true,
  'Automatic notification housekeeping: delete notifications older than the retention window, and keep each bell to the configured most-recent count. Off means notifications accumulate; a recipient can always still clear their own.',
  'Notification retention and cap','operations','medium','active',
  null,null,false,true,true
) on conflict(key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
-- `enabled` and the audience columns stay out of the update clause: a re-run
-- must not clobber a toggle an operator set at runtime.

alter table public.notification_log add column dismissed_at timestamptz;

comment on column public.notification_log.dismissed_at is
  'Recipient cleared this from their bell, or the FIFO cap pushed it out. Hides the row from the list; the row survives as the (user_id, event_type, entity_id) idempotency claim until the retention sweep deletes it by age.';

-- Every bell read is "my live notifications, newest first". Partial, so the
-- index does not carry rows the list can never return.
create index idx_notification_log_live
  on public.notification_log (user_id, created_at desc)
  where dismissed_at is null;

-- ── Nothing user-facing hard-deletes a notification any more ───────────
drop policy if exists notification_log_self_delete on public.notification_log;

/**
 * Unchanged in behaviour — this is a DENYLIST, so `dismissed_at` was
 * already permitted the moment the column existed. Replaced only so the
 * exception message stops naming `read_at` as the sole writable column,
 * which is now wrong and is exactly the sort of stale message somebody
 * later debugs against.
 */
create or replace function public.enforce_notification_read_only_fields()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- The service role bypasses RLS and legitimately rewrites status,
  -- channel and sent_at. A logged-in recipient may only set read_at and
  -- dismissed_at.
  if auth.uid() is null or auth.uid() <> new.user_id then
    return new;
  end if;

  if new.status         is distinct from old.status
     or new.channel     is distinct from old.channel
     or new.event_type  is distinct from old.event_type
     or new.entity_id   is distinct from old.entity_id
     or new.payload     is distinct from old.payload
     or new.sent_at     is distinct from old.sent_at then
    raise exception 'FORBIDDEN: a recipient may only update read_at or dismissed_at';
  end if;

  return new;
end;
$$;

/**
 * FIFO cap, now by dismissal rather than deletion. Counts only what the
 * bell would show: a row already dismissed is not competing for a slot, and
 * re-dismissing it would move its timestamp for no reason.
 *
 * `id desc` is a TIEBREAKER, not decoration: created_at defaults to now(),
 * which is TRANSACTION time, so rows written in one transaction share it
 * exactly and eviction among them would otherwise be arbitrary.
 */
create or replace function public.enforce_notification_cap(p_user_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_max int;
begin
  -- Off means keep: the bell grows rather than anything being touched.
  if not exists (
    select 1 from public.feature_flags where key = 'enableNotificationRetention' and enabled
  ) then return; end if;

  select max_per_user into v_max from public.notification_settings where id = 1;
  v_max := coalesce(v_max, 5);

  update public.notification_log
     set dismissed_at = now()
   where id in (
     select id from public.notification_log
      where user_id = p_user_id
        and dismissed_at is null
      order by created_at desc, id desc
      offset v_max
   );
end;
$$;

/**
 * The retention sweep, now behind the same flag. Replaced rather than left to
 * 116 so both halves of the automatic lifecycle answer to one switch — a flag
 * that stops the cap but not the purge would be worse than no flag at all.
 */
create or replace function public.purge_old_notifications()
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_days int;
  v_count int;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then raise exception 'FORBIDDEN'; end if;

  if not exists (
    select 1 from public.feature_flags where key = 'enableNotificationRetention' and enabled
  ) then return 0; end if;

  select retention_days into v_days from public.notification_settings where id = 1;
  delete from public.notification_log where created_at < now() - (coalesce(v_days, 5) || ' days')::interval;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.enforce_notification_cap(uuid) from public,anon,authenticated;
grant execute on function public.enforce_notification_cap(uuid) to service_role;
revoke all on function public.purge_old_notifications() from public,anon,authenticated;
grant execute on function public.purge_old_notifications() to service_role;
