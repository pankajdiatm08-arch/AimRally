-- 079 — privacy-bounded projections for offline consulting UI.

create or replace function public.offline_consulting_for_current_user()
returns table(
  id uuid,requester_id uuid,requester_name text,preferred_partner_id uuid,preferred_partner_name text,
  accepted_by uuid,accepted_partner_name text,title text,outcome text,city_code text,city_label text,area_label text,
  venue_type text,starts_at timestamptz,timezone text,duration_minutes integer,capacity integer,visibility text,status text,
  professional_fee_paise integer,transport_paise integer,accommodation_paise integer,venue_paise integer,
  equipment_rental_paise integer,consumables_paise integer,maintenance_paise integer,contingency_paise integer,
  quote_total_paise integer,cost_responsibility_note text,logistics_note text,safety_acknowledged_at timestamptz,
  accepted_at timestamptz,created_at timestamptz,updated_at timestamptz
)
language sql stable security definer set search_path=public as $$
  select r.id,r.requester_id,requester.full_name,r.preferred_partner_id,preferred.full_name,
    r.accepted_by,accepted.full_name,r.title,r.outcome,r.city_code,r.city_label,r.area_label,r.venue_type,
    r.starts_at,r.timezone,r.duration_minutes,r.capacity,r.visibility,r.status,
    r.professional_fee_paise,r.transport_paise,r.accommodation_paise,r.venue_paise,r.equipment_rental_paise,
    r.consumables_paise,r.maintenance_paise,r.contingency_paise,r.quote_total_paise,
    r.cost_responsibility_note,r.logistics_note,r.safety_acknowledged_at,r.accepted_at,r.created_at,r.updated_at
  from public.offline_consulting_requests r
  join public.profiles requester on requester.id=r.requester_id
  left join public.profiles preferred on preferred.id=r.preferred_partner_id
  left join public.profiles accepted on accepted.id=r.accepted_by
  where auth.uid() in (r.requester_id,r.preferred_partner_id,r.accepted_by)
     or exists(select 1 from public.offline_consulting_attendees a where a.request_id=r.id and a.user_id=auth.uid() and a.status<>'removed')
     or (r.status='open' and r.visibility='verified_partners' and public.is_verified_mentor(auth.uid()))
  order by r.starts_at desc,r.created_at desc;
$$;

create or replace function public.offline_consulting_attendees_for_request(p_request_id uuid)
returns table(
  request_id uuid,user_id uuid,display_name text,attendee_role text,status text,invited_at timestamptz,responded_at timestamptz
)
language plpgsql stable security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists(
    select 1 from public.offline_consulting_requests r where r.id=p_request_id and (
      auth.uid() in (r.requester_id,r.preferred_partner_id,r.accepted_by)
      or exists(select 1 from public.offline_consulting_attendees a where a.request_id=r.id and a.user_id=auth.uid() and a.status<>'removed')
    )
  ) then raise exception 'FORBIDDEN'; end if;
  return query
  select a.request_id,a.user_id,p.full_name,a.attendee_role,a.status,a.invited_at,a.responded_at
  from public.offline_consulting_attendees a join public.profiles p on p.id=a.user_id
  where a.request_id=p_request_id order by case a.attendee_role when 'requester' then 1 when 'partner' then 2 else 3 end,a.invited_at;
end;
$$;

revoke all on function public.offline_consulting_for_current_user() from public;
revoke all on function public.offline_consulting_attendees_for_request(uuid) from public;
grant execute on function public.offline_consulting_for_current_user() to authenticated;
grant execute on function public.offline_consulting_attendees_for_request(uuid) to authenticated;
