-- ═══════════════════════════════════════════════════════════════════════
-- 060 — INSTITUTION CONNECTOR ENDPOINT SECURITY
--
-- Webhooks are server-side HTTP requests configured by institution admins,
-- so they are an SSRF boundary. PostgreSQL rejects obvious local/private
-- destinations; the dispatch worker performs DNS/IP checks immediately
-- before sending and disables redirects. Test events are dispatchable while
-- a connector is still disabled, which lets an admin verify it safely
-- before production events are released.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.institution_integrations
  add constraint institution_integrations_known_events
  check (event_types <@ array[
    'cohort.member_activated','cohort.session_attached','attendance.recorded',
    'certificate.issued','recording.published'
  ]::text[]);

create or replace function public.validate_institution_integration_endpoint()
returns trigger
language plpgsql set search_path = public as $$
declare
  v_host text;
begin
  if new.kind = 'csv_export' then
    new.endpoint_url := null;
    new.secret_key_ref := null;
    return new;
  end if;

  if coalesce(new.endpoint_url, '') !~ '^https://[^[:space:]]+$'
     or new.endpoint_url ~ '^https://[^/]*@'
     or coalesce(new.secret_key_ref, '') !~ '^[A-Z][A-Z0-9_]{2,39}$' then
    raise exception 'VALIDATION_FAILED';
  end if;

  v_host := lower(split_part(split_part(new.endpoint_url, '://', 2), '/', 1));
  -- Strip a port from ordinary hostnames. Bracketed IPv6 remains bracketed
  -- and is checked by the expressions below.
  if v_host !~ '^\[' then v_host := split_part(v_host, ':', 1); end if;

  if v_host in ('localhost','localhost.localdomain','metadata.google.internal')
     or v_host like '%.localhost'
     or v_host like '%.local'
     or v_host like '%.internal'
     or v_host like '%.home.arpa'
     or v_host ~ '^(0|10|127|169\.254|192\.168)\.'
     or v_host ~ '^172\.(1[6-9]|2[0-9]|3[01])\.'
     or v_host ~ '^\[(::1|::|fc[0-9a-f:]*|fd[0-9a-f:]*|fe8[0-9a-f:]*)\]$'
     or position('.' in v_host) = 0 then
    raise exception 'UNSAFE_INTEGRATION_ENDPOINT';
  end if;

  return new;
end;
$$;

create trigger trg_validate_institution_integration_endpoint
  before insert or update of kind, endpoint_url, secret_key_ref
  on public.institution_integrations
  for each row execute function public.validate_institution_integration_endpoint();

-- The connector can be tested before it is enabled. Non-test events still
-- require enabled=true, so staged configuration cannot leak live data.
create or replace function public.claim_integration_events(p_limit int default 25)
returns table (
  event_id uuid, lock_token uuid, integration_id uuid, event_type text,
  entity_type text, entity_id text, payload jsonb, attempts int,
  endpoint_url text, secret_key_ref text
)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with candidates as (
    select o.id
      from public.integration_outbox o
      join public.institution_integrations ii on ii.id = o.integration_id
     where ii.kind = 'signed_webhook'
       and (ii.enabled = true or o.event_type = 'integration.test')
       and (
         (o.status in ('pending','failed') and o.available_at <= now())
         or (o.status = 'processing' and o.locked_at < now() - interval '10 minutes')
       )
     order by o.available_at, o.created_at
     for update skip locked
     limit greatest(1, least(coalesce(p_limit,25),100))
  ), claimed as (
    update public.integration_outbox o
       set status = 'processing', attempts = attempts + 1,
           locked_at = now(), lock_token = gen_random_uuid(), updated_at = now()
      from candidates c
     where o.id = c.id
     returning o.*
  )
  select c.id, c.lock_token, c.integration_id, c.event_type,
         c.entity_type, c.entity_id, c.payload, c.attempts,
         ii.endpoint_url, ii.secret_key_ref
    from claimed c
    join public.institution_integrations ii on ii.id = c.integration_id;
end;
$$;

create or replace function public.audit_institution_integration_change()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_action text;
begin
  if tg_op = 'INSERT' then
    v_action := 'institution.integration_created';
  elsif old.enabled is distinct from new.enabled then
    v_action := case when new.enabled then 'institution.integration_enabled'
                     else 'institution.integration_disabled' end;
  else
    v_action := 'institution.integration_updated';
  end if;

  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, metadata
  ) values (
    auth.uid(), 'institution_admin', v_action, 'institution_integration', new.id::text,
    jsonb_build_object(
      'institution_id', new.institution_id,
      'kind', new.kind,
      'display_name', new.display_name,
      'enabled', new.enabled,
      'event_types', new.event_types
    )
  );
  return new;
end;
$$;

create trigger trg_audit_institution_integration
  after insert or update on public.institution_integrations
  for each row execute function public.audit_institution_integration_change();

revoke all on function public.claim_integration_events(int) from public;
grant execute on function public.claim_integration_events(int) to service_role;
