-- ═══════════════════════════════════════════════════════════════════════
--  153 — A COHORT CAN BE EDITED
-- ═══════════════════════════════════════════════════════════════════════
--  A college could create a cohort, invite members, attach classes and
--  detach them — and never rename it or close it. `cohorts` has carried
--  `name`, `description`, `starts_on`, `ends_on` and a
--  draft/active/archived `status` since 037; nothing has ever written to
--  them after the insert.
--
--  What that costs, concretely: a batch typed as "Bath 2026 — Morning" is
--  wrong forever, and last year's batch stays `active` in every list next to
--  this year's. Both are the kind of small permanent wrongness that makes an
--  administrator stop trusting a tool.
--
--  ⚠️  ARCHIVED IS NOT DELETED, AND THIS FILE ADDS NO DELETE.
--
--      A cohort holds a roster and a class history — attendance somebody may
--      later need to prove. Archiving takes it out of the way while leaving
--      the record intact. `on delete cascade` from institutions already
--      exists for the case where the whole institution goes; nothing here
--      should give one administrator a one-click way to erase a year of
--      somebody else's attendance.
--
--  ⚠️  THE VERTICAL IS NOT EDITABLE. A cohort sits in one track because the
--      dormant-vertical guarantee is enforced per row (037's own comment).
--      Moving a populated cohort into another track would silently move its
--      attached classes' eligibility with it. A new track is a new cohort.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.update_cohort(
  p_cohort_id   uuid,
  p_name        text default null,
  p_description text default null,
  p_starts_on   date default null,
  p_ends_on     date default null,
  p_status      text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_before public.cohorts;
  v_name   text;
  v_status text;
  v_starts date;
  v_ends   date;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_before from public.cohorts where id = p_cohort_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  -- Institution administrators only — the same guard the roster and the
  -- class list already use. A cohort MEMBER must not be able to rename the
  -- batch they are in.
  if not public.can_admin_cohort(p_cohort_id) then raise exception 'FORBIDDEN'; end if;

  -- Null means "leave alone", so a caller sending one field cannot blank the
  -- rest. `description` is the exception below: it has to be clearable.
  v_name   := coalesce(nullif(trim(coalesce(p_name, '')), ''), v_before.name);
  v_status := coalesce(nullif(trim(coalesce(p_status, '')), ''), v_before.status);
  v_starts := coalesce(p_starts_on, v_before.starts_on);
  v_ends   := coalesce(p_ends_on, v_before.ends_on);

  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'VALIDATION_FAILED: a cohort name is between 2 and 120 characters';
  end if;
  if v_status not in ('draft', 'active', 'archived') then
    raise exception 'VALIDATION_FAILED: status must be draft, active or archived';
  end if;
  if v_starts is not null and v_ends is not null and v_ends < v_starts then
    raise exception 'VALIDATION_FAILED: the end date is before the start date';
  end if;

  update public.cohorts
     set name        = v_name,
         -- An empty string CLEARS the description; null leaves it. Without
         -- the distinction a description typed by mistake could never be
         -- removed, only replaced.
         description = case
                         when p_description is null then v_before.description
                         when trim(p_description) = '' then null
                         else trim(p_description)
                       end,
         starts_on   = v_starts,
         ends_on     = v_ends,
         status      = v_status,
         updated_at  = now()
   where id = p_cohort_id;

  -- Rule 6: every privileged mutation writes an audit row. Records both ends
  -- so "who renamed our batch" has an answer.
  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'cohort.updated', 'cohort', p_cohort_id,
    jsonb_build_object(
      'institutionId', v_before.institution_id,
      'from', jsonb_build_object('name', v_before.name, 'status', v_before.status,
                                 'startsOn', v_before.starts_on, 'endsOn', v_before.ends_on),
      'to',   jsonb_build_object('name', v_name, 'status', v_status,
                                 'startsOn', v_starts, 'endsOn', v_ends)
    )
  );
end; $$;

revoke all on function public.update_cohort(uuid, text, text, date, date, text) from public, anon;
grant execute on function public.update_cohort(uuid, text, text, date, date, text) to authenticated, service_role;
