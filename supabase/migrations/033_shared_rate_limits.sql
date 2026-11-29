-- ═══════════════════════════════════════════════════════════════════════
--  033 — J1: RATE LIMITING THAT SPANS INSTANCES
--
--  ⚠️  IN-PROCESS RATE LIMITING BEHIND MULTIPLE INSTANCES IS CLOSE TO NO
--      RATE LIMITING.
--
--      `src/lib/api/rateLimit.ts` holds counters in a module-level Map. On
--      one Render instance that works. On three it triples every limit, and
--      it resets on every deploy — so the OTP cap that exists to stop
--      somebody brute-forcing a six-digit code is three times looser than
--      it reads, and clears whenever we ship.
--
--      Postgres is already here. A table and a window query need no new
--      vendor, no Redis, and nothing else to keep running.
--
--  The in-process limiter is KEPT as a first pass: it costs nothing, it
--  absorbs an accidental double-click without a round trip, and it still
--  works when the database is unreachable. This is the authority; that is
--  a cheap filter in front of it.
-- ═══════════════════════════════════════════════════════════════════════

create table public.rate_limit_hits (
  id         bigserial primary key,

  -- The bucket, e.g. `auth` or `checkout`. Not an enum: adding a bucket
  -- must not require a migration.
  bucket     text not null,
  -- Whoever is being limited — a user id, or an IP for anonymous callers.
  -- Never anything that identifies a person to a reader of this table.
  subject    text not null,

  created_at timestamptz not null default now()
);

-- The only query this table serves: count one subject's hits in a window.
create index idx_rate_limit_window on public.rate_limit_hits(bucket, subject, created_at desc);

/**
 * Record a hit and say whether it is allowed.
 *
 * ⚠️  THE INSERT HAPPENS EITHER WAY, and that is deliberate. Counting only
 *     allowed attempts means somebody who is already over the limit stops
 *     accumulating evidence — so a sustained attack looks identical to one
 *     that stopped, and the window slides open again after it.
 *
 * ⚠️  FAILS CLOSED. If this function raises, the caller must refuse the
 *     request. A limiter that opens under its own failure is worse than
 *     none, because the failure is exactly when an attack is happening.
 */
create or replace function public.consume_rate_limit(
  p_bucket text, p_subject text, p_max int, p_window_seconds int
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_count int;
  v_oldest timestamptz;
  v_cutoff timestamptz := now() - make_interval(secs => greatest(p_window_seconds, 1));
begin
  if coalesce(trim(p_bucket), '') = '' or coalesce(trim(p_subject), '') = '' then
    raise exception 'VALIDATION_FAILED';
  end if;

  insert into public.rate_limit_hits (bucket, subject)
  values (p_bucket, p_subject);

  select count(*), min(created_at)
    into v_count, v_oldest
    from public.rate_limit_hits
   where bucket = p_bucket
     and subject = p_subject
     and created_at > v_cutoff;

  return json_build_object(
    'allowed', v_count <= p_max,
    'remaining', greatest(p_max - v_count, 0),
    -- When the oldest hit in the window ages out, freeing a slot. Reported
    -- so a client can say "try again in 4 minutes" rather than "later".
    'retry_after_seconds',
      case
        when v_count <= p_max then 0
        else greatest(
          ceil(extract(epoch from (v_oldest + make_interval(secs => p_window_seconds) - now())))::int,
          1
        )
      end
  );
end;
$$;

/**
 * Housekeeping. Called from the sweep, which already runs often.
 *
 * A day is far longer than the longest window (an hour), so this cannot
 * delete a row any live check would still count.
 */
create or replace function public.prune_rate_limits() returns int
language plpgsql security definer set search_path = public as $$
declare v_deleted int;
begin
  delete from public.rate_limit_hits where created_at < now() - interval '1 day';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

alter table public.rate_limit_hits enable row level security;

-- ⚠️  NO POLICY GRANTS SELECT, and that is the point. This table records
--     which subjects are hitting which endpoints; it is read only by the
--     security-definer function above. Even an admin has no business
--     browsing it, and there is no screen that needs to.
create policy rate_limit_no_direct_access on public.rate_limit_hits
for select using (false);
