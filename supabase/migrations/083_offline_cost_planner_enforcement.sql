-- 083 — Enforce the offline cost-planner feature at the database boundary.
-- The invitation workflow may remain enabled while money/logistics quoting is
-- staged separately. A direct RPC call cannot attach costs while the cost
-- planner is disabled for the learner.

create or replace function public.enforce_offline_cost_planner()
returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if not public.offline_feature_enabled('enableOfflineCostPlanner','learner')
     and (
       new.professional_fee_paise <> 0
       or new.transport_paise <> 0
       or new.accommodation_paise <> 0
       or new.venue_paise <> 0
       or new.equipment_rental_paise <> 0
       or new.consumables_paise <> 0
       or new.maintenance_paise <> 0
       or new.contingency_paise <> 0
       or nullif(trim(coalesce(new.cost_responsibility_note,'')),'') is not null
     ) then
    raise exception 'FEATURE_DISABLED';
  end if;
  return new;
end;
$$;

create trigger trg_enforce_offline_cost_planner
before insert on public.offline_consulting_requests
for each row execute function public.enforce_offline_cost_planner();

revoke all on function public.enforce_offline_cost_planner() from public;
