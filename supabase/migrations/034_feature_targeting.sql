-- 034 — Audience-aware runtime flags and stable usernames
--
-- `enabled` remains the emergency master switch. When it is on, the
-- evaluation order is explicit user override -> active-role audience.
-- A user override never bypasses a disabled master switch.

alter table public.profiles add column if not exists username text;
alter table public.profiles
  add constraint profiles_username_format
  check (username is null or username ~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$');
create unique index if not exists idx_profiles_username_ci
  on public.profiles (lower(username)) where username is not null;

alter table public.feature_flags
  add column if not exists label text,
  add column if not exists category text,
  add column if not exists risk_level text,
  add column if not exists lifecycle text,
  add column if not exists learner_enabled boolean,
  add column if not exists mentor_enabled boolean,
  add column if not exists anonymous_enabled boolean,
  add column if not exists is_guardrail boolean not null default false;

update public.feature_flags
set label = coalesce(label, key),
    category = coalesce(category, 'operations'),
    risk_level = coalesce(risk_level, 'low'),
    lifecycle = coalesce(lifecycle, 'active'),
    learner_enabled = coalesce(learner_enabled, enabled),
    mentor_enabled = coalesce(mentor_enabled, enabled),
    anonymous_enabled = coalesce(anonymous_enabled, enabled);

alter table public.feature_flags
  alter column label set not null,
  alter column category set not null,
  alter column risk_level set not null,
  alter column lifecycle set not null,
  alter column learner_enabled set not null,
  alter column mentor_enabled set not null,
  alter column anonymous_enabled set not null,
  alter column category set default 'operations',
  alter column risk_level set default 'low',
  alter column lifecycle set default 'active',
  alter column learner_enabled set default false,
  alter column mentor_enabled set default false,
  alter column anonymous_enabled set default false;

/**
 * ⚠️  THESE TWO VOCABULARIES WERE TOO NARROW FOR THE ROWS LATER MIGRATIONS
 *     INSERT, AND EVERY ONE OF THOSE MIGRATIONS FAILED.
 *
 *     Found by the first real-Postgres run. Three separate migrations were
 *     rejected outright:
 *
 *       088  lifecycle 'superseded'  — a flag kept for its audit trail after
 *                                      being replaced
 *       131  category  'identity'    — email/password sign-in
 *       160  lifecycle 'core'        — a mandatory learner protection that
 *                                      cannot be switched off (6 flags use it)
 *
 *     `core` and `superseded` are not sloppiness; they are the two states this
 *     product actually needed and the constraint predates. `core` is what
 *     `enableNonDeliveryRefunds` is — a guardrail, not a feature in beta. And
 *     `identity` is a genuine category alongside `trust`: signing in is not
 *     the same concern as safety.
 *
 *     ⚠️  WIDENED HERE RATHER THAN IN A LATER MIGRATION because the first
 *         violating insert is in 088 — a fix numbered after it comes too late,
 *         and one numbered between 034 and 088 would leave the constraint
 *         momentarily inconsistent with its own comment. Nothing has ever been
 *         applied to any database, so there is no history to preserve.
 *
 *     The mock driver accepted all of these, because a CSV has no CHECK
 *     constraints. That is the divergence in its purest form: the offline
 *     store said yes to values Postgres refuses.
 */
alter table public.feature_flags
  add constraint feature_flags_category_check
    check (category in ('learning','delivery','money','trust','identity',
                        'growth','support','operations','experimental')),
  add constraint feature_flags_risk_check check (risk_level in ('low','medium','high')),
  add constraint feature_flags_lifecycle_check
    check (lifecycle in ('active','beta','planned','core','superseded'));

create table public.feature_flag_user_overrides (
  flag_key text not null references public.feature_flags(key) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  enabled boolean not null,
  reason text not null,
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (flag_key, user_id)
);
create index idx_flag_overrides_user on public.feature_flag_user_overrides (user_id, flag_key);
alter table public.feature_flag_user_overrides enable row level security;
create policy flag_overrides_self_or_platform_admin_read
  on public.feature_flag_user_overrides for select
  using (user_id = auth.uid() or public.has_scope('platform'));

alter table public.flag_audit drop constraint if exists flag_audit_scope_check;
alter table public.flag_audit add constraint flag_audit_scope_check
  check (scope in ('flag','vertical','flag_learner','flag_mentor','flag_anonymous','flag_user'));

create or replace function public.feature_flags_for_current_user(p_role text default null)
returns table (key text, enabled boolean, source text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is not null then
    if p_role in ('learner','mentor','admin') and exists (
      select 1 from public.role_memberships
      where user_id = v_uid and role = p_role and status = 'active'
    ) then
      v_role := p_role;
    else
      select p.active_role into v_role from public.profiles p
      where p.id = v_uid and exists (
        select 1 from public.role_memberships r
        where r.user_id = p.id and r.role = p.active_role and r.status = 'active'
      );
      if v_role is null then
        select r.role into v_role from public.role_memberships r
        where r.user_id = v_uid and r.status = 'active'
        order by case r.role when 'learner' then 1 when 'mentor' then 2 else 3 end
        limit 1;
      end if;
    end if;
  end if;

  return query
  select f.key,
    case
      when not f.enabled then false
      when o.user_id is not null then o.enabled
      when v_uid is null then f.anonymous_enabled
      when v_role = 'learner' then f.learner_enabled
      when v_role = 'mentor' then f.mentor_enabled
      else f.enabled
    end,
    case
      when not f.enabled then 'master_off'
      when o.user_id is not null then 'user_override'
      when v_uid is null then 'anonymous'
      when v_role = 'learner' then 'learner'
      when v_role = 'mentor' then 'mentor'
      else 'master'
    end
  from public.feature_flags f
  left join public.feature_flag_user_overrides o
    on o.flag_key = f.key and o.user_id = v_uid
  order by f.key;
end;
$$;

create or replace function public.admin_set_flag_audience(
  p_key text, p_audience text, p_enabled boolean, p_reason text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_old boolean;
  v_scope text;
begin
  perform public.require_scope('platform');
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if not exists (select 1 from public.feature_flags where key = p_key) then raise exception 'UNKNOWN_FLAG'; end if;

  if p_audience = 'global' then
    select enabled into v_old from public.feature_flags where key = p_key;
    update public.feature_flags set enabled = p_enabled, updated_by = auth.uid(), updated_at = now() where key = p_key;
    v_scope := 'flag';
  elsif p_audience = 'learner' then
    select learner_enabled into v_old from public.feature_flags where key = p_key;
    update public.feature_flags set learner_enabled = p_enabled, updated_by = auth.uid(), updated_at = now() where key = p_key;
    v_scope := 'flag_learner';
  elsif p_audience = 'mentor' then
    select mentor_enabled into v_old from public.feature_flags where key = p_key;
    update public.feature_flags set mentor_enabled = p_enabled, updated_by = auth.uid(), updated_at = now() where key = p_key;
    v_scope := 'flag_mentor';
  elsif p_audience = 'anonymous' then
    select anonymous_enabled into v_old from public.feature_flags where key = p_key;
    update public.feature_flags set anonymous_enabled = p_enabled, updated_by = auth.uid(), updated_at = now() where key = p_key;
    v_scope := 'flag_anonymous';
  else
    raise exception 'VALIDATION_FAILED: unknown flag audience';
  end if;

  insert into public.flag_audit (scope,target_key,old_value,new_value,changed_by,reason)
  values (v_scope,p_key,v_old,p_enabled,auth.uid(),trim(p_reason));
  insert into public.audit_log (actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values (auth.uid(),'admin','flag.audience_changed','feature_flag',p_key,trim(p_reason),
          jsonb_build_object('audience',p_audience,'old',v_old,'new',p_enabled));
  return json_build_object('key',p_key,'audience',p_audience,'enabled',p_enabled);
end;
$$;

create or replace function public.admin_set_flag_user_overrides(
  p_key text, p_identifiers text[], p_action text, p_reason text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_identifier text;
  v_profile public.profiles%rowtype;
  v_resolved jsonb := '[]'::jsonb;
  v_unresolved jsonb := '[]'::jsonb;
  v_enabled boolean := p_action = 'set_on';
begin
  perform public.require_scope('platform');
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if not exists (select 1 from public.feature_flags where key = p_key) then raise exception 'UNKNOWN_FLAG'; end if;
  if p_action not in ('set_on','set_off','clear') then raise exception 'VALIDATION_FAILED: invalid override action'; end if;
  if p_identifiers is null or array_length(p_identifiers,1) is null then raise exception 'VALIDATION_FAILED: identifiers required'; end if;

  foreach v_identifier in array p_identifiers loop
    v_identifier := trim(v_identifier);
    if v_identifier = '' then continue; end if;
    select p.* into v_profile from public.profiles p
    where p.id::text = v_identifier
       or lower(p.username) = lower(v_identifier)
       or lower(p.email) = lower(v_identifier)
    order by case when p.id::text = v_identifier then 1 when lower(p.username) = lower(v_identifier) then 2 else 3 end
    limit 1;

    if not found then
      v_unresolved := v_unresolved || to_jsonb(v_identifier);
      continue;
    end if;

    if p_action = 'clear' then
      delete from public.feature_flag_user_overrides where flag_key = p_key and user_id = v_profile.id;
    else
      insert into public.feature_flag_user_overrides (flag_key,user_id,enabled,reason,updated_by)
      values (p_key,v_profile.id,v_enabled,trim(p_reason),auth.uid())
      on conflict (flag_key,user_id) do update
      set enabled=excluded.enabled, reason=excluded.reason, updated_by=excluded.updated_by, updated_at=now();
    end if;

    insert into public.flag_audit (scope,target_key,old_value,new_value,changed_by,reason)
    values ('flag_user',p_key || ':' || v_profile.id::text,null,
            case when p_action='clear' then null else v_enabled end,auth.uid(),trim(p_reason));
    v_resolved := v_resolved || jsonb_build_object(
      'userId',v_profile.id,'username',v_profile.username,'fullName',v_profile.full_name,'action',p_action
    );
  end loop;

  insert into public.audit_log (actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values (auth.uid(),'admin','flag.user_overrides_changed','feature_flag',p_key,trim(p_reason),
          jsonb_build_object('action',p_action,'resolved',v_resolved,'unresolved',v_unresolved));
  return json_build_object('resolved',v_resolved,'unresolved',v_unresolved);
end;
$$;

create or replace function public.admin_flag_overrides(p_key text)
returns table (user_id uuid, username text, full_name text, email text, enabled boolean, reason text, updated_at timestamptz)
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.require_scope('platform');
  return query
    select o.user_id,p.username,p.full_name,p.email,o.enabled,o.reason,o.updated_at
    from public.feature_flag_user_overrides o join public.profiles p on p.id=o.user_id
    where o.flag_key=p_key
    order by coalesce(p.username,p.full_name,p.email,p.id::text);
end;
$$;

insert into public.feature_flags
  (key,enabled,description,label,category,risk_level,lifecycle,learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail)
values
  ('enableRefundTermsAtCreation',false,'Choose learner-visible refund terms while publishing a paid class.','Refund terms during class setup','money','high','beta',false,false,false,false),
  ('enableOfflineVisitRequests',false,'Submit a support-reviewed in-person class or campus-visit request.','In-person class requests','support','medium','beta',false,false,false,false),
  ('enableRescheduling',true,'Reschedule within the existing two-change cap; learners reconfirm.','Reschedule a class','delivery','medium','active',true,true,false,true),
  ('enableMentorReplacementRequests',false,'Learners may request a support-reviewed mentor replacement.','Mentor replacement requests','support','high','beta',false,false,false,false),
  ('enableLearnerSeatTransferRequests',false,'Payers may request a support-reviewed learner seat transfer.','Learner seat transfer requests','support','high','beta',false,false,false,false),
  ('enableLowerEnvTestLab',false,'Lower-environment persona factory and guided learner, mentor and live-class journeys.','Lower-environment test lab','operations','low','beta',false,false,false,false)
on conflict (key) do nothing;
