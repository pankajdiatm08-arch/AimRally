-- ═══════════════════════════════════════════════════════════════════════
--  168. A campaign's status could move anywhere, including backwards.
--
--  `campaigns.status` had a CHECK on the SET of legal values and no guard on
--  the TRANSITIONS between them. The repository's writer is:
--
--      update campaigns set status = $2 where id = $1
--
--  Unconditional. The only guard was in TypeScript — `openToMentorsIfViable`
--  checks `summary.status !== 'gathering_learners'` — and `summary` is a
--  snapshot read BEFORE the write. Two concurrent requests both pass it.
--
--  ⚠️  THE FAILURE IS NOT A DUPLICATE NOTIFICATION. Those are deduped by the
--      unique constraint on `notification_log`. It is a lost state:
--
--        sweep:         expires the campaign            status = 'expired'
--        invite accept: snapshot said 'gathering_learners'
--                       → writes 'open_to_mentors' over it
--
--      An expired campaign is now open to mentors, and
--      `mentor_accept_campaign` will let somebody claim it, because that
--      function correctly checks `status = 'open_to_mentors'` and has no
--      reason to suspect the status is a lie.
--
--      In reverse it is worse: a late invite acceptance can overwrite
--      `mentor_accepted`, reopening a campaign a mentor already claimed so a
--      SECOND mentor can claim it and overwrite `mentor_id`. The existing
--      price-lock trigger guards `per_learner_paise` and nothing else.
--
--  ⚠️  A TRIGGER ON THE TABLE, NOT A CHECK INSIDE ONE FUNCTION.
--
--      This is the lesson migration 155 already paid for. `set_status` is the
--      ordinary path but it is not the only one: a repair script, an admin
--      tool or the next repository method can update the column directly. A
--      rule enforced in one caller is a rule with a side door, and the side
--      door is exactly where a concurrent write arrives.
--
--      `mentor_accept_campaign` is NOT the problem and is untouched — it
--      already takes a row lock (`select ... for update`) and refuses
--      anything that is not `open_to_mentors`. It is the model the rest
--      should have followed.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.enforce_campaign_status_transition()
returns trigger
language plpgsql
as $$
declare
  v_legal boolean;
begin
  if new.status = old.status then
    return new;
  end if;

  v_legal := case old.status
    -- Gathering learners: can open, or end.
    when 'gathering_learners' then
      new.status in ('open_to_mentors', 'expired', 'cancelled')

    /**
     * Open to mentors: a mentor claims it, or it ends — and it may fall BACK
     * to gathering if a member leaves and the pot drops below its floor.
     * That reversal is legitimate and the only backwards move allowed
     * anywhere in this machine.
     */
    when 'open_to_mentors' then
      new.status in ('mentor_accepted', 'gathering_learners', 'expired', 'cancelled')

    /**
     * ⚠️  ACCEPTED IS NEARLY TERMINAL. Only a cancellation follows, and it
     *     does NOT expire: a campaign somebody committed to teach must not
     *     lapse quietly on a timer while learners believe it is running. If
     *     it has to end after acceptance, that is a cancellation, which is
     *     visible and refundable.
     */
    when 'mentor_accepted' then
      new.status = 'cancelled'

    -- Terminal. Reviving either one would resurrect a campaign learners have
    -- already been told is over.
    when 'expired' then false
    when 'cancelled' then false
    else false
  end;

  if not v_legal then
    raise exception
      'CONFLICT: a campaign cannot move from % to %', old.status, new.status
      using hint = 'Re-read the campaign and decide again; another request changed it first.';
  end if;

  return new;
end;
$$;

comment on function public.enforce_campaign_status_transition() is
  'Refuses an illegal campaign status transition. Exists because the only guard was in application code, reading a snapshot taken before the write - so a concurrent sweep and invite acceptance could reopen an expired or already-claimed campaign (168).';

drop trigger if exists trg_campaign_status_transition on public.campaigns;
create trigger trg_campaign_status_transition
  before update of status on public.campaigns
  for each row execute function public.enforce_campaign_status_transition();

/**
 * The compare-and-set writer the repository should have been using.
 *
 * ⚠️  `for update` FIRST, THEN THE CHECK. Reading without the lock is the
 *     original bug in a different costume: two callers would both read
 *     'gathering_learners' and both proceed. The lock is what makes the
 *     decision and the write one indivisible step.
 *
 * ⚠️  RETURNS THE STATUS THAT IS NOW IN FORCE RATHER THAN RAISING WHEN THE
 *     EXPECTED VALUE HAS MOVED ON. A learner accepting an invitation, whose
 *     request happens to lose a race with the expiry sweep, should not see an
 *     error about a state machine — their acceptance itself succeeded. The
 *     caller compares what came back and only announces if it changed.
 *
 *     An ILLEGAL transition still raises, via the trigger above. "Somebody
 *     got there first" and "that move is not allowed" are different answers
 *     and are reported differently.
 */
create or replace function public.set_campaign_status_if(
  p_campaign_id uuid,
  p_expected_from text,
  p_to text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_current text;
begin
  select status into v_current
    from public.campaigns
   where id = p_campaign_id
     for update;

  if not found then raise exception 'NOT_FOUND: no such campaign'; end if;
  if v_current <> p_expected_from then return v_current; end if;

  update public.campaigns set status = p_to where id = p_campaign_id;
  return p_to;
end;
$$;

comment on function public.set_campaign_status_if(uuid, text, text) is
  'Compare-and-set on campaign status, under a row lock. Returns the status now in force: equal to p_to when the move was made, or the value another request set first. Raises only when the transition itself is illegal (168).';

revoke all on function public.set_campaign_status_if(uuid, text, text) from public, anon;
grant execute on function public.set_campaign_status_if(uuid, text, text) to authenticated, service_role;
