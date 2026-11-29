-- The standby storage/repository layer exists, but there is no production
-- write surface for a mentor to opt into standby yet. Do not expose a switch
-- that operators can enable without a connected workflow.
update public.feature_flags
set is_connected = false,
    updated_at = now()
where key = 'enableMentorStandby';
