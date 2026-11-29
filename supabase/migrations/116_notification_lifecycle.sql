-- ═══════════════════════════════════════════════════════════════════════
--  116 — A NOTIFICATION IS DELETED WHEN IT IS READ, NOT JUST MARKED, AND
--  EXPIRES ON ITS OWN IF NOBODY EVER OPENS IT
--
--  008/009 built notification_log as one row per lifecycle event, read
--  entirely through `read_at` — nobody could ever delete their own row
--  (no RLS delete policy existed at all). That was fine for a short list
--  in a dropdown; it is not fine once the bell has to answer "was this
--  read" for months of accumulated rows, and it means an unread
--  notification nobody ever opens sits there forever.
--
--  ⚠️  "READ" MEANS THE RECIPIENT OPENED THIS SPECIFIC ITEM, NOT THE BELL.
--      Opening the bell dropdown to glance at subjects is not the same
--      act as clicking through to act on one — the previous "mark
--      everything read on open" behaviour is what made per-item
--      navigation impossible to reason about. The app layer now deletes
--      one row at a time, at the moment its own href is followed.
--
--  ⚠️  RETENTION APPLIES REGARDLESS OF READ STATE. An unread notification
--      nobody ever opens is not more important the longer it sits there —
--      it is exactly the kind of thing that should not become a permanent
--      unbounded table. Default 5 days, admin-configurable, same singleton
--      pattern as `pool_request_settings` (110).
--
--  ⚠️  A PER-USER COUNT CAP RUNS ALONGSIDE THE TIME WINDOW, NOT INSTEAD OF
--      IT — refined the same day, before this shipped. Time-based
--      retention alone is not enough for an active account: a learner
--      joining several classes a week can accumulate more than a handful
--      of notifications well within a 5-day window. The bell behaves like
--      a bounded stack (FIFO): the most recent `max_per_user` survive, and
--      a new arrival evicts the oldest once the count is exceeded,
--      independent of read state or absolute age. Count-based eviction
--      catches an active account before the time window ever would; the
--      time-based sweep catches a quiet account the count cap would never
--      trigger for. Both stay, deliberately.
--
--  ⚠️  A REMINDER-SHAPED NOTIFICATION IS DISMISSED BY THE ACTION IT WAS
--      ABOUT, NOT MERELY BY BEING CLICKED. "You have a class in 2 hours"
--      is not resolved by opening the bell or even by clicking through to
--      the session page — it is resolved by actually joining. Enrolling
--      in a session deletes that learner's own outstanding reminder-shaped
--      notifications for that exact session (`notificationsRepo.dismissSessionReminders`,
--      called from `enrol()`); anything never acted on still falls to the
--      time-based sweep or the count cap.
-- ═══════════════════════════════════════════════════════════════════════

-- A recipient may delete their own notification. Nothing else may delete
-- a notification_log row — this is the ONLY delete path, deliberately not
-- exposed to the service role either (the retention sweep below is the
-- other legitimate deleter, and it is its own function, not a generic
-- delete grant).
create policy notification_log_self_delete on public.notification_log
  for delete using (user_id = auth.uid());

create table public.notification_settings (
  id              int primary key default 1 check (id = 1),
  retention_days  int not null default 5 check (retention_days between 1 and 90),
  max_per_user    int not null default 5 check (max_per_user between 1 and 200),
  updated_by      uuid references public.profiles(id),
  updated_at      timestamptz not null default now()
);

comment on column public.notification_settings.max_per_user is
  'FIFO cap: the most recent N survive; a new arrival evicts the oldest once the count is exceeded. Independent of read state and of retention_days.';

alter table public.notification_settings enable row level security;
-- Publicly readable so a client could explain the retention window if it
-- ever wants to — same reasoning `pool_request_settings` (110) uses.
create policy notification_settings_read on public.notification_settings for select using (true);

insert into public.notification_settings (id) values (1) on conflict (id) do nothing;

create or replace function public.admin_set_notification_settings(
  p_retention_days int, p_max_per_user int, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.admin_profiles where user_id = v_uid and 'platform' = any(scopes)
  ) then raise exception 'SCOPE_REQUIRED'; end if;
  if p_retention_days < 1 or p_retention_days > 90 then raise exception 'VALIDATION_FAILED'; end if;
  if p_max_per_user < 1 or p_max_per_user > 200 then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  update public.notification_settings
     set retention_days = p_retention_days, max_per_user = p_max_per_user, updated_by = v_uid, updated_at = now()
   where id = 1;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'notification_settings.updated', 'notification_settings', '1', p_reason,
          jsonb_build_object('retentionDays', p_retention_days, 'maxPerUser', p_max_per_user));
end;
$$;

/**
 * Deletes back down to the configured cap for ONE user, keeping the most
 * recent rows. Called right after a claim succeeds
 * (`notificationsRepo.claim`) — a per-insert check rather than a periodic
 * sweep, because the whole point is that the bell never shows more than
 * the cap even between cron runs.
 */
create or replace function public.enforce_notification_cap(p_user_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_max int;
begin
  select max_per_user into v_max from public.notification_settings where id = 1;
  v_max := coalesce(v_max, 5);
  -- `id desc` is a TIEBREAKER, not decoration: created_at defaults to now(),
  -- which in Postgres is TRANSACTION time, so every row written in one
  -- transaction carries the identical timestamp. Ordering by created_at alone
  -- makes eviction arbitrary among those rows — and the mock driver, whose
  -- sort is stable, would resolve the same tie the opposite way (dropping the
  -- newest). A monotonic id makes "most recent survives" true on both.
  delete from public.notification_log
   where id in (
     select id from public.notification_log
      where user_id = p_user_id
      order by created_at desc, id desc
      offset v_max
   );
end;
$$;

/**
 * Service-role sweep, called from a cron route the same way
 * `campaign-sweep` already is — not pg_cron, per this project's own
 * standing choice. Deletes by `created_at` regardless of `read_at`:
 * retention is a lifespan on the row, not a reward for staying unread.
 */
create or replace function public.purge_old_notifications()
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_days int;
  v_count int;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then raise exception 'FORBIDDEN'; end if;
  select retention_days into v_days from public.notification_settings where id = 1;
  delete from public.notification_log where created_at < now() - (coalesce(v_days, 5) || ' days')::interval;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.admin_set_notification_settings(int,int,text) from public,anon,authenticated;
grant execute on function public.admin_set_notification_settings(int,int,text) to authenticated;
revoke all on function public.purge_old_notifications() from public,anon,authenticated;
grant execute on function public.purge_old_notifications() to service_role;
revoke all on function public.enforce_notification_cap(uuid) from public,anon,authenticated;
grant execute on function public.enforce_notification_cap(uuid) to service_role;
