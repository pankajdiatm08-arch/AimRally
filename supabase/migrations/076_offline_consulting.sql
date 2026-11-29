-- ═══════════════════════════════════════════════════════════════════════
--  076 — OFFLINE CONSULTING INVITES + ITEMISED COST AGREEMENT
--
--  A learner may invite a verified Learning Partner to an in-person
--  advisory engagement in a city on a stated date. The request stores only
--  a broad city/area and a public-venue category — never a home address,
--  phone number or off-platform handle. Travel and delivery costs are shown
--  as integer paise and agreed before acceptance.
--
--  This is intentionally separate from online sessions. Payment automation
--  remains behind its own high-risk flag; publishing this migration cannot
--  silently start collecting travel money.
-- ═══════════════════════════════════════════════════════════════════════

create table public.offline_consulting_requests (
  id                         uuid primary key default gen_random_uuid(),
  requester_id               uuid not null references public.profiles(id) on delete cascade,
  preferred_partner_id       uuid references public.profiles(id) on delete set null,
  accepted_by                uuid references public.profiles(id) on delete set null,
  title                      text not null check (length(trim(title)) between 5 and 160),
  outcome                    text not null check (length(trim(outcome)) between 10 and 1600),
  city_code                  text not null check (city_code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  city_label                 text not null check (length(trim(city_label)) between 2 and 80),
  area_label                 text check (area_label is null or length(trim(area_label)) between 2 and 80),
  venue_type                 text not null check (venue_type in (
                               'campus','coworking','training_centre','public_library',
                               'client_site','other_public'
                             )),
  starts_at                  timestamptz not null,
  timezone                   text not null check (timezone ~ '^[A-Za-z]+/[A-Za-z_+\-0-9/]+$'),
  duration_minutes           integer not null check (duration_minutes between 30 and 480),
  capacity                   integer not null default 1 check (capacity between 1 and 100),
  visibility                 text not null default 'selected_partner'
                             check (visibility in ('selected_partner','verified_partners')),
  status                     text not null default 'open'
                             check (status in ('open','accepted','declined','cancelled','completed')),
  professional_fee_paise     integer not null default 0 check (professional_fee_paise >= 0),
  transport_paise            integer not null default 0 check (transport_paise >= 0),
  accommodation_paise        integer not null default 0 check (accommodation_paise >= 0),
  venue_paise                integer not null default 0 check (venue_paise >= 0),
  equipment_rental_paise     integer not null default 0 check (equipment_rental_paise >= 0),
  consumables_paise          integer not null default 0 check (consumables_paise >= 0),
  maintenance_paise          integer not null default 0 check (maintenance_paise >= 0),
  contingency_paise          integer not null default 0 check (contingency_paise >= 0),
  quote_total_paise          integer generated always as (
                               professional_fee_paise + transport_paise + accommodation_paise +
                               venue_paise + equipment_rental_paise + consumables_paise +
                               maintenance_paise + contingency_paise
                             ) stored,
  cost_responsibility_note   text check (cost_responsibility_note is null or length(trim(cost_responsibility_note)) <= 800),
  logistics_note             text check (logistics_note is null or length(trim(logistics_note)) <= 1000),
  safety_acknowledged_at     timestamptz not null,
  accepted_at                timestamptz,
  cancelled_at               timestamptz,
  completed_at               timestamptz,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  constraint offline_not_self check (preferred_partner_id is null or preferred_partner_id <> requester_id),
  constraint offline_acceptance_is_whole check (
    (status='accepted' and accepted_by is not null and accepted_at is not null)
    or (status<>'accepted' and (accepted_by is null or status in ('cancelled','completed')))
  ),
  constraint offline_cancel_timestamp check ((status='cancelled') = (cancelled_at is not null)),
  constraint offline_complete_timestamp check ((status='completed') = (completed_at is not null))
);

create table public.offline_consulting_attendees (
  request_id      uuid not null references public.offline_consulting_requests(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  attendee_role   text not null check (attendee_role in ('requester','partner','learner')),
  status          text not null default 'invited' check (status in ('invited','accepted','declined','removed')),
  invited_by      uuid not null references public.profiles(id),
  invited_at      timestamptz not null default now(),
  responded_at    timestamptz,
  primary key (request_id,user_id),
  constraint attendee_response_timestamp check (
    (status='invited' and responded_at is null) or (status<>'invited' and responded_at is not null)
  )
);

create index idx_offline_requests_partner on public.offline_consulting_requests(preferred_partner_id,status,starts_at);
create index idx_offline_requests_open on public.offline_consulting_requests(status,visibility,starts_at);
create index idx_offline_attendees_user on public.offline_consulting_attendees(user_id,status,invited_at desc);

create trigger trg_touch_offline_consulting before update on public.offline_consulting_requests
for each row execute function public.touch_updated_at();

alter table public.offline_consulting_requests enable row level security;
alter table public.offline_consulting_attendees enable row level security;

create policy offline_requests_read_parties on public.offline_consulting_requests for select using (
  requester_id=auth.uid() or preferred_partner_id=auth.uid() or accepted_by=auth.uid()
  or exists (
    select 1 from public.offline_consulting_attendees a
     where a.request_id=id and a.user_id=auth.uid() and a.status<>'removed'
  )
  or (
    status='open' and visibility='verified_partners'
    and public.is_verified_mentor(auth.uid())
  )
);

create policy offline_attendees_read_parties on public.offline_consulting_attendees for select using (
  user_id=auth.uid()
  or exists (
    select 1 from public.offline_consulting_requests r
     where r.id=request_id and auth.uid() in (r.requester_id,r.preferred_partner_id,r.accepted_by)
  )
);

-- Mutations are RPC-only so a client cannot skip state checks or rewrite a
-- cost agreement after acceptance.
create policy offline_requests_no_direct_insert on public.offline_consulting_requests for insert with check (false);
create policy offline_requests_no_direct_update on public.offline_consulting_requests for update using (false);
create policy offline_attendees_no_direct_insert on public.offline_consulting_attendees for insert with check (false);
create policy offline_attendees_no_direct_update on public.offline_consulting_attendees for update using (false);

create or replace function public.offline_text_flagged(p_text text)
returns boolean language sql immutable as $$
  select p_text is not null and (
    p_text ~* 'https?://|www\.'
    or p_text ~* '\y[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\y'
    or p_text ~* '(\+?91[- .]?)?[6-9][0-9]{9}'
    or p_text ~* '\y(whatsapp|telegram|signal|instagram|dm me|call me|text me|home address|residence)\y'
  );
$$;

create or replace function public.offline_feature_enabled(p_key text,p_role text)
returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select enabled from public.feature_flags_for_current_user(p_role) where key=p_key),false);
$$;

create or replace function public.create_offline_consulting_request(
  p_preferred_partner_id uuid,
  p_title text,
  p_outcome text,
  p_city_code text,
  p_city_label text,
  p_area_label text,
  p_venue_type text,
  p_starts_at timestamptz,
  p_timezone text,
  p_duration_minutes integer,
  p_capacity integer,
  p_visibility text,
  p_professional_fee_paise integer,
  p_transport_paise integer,
  p_accommodation_paise integer,
  p_venue_paise integer,
  p_equipment_rental_paise integer,
  p_consumables_paise integer,
  p_maintenance_paise integer,
  p_contingency_paise integer,
  p_cost_responsibility_note text,
  p_logistics_note text,
  p_safety_acknowledged boolean
) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_id uuid; v_limit json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.offline_feature_enabled('enableOfflineConsulting','learner') then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if coalesce(p_safety_acknowledged,false) is false then raise exception 'SAFETY_ACKNOWLEDGEMENT_REQUIRED'; end if;
  if p_preferred_partner_id=v_uid then raise exception 'CONFLICT'; end if;
  if p_visibility='selected_partner' and p_preferred_partner_id is null then raise exception 'VALIDATION_FAILED'; end if;
  if p_preferred_partner_id is not null and not public.is_verified_mentor(p_preferred_partner_id) then raise exception 'MENTOR_NOT_VERIFIED'; end if;
  if p_starts_at <= now()+interval '12 hours' then raise exception 'VALIDATION_FAILED'; end if;
  if public.offline_text_flagged(p_title) or public.offline_text_flagged(p_outcome)
     or public.offline_text_flagged(p_area_label) or public.offline_text_flagged(p_cost_responsibility_note)
     or public.offline_text_flagged(p_logistics_note) then raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED'; end if;
  if lower(trim(coalesce(p_city_code,''))) !~ '^[a-z0-9][a-z0-9_-]{1,39}$'
     or length(trim(coalesce(p_city_label,''))) not between 2 and 80
     or length(trim(coalesce(p_title,''))) not between 5 and 160
     or length(trim(coalesce(p_outcome,''))) not between 10 and 1600
     or p_duration_minutes not between 30 and 480
     or p_capacity not between 1 and 100
     or p_visibility not in ('selected_partner','verified_partners')
     or p_venue_type not in ('campus','coworking','training_centre','public_library','client_site','other_public')
     or least(coalesce(p_professional_fee_paise,0),coalesce(p_transport_paise,0),coalesce(p_accommodation_paise,0),coalesce(p_venue_paise,0),coalesce(p_equipment_rental_paise,0),coalesce(p_consumables_paise,0),coalesce(p_maintenance_paise,0),coalesce(p_contingency_paise,0)) < 0
     then raise exception 'VALIDATION_FAILED'; end if;

  select public.consume_rate_limit('offline_consulting_create',v_uid::text,5,86400) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean,false) is false then raise exception 'RATE_LIMITED'; end if;

  insert into public.offline_consulting_requests(
    requester_id,preferred_partner_id,title,outcome,city_code,city_label,area_label,venue_type,
    starts_at,timezone,duration_minutes,capacity,visibility,
    professional_fee_paise,transport_paise,accommodation_paise,venue_paise,equipment_rental_paise,
    consumables_paise,maintenance_paise,contingency_paise,cost_responsibility_note,logistics_note,safety_acknowledged_at
  ) values (
    v_uid,p_preferred_partner_id,trim(p_title),trim(p_outcome),lower(trim(p_city_code)),trim(p_city_label),nullif(trim(coalesce(p_area_label,'')),''),p_venue_type,
    p_starts_at,p_timezone,p_duration_minutes,p_capacity,p_visibility,
    coalesce(p_professional_fee_paise,0),coalesce(p_transport_paise,0),coalesce(p_accommodation_paise,0),coalesce(p_venue_paise,0),coalesce(p_equipment_rental_paise,0),
    coalesce(p_consumables_paise,0),coalesce(p_maintenance_paise,0),coalesce(p_contingency_paise,0),nullif(trim(coalesce(p_cost_responsibility_note,'')),''),nullif(trim(coalesce(p_logistics_note,'')),''),now()
  ) returning id into v_id;

  insert into public.offline_consulting_attendees(request_id,user_id,attendee_role,status,invited_by,responded_at)
  values(v_id,v_uid,'requester','accepted',v_uid,now());
  if p_preferred_partner_id is not null then
    insert into public.offline_consulting_attendees(request_id,user_id,attendee_role,status,invited_by)
    values(v_id,p_preferred_partner_id,'partner','invited',v_uid)
    on conflict do nothing;
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','offline_consulting.created','offline_consulting_request',v_id,
    jsonb_build_object('city_code',lower(trim(p_city_code)),'starts_at',p_starts_at,'visibility',p_visibility));
  return v_id;
end;
$$;

create or replace function public.accept_offline_consulting_request(p_request_id uuid)
returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_row public.offline_consulting_requests%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.offline_feature_enabled('enableOfflineConsulting','mentor') then raise exception 'FEATURE_DISABLED'; end if;
  if not public.is_verified_mentor(v_uid) then raise exception 'MENTOR_NOT_VERIFIED'; end if;
  select * into v_row from public.offline_consulting_requests where id=p_request_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_row.status<>'open' then raise exception 'CONFLICT'; end if;
  if v_row.requester_id=v_uid then raise exception 'CONFLICT'; end if;
  if public.is_blocked_between(v_uid,v_row.requester_id) then raise exception 'BLOCKED'; end if;
  if v_row.visibility='selected_partner' and v_row.preferred_partner_id<>v_uid then raise exception 'FORBIDDEN'; end if;
  update public.offline_consulting_requests set status='accepted',accepted_by=v_uid,accepted_at=now() where id=p_request_id;
  insert into public.offline_consulting_attendees(request_id,user_id,attendee_role,status,invited_by,responded_at)
  values(p_request_id,v_uid,'partner','accepted',v_row.requester_id,now())
  on conflict(request_id,user_id) do update set attendee_role='partner',status='accepted',responded_at=now();
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'mentor','offline_consulting.accepted','offline_consulting_request',p_request_id,
    jsonb_build_object('quote_total_paise',v_row.quote_total_paise,'city_code',v_row.city_code));
  return json_build_object('id',p_request_id,'status','accepted','quote_total_paise',v_row.quote_total_paise);
end;
$$;

create or replace function public.decline_offline_consulting_request(p_request_id uuid,p_reason text default null)
returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_row public.offline_consulting_requests%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_row from public.offline_consulting_requests where id=p_request_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_row.status<>'open' then raise exception 'CONFLICT'; end if;
  if v_row.visibility='selected_partner' then
    if v_row.preferred_partner_id<>v_uid then raise exception 'FORBIDDEN'; end if;
    update public.offline_consulting_requests set status='declined' where id=p_request_id;
  elsif not public.is_verified_mentor(v_uid) then raise exception 'MENTOR_NOT_VERIFIED'; end if;
  update public.offline_consulting_attendees set status='declined',responded_at=now()
    where request_id=p_request_id and user_id=v_uid;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason)
  values(v_uid,'mentor','offline_consulting.declined','offline_consulting_request',p_request_id,nullif(trim(coalesce(p_reason,'')),''));
end;
$$;

create or replace function public.cancel_offline_consulting_request(p_request_id uuid,p_reason text)
returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise exception 'VALIDATION_FAILED'; end if;
  update public.offline_consulting_requests set status='cancelled',cancelled_at=now()
   where id=p_request_id and requester_id=v_uid and status in ('open','accepted','declined');
  if not found then raise exception 'FORBIDDEN'; end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason)
  values(v_uid,'learner','offline_consulting.cancelled','offline_consulting_request',p_request_id,trim(p_reason));
end;
$$;

create or replace function public.invite_offline_consulting_learner(p_request_id uuid,p_username text)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_target uuid; v_row public.offline_consulting_requests%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_row from public.offline_consulting_requests where id=p_request_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_row.status not in ('open','accepted') or v_uid not in (v_row.requester_id,v_row.accepted_by) then raise exception 'FORBIDDEN'; end if;
  select id into v_target from public.profiles where lower(username)=lower(trim(p_username));
  if v_target is null then raise exception 'NOT_FOUND'; end if;
  if v_target in (v_row.requester_id,coalesce(v_row.accepted_by,'00000000-0000-0000-0000-000000000000'::uuid)) then raise exception 'CONFLICT'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_target and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if public.is_blocked_between(v_uid,v_target) then raise exception 'BLOCKED'; end if;
  if (select count(*) from public.offline_consulting_attendees where request_id=p_request_id and status in ('invited','accepted')) >= v_row.capacity+1 then raise exception 'CAPACITY_REACHED'; end if;
  insert into public.offline_consulting_attendees(request_id,user_id,attendee_role,status,invited_by)
  values(p_request_id,v_target,'learner','invited',v_uid)
  on conflict(request_id,user_id) do update set status='invited',invited_by=v_uid,invited_at=now(),responded_at=null;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,null,'offline_consulting.learner_invited','offline_consulting_request',p_request_id,jsonb_build_object('user_id',v_target));
  return v_target;
end;
$$;

create or replace function public.respond_offline_consulting_invite(p_request_id uuid,p_accept boolean)
returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  update public.offline_consulting_attendees
     set status=case when p_accept then 'accepted' else 'declined' end,responded_at=now()
   where request_id=p_request_id and user_id=v_uid and attendee_role='learner' and status='invited';
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner','offline_consulting.invite_responded','offline_consulting_request',p_request_id,jsonb_build_object('accepted',p_accept));
end;
$$;

revoke all on function public.create_offline_consulting_request(uuid,text,text,text,text,text,text,timestamptz,text,integer,integer,text,integer,integer,integer,integer,integer,integer,integer,integer,text,text,boolean) from public;
revoke all on function public.accept_offline_consulting_request(uuid) from public;
revoke all on function public.decline_offline_consulting_request(uuid,text) from public;
revoke all on function public.cancel_offline_consulting_request(uuid,text) from public;
revoke all on function public.invite_offline_consulting_learner(uuid,text) from public;
revoke all on function public.respond_offline_consulting_invite(uuid,boolean) from public;
grant execute on function public.create_offline_consulting_request(uuid,text,text,text,text,text,text,timestamptz,text,integer,integer,text,integer,integer,integer,integer,integer,integer,integer,integer,text,text,boolean) to authenticated;
grant execute on function public.accept_offline_consulting_request(uuid) to authenticated;
grant execute on function public.decline_offline_consulting_request(uuid,text) to authenticated;
grant execute on function public.cancel_offline_consulting_request(uuid,text) to authenticated;
grant execute on function public.invite_offline_consulting_learner(uuid,text) to authenticated;
grant execute on function public.respond_offline_consulting_invite(uuid,boolean) to authenticated;

insert into public.feature_flags(
  key,enabled,label,description,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableOfflineConsulting',false,'Offline consulting invitations',
   'Allow adult learners to invite a verified Learning Partner to a public-venue or institution-based in-person engagement with a dated, itemised quote.',
   'learning','high','beta',null,null,false,true,true),
  ('enableOfflineCostPlanner',false,'Offline consulting cost planner',
   'Show professional fee, transport, accommodation, venue, equipment, consumables, maintenance and contingency separately before an in-person engagement is accepted.',
   'money','high','beta',null,null,false,true,true),
  ('enableOfflineConsultingPayments',false,'Offline consulting payment collection',
   'Collect an accepted offline engagement through the licensed payment provider. Keep OFF until cancellation, expense evidence and payout treatment are approved.',
   'money','high','planned',null,null,false,true,false)
on conflict(key) do update set
  label=excluded.label,description=excluded.description,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,
  is_connected=excluded.is_connected;
