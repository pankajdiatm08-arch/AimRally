-- ═══════════════════════════════════════════════════════════════════════
-- 258 · "DELIVERED" PER PART: A MILESTONE MAY NAME THE PART IT COVERS
-- ═══════════════════════════════════════════════════════════════════════
--
-- 255 had to apply its guard per CLASS, because a deliverable (018) and a
-- part (`session_chapters`, 029) were not linked by anything — and guessing
-- "tranche N is the Nth chapter" would have been a guess. The trade-off it
-- recorded: once Part 1 has begun, Part 5's milestone can be marked, which
-- starts Part 5's dispute window up to a whole class early.
--
-- This adds the link and makes the rule per part WHERE THE LINK EXISTS:
--
--   session_deliverables.chapter_id → session_chapters(id), on delete set
--   null, and the part must belong to the SAME class (trigger: a composite
--   FK would need `on delete set null (chapter_id)`, PG15+ syntax, and the
--   project should not depend on which Postgres a host runs).
--
--   With chapter_id set, marking needs: the class did run (255), THAT PART
--   has begun, the class was opened, and a partner was in its live room at
--   or after THAT PART's start. With chapter_id null, 255's per-class rule
--   holds unchanged.
--
-- A part's start is not stored anywhere. It is derived exactly as the price
-- quote derives it: `session_chapter_plan` (119:83) — the class start plus
-- the durations of every earlier part, ordered by (sort_order, id). Reused,
-- not re-derived, so "has this part begun" and "is this part still for sale"
-- can never disagree.
--
-- RELEASE. The payout trigger (255) holds a tranche whose milestone was
-- marked before the teaching it covers began: before its PART's start when
-- linked, before the class start when not.
--
-- THE LINK IS FROZEN ONCE THE CLASS HAS BEGUN. Otherwise the per-part rule
-- is optional for the one person it constrains: re-point Part 5's milestone
-- at Part 1 (or unlink it, falling back to the per-class rule) and mark it.
-- Before the class starts a partner may link and re-link freely — that is
-- planning, and 119 deliberately leaves authoring open. After it starts a
-- direct write cannot change `chapter_id`. The one exception is the FK's own
-- `on delete set null` when a part is deleted; it runs as a nested trigger
-- (`pg_trigger_depth() > 1`), and the milestone then falls back to 255.
--
-- WHAT DECLARES A DELIVERABLE TODAY: nothing in the application. There is no
-- RPC and no API route that creates `session_deliverables` rows — only the
-- seed, and a partner writing the table directly under
-- `deliverables_mentor_write` (018:124). So there is no Zod boundary to
-- extend; this trigger is the boundary for `chapter_id` on every path.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.session_deliverables
  add column chapter_id uuid references public.session_chapters(id) on delete set null;

comment on column public.session_deliverables.chapter_id is
  '258: the part (session_chapters) this milestone covers. When set, it may be marked delivered only after THAT part began and a partner was in the live room since. Null = 255''s per-class rule. Frozen once the class has begun.';

create index idx_deliverables_chapter on public.session_deliverables (chapter_id)
  where chapter_id is not null;

-- ── 1. The part belongs to the same class ───────────────────────────────
create or replace function public.deliverable_part_in_same_class()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.chapter_id is not null and not exists (
    select 1 from public.session_chapters c
     where c.id = new.chapter_id and c.session_id = new.session_id
  ) then
    raise exception 'PART_NOT_IN_CLASS: that part belongs to a different class, or does not exist';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_deliverable_part_in_same_class on public.session_deliverables;
create trigger trg_deliverable_part_in_same_class
  before insert or update of chapter_id, session_id on public.session_deliverables
  for each row execute function public.deliverable_part_in_same_class();

-- …and a part cannot leave its class from under a milestone that names it.
create or replace function public.part_keeps_its_milestones()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.session_id is distinct from old.session_id and exists (
    select 1 from public.session_deliverables d where d.chapter_id = old.id
  ) then
    raise exception 'PART_NOT_IN_CLASS: a milestone covers this part, so it cannot move to another class';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_part_keeps_its_milestones on public.session_chapters;
create trigger trg_part_keeps_its_milestones
  before update of session_id on public.session_chapters
  for each row execute function public.part_keeps_its_milestones();

-- ── 2. The per-part verdict, pure, so the proof can drive every branch ──
create or replace function public.part_delivery_verdict(
  p_status          text,
  p_class_starts_at timestamptz,
  p_part_starts_at  timestamptz,
  p_partner_seen_at timestamptz,
  p_at              timestamptz
) returns text
language sql stable
set search_path = public
as $$
  select case
    when p_status is null or p_class_starts_at is null
      then 'NOT_FOUND: no such class'
    when p_status in ('cancelled', 'mentor_no_show', 'not_held')
      then 'CLASS_DID_NOT_RUN: this class is recorded as '
           || case p_status
                when 'cancelled' then 'cancelled'
                when 'mentor_no_show' then 'a partner no-show'
                else 'not held'
              end
           || ', so nothing in it can be marked delivered'
    when p_part_starts_at is null
      then 'PART_NOT_IN_CLASS: that part is not in this class'
    when p_at < p_part_starts_at
      then 'TOO_EARLY: this part starts at '
           || to_char(p_part_starts_at at time zone 'UTC', 'DD Mon YYYY HH24:MI')
           || ' UTC, and it cannot be marked delivered before then'
    when p_status not in ('live', 'completed')
      then 'NO_DELIVERY_EVIDENCE: this class was never opened, so there is no record that it was taught'
    when p_partner_seen_at is null or p_partner_seen_at < p_part_starts_at
      then 'NO_DELIVERY_EVIDENCE: no partner of this class was in its live room after this part began'
    else null
  end;
$$;

comment on function public.part_delivery_verdict(text, timestamptz, timestamptz, timestamptz, timestamptz) is
  '258: null when a milestone linked to a part may be marked delivered at p_at; otherwise the refusal. Pure, so 258 proves every branch.';

-- ── 3. The facts, then the verdict. ONE statement per branch. ───────────
create or replace function public.deliverable_delivery_refusal(p_session_id uuid, p_chapter_id uuid)
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  v_status text;
  v_starts timestamptz;
  v_part   timestamptz;
  v_seen   timestamptz;
begin
  if p_chapter_id is null then
    return public.milestone_delivery_refusal(p_session_id);   -- 255, per class
  end if;

  select s.status,
         s.scheduled_at,
         (select p.starts_at
            from public.session_chapter_plan(s.id) p
           where p.chapter_id = p_chapter_id),
         (select max(la.last_seen_at)
            from public.live_attendance la
           where la.session_id = s.id
             and (la.user_id = s.mentor_id
                  or exists (select 1
                               from public.session_co_mentors cm
                              where cm.session_id = s.id
                                and cm.mentor_id = la.user_id
                                and cm.accepted_at is not null
                                and cm.declined_at is null)))
    into v_status, v_starts, v_part, v_seen
    from public.sessions s
   where s.id = p_session_id;

  return public.part_delivery_verdict(v_status, v_starts, v_part, v_seen, now());
end;
$$;

comment on function public.deliverable_delivery_refusal(uuid, uuid) is
  '258: null when a deliverable may be marked delivered now. Per part when it names one (session_chapter_plan, 119), per class (255) when it does not.';

-- When did the teaching a milestone covers begin? Its part's start when it
-- names one, the class start when it does not.
create or replace function public.deliverable_teaching_starts_at(p_session_id uuid, p_chapter_id uuid)
returns timestamptz
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select p.starts_at from public.session_chapter_plan(p_session_id) p
      where p_chapter_id is not null and p.chapter_id = p_chapter_id),
    (select s.scheduled_at from public.sessions s where s.id = p_session_id));
$$;

revoke all on function public.part_delivery_verdict(text, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.part_delivery_verdict(text, timestamptz, timestamptz, timestamptz, timestamptz) to service_role;
revoke all on function public.deliverable_delivery_refusal(uuid, uuid) from public, anon, authenticated;
grant execute on function public.deliverable_delivery_refusal(uuid, uuid) to service_role;
revoke all on function public.deliverable_teaching_starts_at(uuid, uuid) from public, anon, authenticated;
grant execute on function public.deliverable_teaching_starts_at(uuid, uuid) to service_role;

-- ── 4. mark_milestone_complete — 255's body, with the per-part guard ────
create or replace function public.mark_milestone_complete(
  p_deliverable_id uuid
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_del     public.session_deliverables%rowtype;
  v_session public.sessions%rowtype;
  v_window  int;
  v_refusal text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_del from public.session_deliverables
   where id = p_deliverable_id
     for update;
  if not found then
    raise exception 'NOT_FOUND: no such deliverable';
  end if;

  select * into v_session from public.sessions where id = v_del.session_id;
  if v_session.mentor_id <> v_uid then
    raise exception 'FORBIDDEN: only the mentor marks their own milestones';
  end if;

  if v_del.completed_at is not null then
    return json_build_object('deliverable_id', p_deliverable_id, 'changed', false);
  end if;

  -- An earlier tranche under dispute blocks later milestones (020).
  if v_del.tranche is not null and exists (
    select 1 from public.session_disputes d
    where d.session_id = v_del.session_id
      and d.tranche < v_del.tranche
      and d.status in ('gathering','open')
  ) then
    raise exception 'DISPUTE_OPEN: an earlier milestone is disputed - resolve it first';
  end if;

  -- 255 per class, 258 per part.
  v_refusal := public.deliverable_delivery_refusal(v_del.session_id, v_del.chapter_id);
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  select window_hours into v_window from public.dispute_settings where id;

  perform set_config('mentorpool.milestone_rpc', p_deliverable_id::text, true);

  update public.session_deliverables
     set completed_at = now(), completed_by = v_uid
   where id = p_deliverable_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'milestone.completed', 'session_deliverable',
     p_deliverable_id::text,
     json_build_object('session_id', v_del.session_id, 'tranche', v_del.tranche,
                       'chapter_id', v_del.chapter_id,
                       'dispute_window_hours', v_window)::jsonb);

  return json_build_object('deliverable_id', p_deliverable_id, 'changed', true,
                           'dispute_window_hours', v_window);
end;
$$;

-- ── 5. The delivery trigger (255), per part, and the frozen link ────────
create or replace function public.refuse_delivery_before_the_class_ran()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_refusal text;
  v_starts  timestamptz;
  v_class   timestamptz;
begin
  if tg_op = 'UPDATE' then
    if new.chapter_id is distinct from old.chapter_id and pg_trigger_depth() = 1 then
      -- A direct write (depth 1). The FK's own `on delete set null` runs
      -- nested (depth > 1) and is let through: the part is gone.
      select s.scheduled_at into v_class from public.sessions s where s.id = old.session_id;
      if old.completed_at is not null or (v_class is not null and now() >= v_class) then
        raise exception 'PART_LINK_LOCKED: the part a milestone covers cannot be changed once its class has begun or it has been delivered';
      end if;
    end if;

    if old.completed_at is not null then
      if new.completed_at is not null
         and new.completed_at is distinct from old.completed_at then
        raise exception 'DELIVERY_TIME_INVALID: a recorded delivery time cannot be moved';
      end if;
      if new.session_id is distinct from old.session_id
         or new.tranche is distinct from old.tranche then
        raise exception 'CONFLICT: a delivered milestone cannot be moved to another class or tranche';
      end if;
      -- Un-marking (completed_at back to null) withdraws the partner's own
      -- claim and is allowed; re-marking is checked afresh.
      return new;
    end if;
  end if;

  if new.completed_at is null then
    return new;   -- declaring or linking a milestone is not claiming it
  end if;

  if new.completed_at < now() - interval '5 minutes'
     or new.completed_at > now() + interval '1 minute' then
    raise exception 'DELIVERY_TIME_INVALID: a delivery is recorded at the moment it is marked, never backdated or future-dated';
  end if;

  v_refusal := public.deliverable_delivery_refusal(new.session_id, new.chapter_id);
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  v_starts := public.deliverable_teaching_starts_at(new.session_id, new.chapter_id);
  if new.completed_at < v_starts then
    raise exception 'TOO_EARLY: a delivery cannot be dated before the teaching it covers began';
  end if;

  -- Rule 6. `mark_milestone_complete` audits its own write; anything else is
  -- audited here.
  if coalesce(current_setting('mentorpool.milestone_rpc', true), '') <> new.id::text then
    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (v_uid,
       case when v_uid is null then 'system'
            when public.is_admin() then 'admin'
            else 'mentor' end,
       'milestone.completed_directly', 'session_deliverable', new.id::text,
       jsonb_build_object('session_id', new.session_id, 'tranche', new.tranche,
                          'chapter_id', new.chapter_id,
                          'completed_by', new.completed_by, 'op', lower(tg_op)));
  end if;

  return new;
end;
$$;

drop trigger if exists trg_delivered_only_after_the_class_ran on public.session_deliverables;
create trigger trg_delivered_only_after_the_class_ran
  before insert or update of completed_at, session_id, tranche, chapter_id on public.session_deliverables
  for each row execute function public.refuse_delivery_before_the_class_ran();

-- ── 6. Release: hold a tranche marked before the teaching it covers ─────
create or replace function public.class_release_verdict(
  p_status          text,
  p_ends_at         timestamptz,
  p_marked_too_soon boolean,
  p_at              timestamptz
) returns text
language sql stable
set search_path = public
as $$
  select case
    when p_status is null
      then null   -- no such class: the foreign key refuses it, not this
    when p_status <> 'completed'
      then 'SESSION_NOT_COMPLETED: nothing is released before delivery'
    when p_ends_at is null or p_at < p_ends_at
      then 'CLASS_NOT_OVER: this class is scheduled to finish at '
           || coalesce(to_char(p_ends_at at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC', 'an unknown time')
           || ', and nothing is released before then'
    when p_marked_too_soon
      then 'DELIVERY_UNPROVEN: this milestone was marked delivered before the teaching it covers began, so its tranche is held for review'
    else null
  end;
$$;

create or replace function public.refuse_payout_before_the_class_ends()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_refusal text;
begin
  if new.session_id is null then
    return new;   -- not a class payout; nothing here applies
  end if;

  select public.class_release_verdict(
           s.status,
           public.session_ends_at(s.id),
           exists (select 1 from public.session_deliverables d
                    where d.session_id = s.id
                      and d.tranche = new.tranche
                      and d.completed_at is not null
                      and d.completed_at < public.deliverable_teaching_starts_at(s.id, d.chapter_id)),
           now())
    into v_refusal
    from public.sessions s
   where s.id = new.session_id;

  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  return new;
end;
$$;

-- ── 7. Proof, inside the migration ──────────────────────────────────────
-- Every "refused" assertion is coalesce(…, '') not like 'CODE%' — see 255.
do $$
declare
  t0    timestamptz := '2026-10-11 01:00:00+00';
  p2    timestamptz := '2026-10-11 02:00:00+00';   -- a second part, an hour in
  v_msg text;
  v_state text;
begin
  -- The per-part verdict, every branch.
  if coalesce(public.part_delivery_verdict(null, t0, p2, null, p2), '') not like 'NOT_FOUND%' then
    raise exception '258: an unknown class was not refused';
  end if;
  if coalesce(public.part_delivery_verdict('mentor_no_show', t0, p2, p2, p2 + interval '1 hour'), '') not like 'CLASS_DID_NOT_RUN%' then
    raise exception '258: a part of a class that did not run could be marked';
  end if;
  if coalesce(public.part_delivery_verdict('live', t0, null, t0, t0 + interval '1 hour'), '') not like 'PART_NOT_IN_CLASS%' then
    raise exception '258: a part outside the class was not refused';
  end if;
  -- Part 2 an hour in: the CLASS has started, the PART has not.
  if coalesce(public.part_delivery_verdict('live', t0, p2, t0 + interval '30 minutes', t0 + interval '30 minutes'), '') not like 'TOO_EARLY: this part starts at 11 Oct 2026 02:00 UTC%' then
    raise exception '258: a part that has not begun could be marked while an earlier part runs';
  end if;
  if coalesce(public.part_delivery_verdict('confirmed', t0, p2, p2, p2 + interval '5 minutes'), '') not like 'NO_DELIVERY_EVIDENCE%' then
    raise exception '258: a part of a class never opened could be marked';
  end if;
  -- The partner was in the room for Part 1 only, and left before Part 2.
  if coalesce(public.part_delivery_verdict('live', t0, p2, t0 + interval '50 minutes', p2 + interval '10 minutes'), '') not like 'NO_DELIVERY_EVIDENCE: no partner of this class was in its live room after this part began%' then
    raise exception '258: presence before a part began counted for that part';
  end if;
  if public.part_delivery_verdict('live', t0, p2, p2 + interval '5 minutes', p2 + interval '10 minutes') is not null then
    raise exception '258: a part that ran with its partner present was refused';
  end if;

  -- The release text names the teaching, not just the class.
  if coalesce(public.class_release_verdict('completed', t0, true, t0 + interval '1 day'), '') not like 'DELIVERY_UNPROVEN: this milestone was marked delivered before the teaching it covers began%' then
    raise exception '258: the release hold does not say why';
  end if;

  -- Both branches of the facts function resolve and refuse an unknown class.
  if coalesce(public.deliverable_delivery_refusal(gen_random_uuid(), null), '') not like 'NOT_FOUND%'
     or coalesce(public.deliverable_delivery_refusal(gen_random_uuid(), gen_random_uuid()), '') not like 'NOT_FOUND%' then
    raise exception '258: deliverable_delivery_refusal did not refuse an unknown class';
  end if;
  if public.deliverable_teaching_starts_at(gen_random_uuid(), gen_random_uuid()) is not null then
    raise exception '258: an unknown class has a teaching start';
  end if;

  -- The column, its foreign key and the three triggers exist.
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.session_deliverables'::regclass and contype = 'f'
       and confrelid = 'public.session_chapters'::regclass and confdeltype = 'n'
  ) then
    raise exception '258: chapter_id has no on-delete-set-null foreign key to session_chapters';
  end if;
  if (select count(*) from pg_trigger
       where not tgisinternal and tgenabled <> 'D'
         and ((tgrelid = 'public.session_deliverables'::regclass
               and tgname in ('trg_deliverable_part_in_same_class', 'trg_delivered_only_after_the_class_ran'))
           or (tgrelid = 'public.session_chapters'::regclass
               and tgname = 'trg_part_keeps_its_milestones'))) <> 3 then
    raise exception '258: a trigger is missing or disabled';
  end if;

  -- A part from nowhere is refused BEFORE the row is accepted.
  begin
    insert into public.session_deliverables (session_id, label, tranche, chapter_id)
    values (gen_random_uuid(), 'proof 258', 1, gen_random_uuid());
    raise exception '258: a milestone naming a part from nowhere was accepted';
  exception when others then
    get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
    if v_msg not like 'PART_NOT_IN_CLASS%' then
      raise exception '258: the same-class check did not refuse first (% %)', v_state, v_msg;
    end if;
  end;

  -- The redefined delivery trigger RUNS (plpgsql resolves a body only when
  -- it executes): a claimed delivery with no part named reaches the facts
  -- lookup and is refused for an unknown class, before the foreign key.
  begin
    insert into public.session_deliverables (session_id, label, tranche, completed_at)
    values (gen_random_uuid(), 'proof 258', 1, now());
    raise exception '258: a delivered milestone was accepted for a class that does not exist';
  exception when others then
    get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
    if v_msg not like 'NOT_FOUND%' then
      raise exception '258: the delivery trigger did not run to its refusal (% %)', v_state, v_msg;
    end if;
  end;

  -- The redefined payout trigger RUNS too: for a class that does not exist
  -- it has nothing to say, and the foreign key refuses the row (23503).
  begin
    insert into public.payouts (mentor_id, session_id, amount_paise, tranche)
    values (gen_random_uuid(), gen_random_uuid(), 100, 1);
    raise exception '258: a payout for a class that does not exist was accepted';
  exception when others then
    get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
    if v_state <> '23503' then
      raise exception '258: the payout trigger failed to run cleanly (% %)', v_state, v_msg;
    end if;
  end;
end $$;
