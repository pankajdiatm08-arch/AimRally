-- ═══════════════════════════════════════════════════════════════════════
-- 138 — DURABLE REFUND SUBMISSION RECOVERY
--
-- A process can die after request_refund() has reserved money locally but
-- before the Razorpay response is attached. Keep that refund reserved and
-- let a trusted sweep retry the SAME immutable refund intent using its id as
-- the provider idempotency key. A crash therefore becomes delayed work, not
-- a stranded reservation or a second refund.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.refunds
  add column if not exists gateway_submit_state text not null default 'queued'
    check (gateway_submit_state in ('queued','retry_due','submitted','completed','exhausted')),
  add column if not exists gateway_submit_attempts integer not null default 0
    check (gateway_submit_attempts >= 0),
  add column if not exists gateway_submit_max_attempts integer not null default 5
    check (gateway_submit_max_attempts between 1 and 10),
  add column if not exists last_gateway_submit_at timestamptz,
  add column if not exists next_gateway_submit_at timestamptz default (now() + interval '2 minutes'),
  add column if not exists gateway_submit_error text;

-- Backfill old rows deterministically. Existing pending rows without a
-- provider id are recoverable work; already-submitted/processed rows are not.
update public.refunds
   set gateway_submit_state = case
         when status='processed' then 'completed'
         when status='failed' then 'exhausted'
         when gateway_refund_id is not null then 'submitted'
         else 'queued'
       end,
       next_gateway_submit_at = case
         when status='pending' and gateway_refund_id is null
           then coalesce(next_gateway_submit_at, now() + interval '2 minutes')
         else null
       end;

create index if not exists idx_refunds_gateway_submission_due
  on public.refunds (next_gateway_submit_at, created_at)
  where status='pending'
    and gateway_refund_id is null
    and gateway_submit_state in ('queued','retry_due');

comment on column public.refunds.gateway_submit_state is
  'Durable outbound-provider state. queued/retry_due remain reserved money; submitted waits for the signed gateway webhook; completed/exhausted are terminal.';
comment on column public.refunds.gateway_submit_attempts is
  'Number of provider submission responses/timeouts recorded. The immutable refund id is reused as the provider idempotency key on every attempt.';

-- Keep transport state aligned when a signed provider webhook reaches a
-- terminal refund state. This is deliberately a trigger so every writer,
-- including future webhook implementations, gets the same invariant.
create or replace function public.sync_refund_submission_terminal_state()
returns trigger language plpgsql as $$
begin
  if new.status='processed' then
    new.gateway_submit_state := 'completed';
    new.next_gateway_submit_at := null;
    new.gateway_submit_error := null;
  elsif new.status='failed' then
    new.gateway_submit_state := 'exhausted';
    new.next_gateway_submit_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_refund_submission_terminal_state on public.refunds;
create trigger trg_refund_submission_terminal_state
  before insert or update of status on public.refunds
  for each row execute function public.sync_refund_submission_terminal_state();

-- Trusted server records the outbound provider result. Temporary failures
-- stay PENDING (and therefore reserve balance) until the bounded retry budget
-- is exhausted. This prevents a second local intent from spending money that
-- the retry worker may still successfully return.
create or replace function public.record_refund_gateway_result(
  p_refund_id uuid,
  p_gateway_refund_id text,
  p_success boolean,
  p_error text default null
)
returns void language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid := auth.uid();
  v_refund public.refunds%rowtype;
  v_attempt integer;
  v_final boolean;
  v_next timestamptz;
begin
  select * into v_refund from public.refunds where id=p_refund_id for update;
  if not found then raise exception 'NOT_FOUND: refund not found'; end if;

  -- Migration 075 grants this function to service_role only. Keep the
  -- identity check as defence in depth if grants are ever widened later.
  if v_uid is not null and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if v_refund.status='processed' then
    -- A late synchronous provider response after the signed processed
    -- webhook is harmless. Do not move a terminal row backwards.
    return;
  end if;

  v_attempt := coalesce(v_refund.gateway_submit_attempts,0) + 1;

  if p_success then
    if p_gateway_refund_id is null or p_gateway_refund_id !~ '^rfnd_[A-Za-z0-9]+$' then
      raise exception 'VALIDATION_FAILED: invalid gateway refund id';
    end if;
    update public.refunds
       set gateway_refund_id=p_gateway_refund_id,
           status='pending',
           gateway_submit_state='submitted',
           gateway_submit_attempts=v_attempt,
           last_gateway_submit_at=now(),
           next_gateway_submit_at=null,
           gateway_submit_error=null
     where id=p_refund_id;
    v_final := false;
    v_next := null;
  else
    v_final := v_attempt >= coalesce(v_refund.gateway_submit_max_attempts,5);
    v_next := case
      when v_final then null
      when v_attempt=1 then now() + interval '1 minute'
      when v_attempt=2 then now() + interval '5 minutes'
      when v_attempt=3 then now() + interval '15 minutes'
      when v_attempt=4 then now() + interval '1 hour'
      else now() + interval '6 hours'
    end;

    update public.refunds
       set status=case when v_final then 'failed' else 'pending' end,
           gateway_submit_state=case when v_final then 'exhausted' else 'retry_due' end,
           gateway_submit_attempts=v_attempt,
           last_gateway_submit_at=now(),
           next_gateway_submit_at=v_next,
           gateway_submit_error=left(coalesce(p_error,'provider submission failed'),1000)
     where id=p_refund_id;
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,case when public.is_admin() then 'admin' else 'system' end,
    case when p_success then 'refund.gateway_submitted'
         when v_final then 'refund.gateway_exhausted'
         else 'refund.gateway_retry_scheduled' end,
    'refund',p_refund_id::text,left(p_error,1000),
    jsonb_build_object('gateway_refund_id',p_gateway_refund_id,
                       'attempt',v_attempt,'final',coalesce(v_final,false),
                       'next_retry_at',v_next));
end;
$$;

revoke all on function public.record_refund_gateway_result(uuid,text,boolean,text) from public;
revoke execute on function public.record_refund_gateway_result(uuid,text,boolean,text) from authenticated;
grant execute on function public.record_refund_gateway_result(uuid,text,boolean,text) to service_role;

-- Atomically claim a bounded batch. SKIP LOCKED lets several trusted workers
-- coexist; moving next_gateway_submit_at forward is a lease so a worker crash
-- does not strand the refund forever. The provider call itself remains safe
-- under duplicate workers because every attempt reuses refund.id as the
-- gateway idempotency key.
create or replace function public.claim_refunds_due_for_submission(
  p_limit integer default 100
)
returns table(
  refund_id uuid,
  order_id uuid,
  amount_paise integer,
  reason text,
  gateway_payment_id text,
  gateway_order_id text,
  attempts integer,
  max_attempts integer
)
language plpgsql security definer set search_path=public as $$
begin
  return query
  with due as (
    select r.id
      from public.refunds r
     where r.status='pending'
       and r.gateway_refund_id is null
       and r.gateway_submit_state in ('queued','retry_due')
       and coalesce(r.next_gateway_submit_at,r.created_at) <= now()
       and r.gateway_submit_attempts < r.gateway_submit_max_attempts
     order by coalesce(r.next_gateway_submit_at,r.created_at), r.created_at
     for update skip locked
     limit greatest(1,least(coalesce(p_limit,100),500))
  ), claimed as (
    update public.refunds r
       set next_gateway_submit_at = now() + interval '5 minutes'
      from due
     where r.id=due.id
     returning r.*
  )
  select c.id,c.order_id,c.amount_paise,c.reason,
         o.gateway_payment_id,o.gateway_order_id,
         c.gateway_submit_attempts,c.gateway_submit_max_attempts
    from claimed c
    join public.payment_orders o on o.id=c.order_id;
end;
$$;

revoke all on function public.claim_refunds_due_for_submission(integer) from public;
revoke execute on function public.claim_refunds_due_for_submission(integer) from anon, authenticated;
grant execute on function public.claim_refunds_due_for_submission(integer) to service_role;
