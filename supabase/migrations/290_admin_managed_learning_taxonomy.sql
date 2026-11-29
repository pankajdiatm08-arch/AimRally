-- 290 - ADMIN-MANAGED LEARNING TAXONOMY
--
-- Categories are a planning and approval boundary; a track's existing
-- `enabled` switch remains the only public-release boundary.  That keeps a
-- newly prepared category or track from changing the learner experience.

-- The six values already used by verticals become first-class rows.  Legacy
-- rows are active so existing tracks keep their current behaviour.  New rows
-- default inactive and can only be changed through the audited RPC below.
create table public.learning_categories (
  key        text primary key check (key ~ '^[a-z][a-z0-9_]{2,39}$'),
  label      text not null check (length(btrim(label)) between 3 and 80),
  sort_order int not null default 100 check (sort_order between 0 and 100000),
  active     boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.learning_categories is
  'Approved learning-field taxonomy. Active permits an admin to prepare tracks in the category; a vertical remains absent from learner surfaces until its own enabled switch is on.';

insert into public.learning_categories (key, label, sort_order, active) values
  ('exam',       'Government exams',       10, true),
  ('tech',       'Software and tech',      20, true),
  ('vocational', 'Skilled trades',         30, true),
  ('career',     'Career and soft skills', 40, true),
  ('research',   'Research',               50, true),
  ('wellness',   'Health and wellbeing',   60, true)
on conflict (key) do nothing;

-- Add the FK before removing each legacy allow-list.  This preserves a valid
-- constraint throughout the migration while allowing future approved keys
-- without a code deployment.
alter table public.verticals
  drop constraint if exists verticals_category_fkey;
alter table public.verticals
  add constraint verticals_category_fkey
  foreign key (category) references public.learning_categories(key)
  on update restrict on delete restrict;
alter table public.verticals
  drop constraint if exists verticals_category_check;

alter table public.landing_settings
  drop constraint if exists landing_settings_featured_category_fkey;
alter table public.landing_settings
  add constraint landing_settings_featured_category_fkey
  foreign key (featured_category) references public.learning_categories(key)
  on update restrict on delete restrict;
alter table public.landing_settings
  drop constraint if exists landing_settings_featured_category_check;

alter table public.onboarding_questions
  drop constraint if exists onboarding_questions_applies_category_fkey;
alter table public.onboarding_questions
  add constraint onboarding_questions_applies_category_fkey
  foreign key (applies_category) references public.learning_categories(key)
  on update restrict on delete restrict;
alter table public.onboarding_questions
  drop constraint if exists onboarding_questions_applies_category_check;

-- Category deactivation checks this narrow partial index; it does not make
-- category activity a second reader-side visibility condition.
create index if not exists idx_verticals_enabled_category
  on public.verticals (category)
  where enabled;

alter table public.learning_categories enable row level security;

create policy learning_categories_active_or_platform_read
  on public.learning_categories for select
  using (active or public.has_scope('platform'));

-- There is deliberately no client write policy.  The grants make the same
-- boundary explicit for callers that bypass PostgREST policy evaluation.
grant select on table public.learning_categories to anon, authenticated, service_role;
revoke insert, update, delete, truncate on table public.learning_categories from anon, authenticated;

create trigger trg_touch_learning_categories
  before update on public.learning_categories
  for each row execute function public.touch_updated_at();

-- A live track may never belong to an inactive category.  The parent row is
-- locked so a track-enable and category-deactivate race serializes safely:
-- one succeeds and the other is refused, never an invalid committed state.
create or replace function public.enforce_learning_track_category_active()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_active boolean;
begin
  if new.enabled then
    select c.active into v_active
      from public.learning_categories c
     where c.key = new.category
       for update;

    if not found or not coalesce(v_active, false) then
      raise exception 'CATEGORY_INACTIVE: activate the category before enabling a track';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_learning_track_category_active on public.verticals;
create trigger trg_learning_track_category_active
  before insert or update of category, enabled on public.verticals
  for each row execute function public.enforce_learning_track_category_active();

-- The reverse rule stops a category edit from silently orphaning a live track.
create or replace function public.prevent_learning_category_deactivation_with_enabled_tracks()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if old.active and not new.active and exists (
    select 1
      from public.verticals v
     where v.category = new.key
       and v.enabled
  ) then
    raise exception 'CATEGORY_IN_USE: disable every enabled track in this category first';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_learning_category_enabled_tracks on public.learning_categories;
create trigger trg_learning_category_enabled_tracks
  before update of active on public.learning_categories
  for each row execute function public.prevent_learning_category_deactivation_with_enabled_tracks();

-- The console/API rollout is independent from the taxonomy data.  It ships
-- off, and every audience is expressly excluded; an admin can later use the
-- normal rollout controls to allow this platform-only workflow.
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableAdminManagedTaxonomy',
  'Admin-managed learning taxonomy',
  'Allow platform staff to stage learning categories and dormant learning tracks without a deployment. New categories begin inactive and new tracks begin disabled, so neither appears to learners until separately reviewed and enabled.',
  'operations', 'medium', 'beta',
  'none', false, false, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

-- The console exposes this administrative workflow only on its global launch
-- state.  The database uses that same root-row condition, rather than a
-- listed-user override, so a caller cannot reach a write the console hides.
create or replace function public.admin_upsert_learning_category(
  p_key        text,
  p_label      text,
  p_sort_order int,
  p_active     boolean,
  p_reason     text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_flag_on boolean;
  v_key text := lower(btrim(coalesce(p_key, '')));
  v_label text := btrim(coalesce(p_label, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_existing public.learning_categories%rowtype;
  v_before jsonb := null;
  v_after jsonb;
begin
  perform public.require_scope('platform');

  select true into v_flag_on
    from public.feature_flags f
   where f.key = 'enableAdminManagedTaxonomy'
     and f.enabled
     and f.rollout = 'all'
     and f.parent_key is null;
  if not coalesce(v_flag_on, false) then
    raise exception 'FEATURE_DISABLED';
  end if;

  if length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;
  if length(v_reason) > 500
     or v_key !~ '^[a-z][a-z0-9_]{2,39}$'
     or length(v_label) not between 3 and 80
     or p_sort_order is null
     or p_sort_order not between 0 and 100000
     or p_active is null then
    raise exception 'VALIDATION_FAILED';
  end if;

  select * into v_existing
    from public.learning_categories
   where key = v_key
     for update;

  if found then
    v_before := jsonb_build_object(
      'key', v_existing.key,
      'label', v_existing.label,
      'sortOrder', v_existing.sort_order,
      'active', v_existing.active
    );

    update public.learning_categories
       set label = v_label,
           sort_order = p_sort_order,
           active = p_active
     where key = v_key;
  else
    if p_active then
      raise exception 'VALIDATION_FAILED: a new category must be created inactive';
    end if;

    insert into public.learning_categories (key, label, sort_order, active)
    values (v_key, v_label, p_sort_order, false);
  end if;

  v_after := jsonb_build_object(
    'key', v_key,
    'label', v_label,
    'sortOrder', p_sort_order,
    'active', p_active
  );

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (
    auth.uid(), 'admin', 'learning_category.upserted', 'learning_category', v_key, v_reason,
    jsonb_build_object('before', v_before, 'after', v_after)
  );

  return v_after;
end;
$$;

comment on function public.admin_upsert_learning_category(text, text, int, boolean, text) is
  'Platform scope and enableAdminManagedTaxonomy. Creates a category inactive; an existing category can be reviewed, activated, reordered or renamed with an audit reason. Returns {key,label,sortOrder,active}.';

create or replace function public.admin_create_learning_track(
  p_key        text,
  p_label      text,
  p_category   text,
  p_sort_order int,
  p_reason     text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_flag_on boolean;
  v_key text := lower(btrim(coalesce(p_key, '')));
  v_label text := btrim(coalesce(p_label, ''));
  v_category text := lower(btrim(coalesce(p_category, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_category_active boolean;
  v_after jsonb;
begin
  perform public.require_scope('platform');

  select true into v_flag_on
    from public.feature_flags f
   where f.key = 'enableAdminManagedTaxonomy'
     and f.enabled
     and f.rollout = 'all'
     and f.parent_key is null;
  if not coalesce(v_flag_on, false) then
    raise exception 'FEATURE_DISABLED';
  end if;

  if length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;
  if length(v_reason) > 500
     or v_key !~ '^[a-z][a-z0-9_]{2,39}$'
     or v_category !~ '^[a-z][a-z0-9_]{2,39}$'
     or length(v_label) not between 3 and 80
     or p_sort_order is null
     or p_sort_order not between 0 and 100000 then
    raise exception 'VALIDATION_FAILED';
  end if;

  -- This lock also serializes the category state with the track insert and
  -- the trigger that guards later publication through admin_set_flag.
  select c.active into v_category_active
    from public.learning_categories c
   where c.key = v_category
     for update;
  if not found or not coalesce(v_category_active, false) then
    raise exception 'CATEGORY_INACTIVE: activate the category before creating a track';
  end if;

  if exists (select 1 from public.verticals where key = v_key) then
    raise exception 'TRACK_EXISTS';
  end if;

  -- `enabled` is deliberately not an input.  Release controls remain the
  -- only door that can publish a newly staged track.
  insert into public.verticals (key, label, category, enabled, sort_order, config)
  values (v_key, v_label, v_category, false, p_sort_order, '{}'::jsonb);

  v_after := jsonb_build_object(
    'key', v_key,
    'label', v_label,
    'category', v_category,
    'sortOrder', p_sort_order,
    'enabled', false
  );

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (
    auth.uid(), 'admin', 'learning_track.created', 'vertical', v_key, v_reason, v_after
  );

  return v_after;
end;
$$;

comment on function public.admin_create_learning_track(text, text, text, int, text) is
  'Platform scope and enableAdminManagedTaxonomy. Adds one previously absent vertical under an active category. Every new track is disabled and must be released through existing controls. Returns {key,label,category,sortOrder,enabled}.';

revoke all on function public.admin_upsert_learning_category(text, text, int, boolean, text) from public, anon;
revoke all on function public.admin_create_learning_track(text, text, text, int, text) from public, anon;
grant execute on function public.admin_upsert_learning_category(text, text, int, boolean, text) to authenticated, service_role;
grant execute on function public.admin_create_learning_track(text, text, text, int, text) to authenticated, service_role;

-- The landing setting already existed before this taxonomy console.  It keeps
-- its existing authority and audit trail, but its validation now follows the
-- dynamic approved-category table rather than a static SQL list.
create or replace function public.admin_set_landing_featured_category(
  p_category text,
  p_reason   text
)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_category text := nullif(lower(btrim(coalesce(p_category, ''))), '');
  v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before   text;
begin
  perform public.require_scope('platform');

  if v_category is not null and not exists (
    select 1
      from public.learning_categories c
     where c.key = v_category
       and c.active
  ) then
    raise exception 'VALIDATION_FAILED: the featured field must be an active learning category or none';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why the landing page should lead with a different field';
  end if;
  if length(v_reason) > 500 then
    raise exception 'VALIDATION_FAILED: a reason is at most 500 characters';
  end if;

  select s.featured_category into v_before
    from public.landing_settings s
   where s.id
     for update;
  if not found then
    raise exception 'CONFIGURATION_MISSING: the landing settings row is missing';
  end if;

  update public.landing_settings s
     set featured_category = v_category, updated_by = v_uid, updated_at = now()
   where s.id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'landing_settings.featured_category_set', 'landing_settings', 'featured_category',
          v_reason, jsonb_build_object('before', v_before, 'after', v_category));

  return json_build_object('featuredCategory', v_category);
end;
$$;

comment on function public.admin_set_landing_featured_category(text, text) is
  'Platform scope. Sets the landing page featured field to an active learning category, or null for neutral order, with a reason and audit row. Returns {featuredCategory}.';

revoke all on function public.admin_set_landing_featured_category(text, text) from public, anon;
grant execute on function public.admin_set_landing_featured_category(text, text) to authenticated, service_role;

-- The onboarding question authoring RPC now validates the same dynamic,
-- active category condition before the FK persists the key.  Existing fields
-- and the rest of the writer's behaviour remain unchanged.
create or replace function public.admin_upsert_onboarding_question(
  p_id uuid,p_key text,p_label text,p_help_text text,p_answer_type text,p_required boolean,
  p_applies_vertical text,p_applies_category text,p_applies_goal text,p_options jsonb,p_sort_order int,p_active boolean,p_reason text
) returns uuid language plpgsql security definer set search_path=public as $$
declare
  v_id uuid := coalesce(p_id, gen_random_uuid());
  v_category text := nullif(lower(btrim(coalesce(p_applies_category, ''))), '');
begin
  perform public.require_scope('platform');
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if p_key !~ '^[a-z][a-z0-9_]{2,39}$'
     or length(trim(p_label)) not between 3 and 180
     or p_answer_type not in ('text','single_select','multi_select','boolean')
     or p_options is null
     or jsonb_typeof(p_options) <> 'array' then
    raise exception 'VALIDATION_FAILED';
  end if;
  if v_category is not null and not exists (
    select 1 from public.learning_categories c
     where c.key = v_category and c.active
  ) then
    raise exception 'VALIDATION_FAILED: the question category must be an active learning category';
  end if;

  insert into public.onboarding_questions(id,key,label,help_text,answer_type,required,applies_vertical_key,applies_category,applies_goal_code,options_json,active,sort_order,created_by,updated_by)
  values(v_id,p_key,trim(p_label),nullif(trim(p_help_text),''),p_answer_type,p_required,p_applies_vertical,v_category,p_applies_goal,p_options,p_active,p_sort_order,auth.uid(),auth.uid())
  on conflict(id) do update set key=excluded.key,label=excluded.label,help_text=excluded.help_text,answer_type=excluded.answer_type,required=excluded.required,applies_vertical_key=excluded.applies_vertical_key,applies_category=excluded.applies_category,applies_goal_code=excluded.applies_goal_code,options_json=excluded.options_json,active=excluded.active,sort_order=excluded.sort_order,updated_by=auth.uid(),updated_at=now();
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason)
  values(auth.uid(),'admin','onboarding.question.upserted','onboarding_question',v_id::text,trim(p_reason));
  return v_id;
end;
$$;

revoke all on function public.admin_upsert_onboarding_question(uuid,text,text,text,text,boolean,text,text,text,jsonb,int,boolean,text) from public, anon;
grant execute on function public.admin_upsert_onboarding_question(uuid,text,text,text,text,boolean,text,text,text,jsonb,int,boolean,text) to authenticated,service_role;

-- Migration-time invariant checks give a clear failure before a category edit
-- could reach the public paths.  These do not mutate production data.
do $$
declare
  v_flag public.feature_flags%rowtype;
begin
  if exists (
    select 1
      from public.verticals v
      left join public.learning_categories c on c.key = v.category
     where v.enabled
       and coalesce(c.active, false) is not true
  ) then
    raise exception '290: an enabled track belongs to an inactive or missing learning category';
  end if;

  select * into v_flag from public.feature_flags
   where key = 'enableAdminManagedTaxonomy';
  if not found then
    raise exception '290: enableAdminManagedTaxonomy was not created';
  end if;
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '290: enableAdminManagedTaxonomy must ship off (rollout=%, enabled=%)', v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not false
     or v_flag.mentor_enabled is not false
     or v_flag.anonymous_enabled is not false
     or v_flag.category <> 'operations'
     or v_flag.risk_level <> 'medium'
     or v_flag.lifecycle <> 'beta'
     or v_flag.is_guardrail is not false
     or v_flag.is_connected is not true
     or v_flag.parent_key is not null then
    raise exception '290: enableAdminManagedTaxonomy metadata is not as declared';
  end if;
end;
$$;
