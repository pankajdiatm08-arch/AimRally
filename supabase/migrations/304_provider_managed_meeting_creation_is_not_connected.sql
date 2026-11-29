-- 304 - PROVIDER-MANAGED MEETING CREATION IS NOT A RELEASED WORKFLOW
--
-- No provider OAuth account connection or provider meeting-creation endpoint
-- exists. Leaving this switch connected would let an administrator believe a
-- rollout is possible when the only supported path is still a mentor-pasted
-- provider link. Keep the row for the future integration, but lock it until
-- that complete workflow exists.

update public.feature_flags
   set enabled = false,
       rollout = 'none',
       description = 'Provider-managed meeting creation is not configured. Mentors can continue to attach their own Zoom or Google Meet link.',
       lifecycle = 'planned',
       is_connected = false
 where key = 'enableProviderManagedMeetingCreation';

do $$
declare f public.feature_flags%rowtype;
begin
  select * into f
    from public.feature_flags
   where key = 'enableProviderManagedMeetingCreation';

  if not found then
    raise exception '304: enableProviderManagedMeetingCreation is missing';
  end if;

  if f.enabled is not false
     or f.rollout <> 'none'
     or f.lifecycle <> 'planned'
     or f.is_connected is not false
     or f.parent_key <> 'enableExternalMeetingHandoff' then
    raise exception '304: provider-managed meeting creation must remain an off, disconnected child';
  end if;
end $$;
