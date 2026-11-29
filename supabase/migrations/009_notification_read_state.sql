-- ═══════════════════════════════════════════════════════════════════════
--  009 — In-product notification centre (S9.2)
--
--  The notification bell reads notification_log directly rather than
--  duplicating every event into a second "in_app" table. One row per
--  lifecycle event stays one row; the bell just needs to know whether the
--  recipient has seen it.
--
--  read_at is the ONLY column a recipient may write on their own log rows.
--  Everything else — status, channel, sent_at — belongs to the service.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.notification_log
  add column read_at timestamptz;

comment on column public.notification_log.read_at is
  'When the recipient opened the notification centre. The only column the recipient themselves may update.';

create index idx_notification_log_unread on public.notification_log (user_id)
  where read_at is null;

-- ── Recipient may mark their own notifications read, nothing else ─────
--  The USING clause scopes the row; the WITH CHECK clause makes sure the
--  updated row still belongs to them. Column-level protection comes from
--  the trigger below, because RLS alone cannot pin individual columns.
create policy notification_log_self_mark_read on public.notification_log
  for update using (user_id = auth.uid())
  with check (user_id = auth.uid());

create or replace function public.enforce_notification_read_only_fields()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- The service role bypasses RLS and legitimately rewrites status,
  -- channel and sent_at. A logged-in recipient may only set read_at.
  if auth.uid() is null or auth.uid() <> new.user_id then
    return new;
  end if;

  if new.status         is distinct from old.status
     or new.channel     is distinct from old.channel
     or new.event_type  is distinct from old.event_type
     or new.entity_id   is distinct from old.entity_id
     or new.payload     is distinct from old.payload
     or new.sent_at     is distinct from old.sent_at then
    raise exception 'FORBIDDEN: a recipient may only update read_at';
  end if;

  return new;
end;
$$;

create trigger trg_notification_read_only_fields
  before update on public.notification_log
  for each row execute function public.enforce_notification_read_only_fields();
