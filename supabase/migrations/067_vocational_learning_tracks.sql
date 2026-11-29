-- ═══════════════════════════════════════════════════════════════════════
--  067 — VOCATIONAL AND FIELD-SKILL LEARNING TRACKS
--
--  These are job-readiness and supervised-practice tracks, not automatic
--  claims of government accreditation or trade certification. The feature
--  flag is a master product gate; each vertical remains independently
--  toggleable by operations. A database trigger refuses new vocational
--  campaigns/sessions while the master gate is off, even if a stale client
--  or direct RPC bypasses the application check.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.verticals drop constraint if exists verticals_category_check;
alter table public.verticals add constraint verticals_category_check
  check (category in ('exam','tech','wellness','research','vocational'));

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enableVocationalLearning',false,
  'Show and permit practical job-readiness tracks such as solar technician, industrial fitter, field service and gig-worker readiness. The platform must not imply formal certification unless an accredited institution explicitly provides it.',
  'Vocational and field-skill tracks','learning','medium','beta',null,null,null,true,true
) on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

insert into public.verticals(key,label,category,enabled,sort_order,config) values
  ('solar_technician','Solar technician readiness','vocational',false,110,
   '{"requiresFeatureFlag":"enableVocationalLearning","formalCredentialClaim":false,"deliveryGuidance":"Use supervised practice and safety checklists; do not represent completion as a government licence."}'::jsonb),
  ('industrial_fitter','Industrial fitter readiness','vocational',false,120,
   '{"requiresFeatureFlag":"enableVocationalLearning","formalCredentialClaim":false,"deliveryGuidance":"Practical demonstrations must follow site and equipment safety rules."}'::jsonb),
  ('field_service','Field service technician readiness','vocational',false,130,
   '{"requiresFeatureFlag":"enableVocationalLearning","formalCredentialClaim":false}'::jsonb),
  ('gig_worker_readiness','Gig-worker readiness','vocational',false,140,
   '{"requiresFeatureFlag":"enableVocationalLearning","formalCredentialClaim":false,"deliveryGuidance":"Cover platform literacy, customer communication, safety, rights and financial basics without promising earnings."}'::jsonb)
on conflict (key) do update set
  label=excluded.label,category=excluded.category,sort_order=excluded.sort_order,
  config=excluded.config;

create or replace function public.vocational_vertical_gate()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_role text; v_enabled boolean;
begin
  if new.vertical_key not in ('solar_technician','industrial_fitter','field_service','gig_worker_readiness') then
    return new;
  end if;
  v_role:=case when tg_table_name='campaigns' then 'learner' else 'mentor' end;
  select enabled into v_enabled
    from public.feature_flags_for_current_user(v_role)
   where key='enableVocationalLearning';
  if coalesce(v_enabled,false) is false then raise exception 'FEATURE_DISABLED'; end if;
  return new;
end;
$$;

drop trigger if exists trg_vocational_campaign_gate on public.campaigns;
create trigger trg_vocational_campaign_gate before insert or update of vertical_key on public.campaigns
for each row execute function public.vocational_vertical_gate();

drop trigger if exists trg_vocational_session_gate on public.sessions;
create trigger trg_vocational_session_gate before insert or update of vertical_key on public.sessions
for each row execute function public.vocational_vertical_gate();


-- Keep the master release switch and discoverability in sync. Turning the
-- master OFF immediately makes every vocational vertical dormant; turning it
-- ON makes the four starter tracks available, after which operations may
-- disable individual verticals again. This prevents stale direct links or a
-- raw table query from surfacing a track whose product gate is off.
create or replace function public.sync_vocational_verticals_from_flag()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.key='enableVocationalLearning' and (tg_op='INSERT' or new.enabled is distinct from old.enabled) then
    update public.verticals
       set enabled=new.enabled, updated_at=now()
     where key in ('solar_technician','industrial_fitter','field_service','gig_worker_readiness');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_vocational_verticals_from_flag on public.feature_flags;
create trigger trg_sync_vocational_verticals_from_flag
after insert or update of enabled on public.feature_flags
for each row execute function public.sync_vocational_verticals_from_flag();

-- The flag row was inserted before the trigger in this migration. Apply its
-- current state once so a fresh database and an upgraded database converge.
update public.verticals v
   set enabled=f.enabled, updated_at=now()
  from public.feature_flags f
 where f.key='enableVocationalLearning'
   and v.key in ('solar_technician','industrial_fitter','field_service','gig_worker_readiness');
