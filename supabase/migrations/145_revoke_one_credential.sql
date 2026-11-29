-- ═══════════════════════════════════════════════════════════════════════
--  145 — WITHDRAWING ONE CREDENTIAL WITHOUT ENDING A CAREER
-- ═══════════════════════════════════════════════════════════════════════
--  Found while testing 144: `is_verified_in_domain` checks that a
--  credential row exists AND that the mentor membership is `active`, and
--  nothing else. There is no per-credential revocation at all.
--
--  ⚠️  SO THE ONLY LEVER WAS ALL-OR-NOTHING, AND IT WAS THE WRONG SHAPE.
--
--      A partner verified in both BPSC and SDET whose SDET evidence turns
--      out to be bad could only be dealt with by suspending the whole
--      mentor role — which also stops the BPSC teaching they legitimately
--      proved, cancels those classes, and refunds learners who had no part
--      in the problem. Faced with that, the honest reviewer hesitates, and
--      a bad credential stays live because the remedy is disproportionate.
--
--      Migration 026 already made credentials per-domain precisely so one
--      track's decision could not overwrite another's. Revocation was the
--      half that never followed.
--
--  ⚠️  REVOKED, NOT DELETED. `revoked_at` rather than `delete from`,
--      because the credential WAS relied upon: classes were published and
--      sold against it, and a learner asking "was this person verified when
--      I booked?" is entitled to an answer. Deleting the row makes that
--      question unanswerable and quietly rewrites history.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.mentor_credentials
  add column if not exists revoked_at     timestamptz,
  add column if not exists revoked_by     uuid references public.profiles(id),
  add column if not exists revoked_reason text;

-- Partial index: the hot query is "is this live?", and live rows are the
-- overwhelming majority.
create index if not exists idx_mentor_credentials_live
  on public.mentor_credentials (user_id, domain)
  where revoked_at is null;

/**
 * ⚠️  RE-DECLARED, NOT PATCHED AROUND. Every publish gate reads this
 *     function; adding the revocation check anywhere else would leave the
 *     authority in two places that could disagree.
 */
create or replace function public.is_verified_in_domain(p_user_id uuid, p_domain text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.mentor_credentials c
    join public.role_memberships r
      on r.user_id = c.user_id and r.role = 'mentor' and r.status = 'active'
    where c.user_id = p_user_id
      and c.domain = p_domain
      and c.revoked_at is null
  );
$$;

comment on function public.is_verified_in_domain is
  'True when this partner holds a LIVE credential in this domain and their mentor role is active. Revoked credentials do not count (145).';

-- ── The reviewer's action ─────────────────────────────────────────────
create or replace function public.admin_revoke_credential(
  p_user_id uuid,
  p_domain  text,
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_credential public.mentor_credentials%rowtype;
  v_upcoming   integer;
  v_paid       integer;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  -- Verification staff own credential decisions; this is the same scope
  -- that approved it in the first place.
  if not public.has_scope('verification') then
    raise exception 'SCOPE_REQUIRED: verification';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED: say what was wrong with the evidence';
  end if;

  select * into v_credential
    from public.mentor_credentials
   where user_id = p_user_id and domain = p_domain
   for update;
  if not found then
    raise exception 'NOT_FOUND: no credential in that track';
  end if;
  if v_credential.revoked_at is not null then
    raise exception 'CONFLICT: that credential is already revoked';
  end if;

  update public.mentor_credentials
     set revoked_at = now(), revoked_by = v_uid, revoked_reason = trim(p_reason)
   where user_id = p_user_id and domain = p_domain;

  /**
   * ⚠️  THE CLASSES ALREADY SOLD IN THIS TRACK ARE NOT TOUCHED HERE, AND
   *     THAT IS DELIBERATE.
   *
   *     Revoking stops NEW publishing — `assert_can_publish_in` consults
   *     `is_verified_in_domain`, which now excludes revoked rows. It does
   *     not cancel scheduled classes, because cancelling is a money event:
   *     it triggers refunds, it strands learners, and whether it is right
   *     depends on facts this function does not have. A forged certificate
   *     and an expired one deserve different answers.
   *
   *     So the count is REPORTED instead — the reviewer sees exactly what
   *     is still standing and decides. Silently cancelling paid classes as
   *     a side effect of a credential decision is the kind of thing nobody
   *     discovers until a learner complains.
   */
  select count(*), coalesce(sum(case when o.paid > 0 then 1 else 0 end), 0)
    into v_upcoming, v_paid
    from (
      select s.id,
             (select count(*) from public.payment_orders po
               where po.session_id = s.id
                 and po.status in ('paid_held','released','partially_refunded')) as paid
        from public.sessions s
       where s.mentor_id = p_user_id
         and s.vertical_key = p_domain
         and s.status in ('scheduled','confirmed')
         and s.scheduled_at > now()
    ) o;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'credential.revoked', 'mentor_credential',
     p_user_id::text || ':' || p_domain, trim(p_reason),
     jsonb_build_object('domain', p_domain,
                        'verified_title', v_credential.verified_title,
                        'upcoming_sessions_in_track', v_upcoming,
                        'of_which_have_paid_seats', v_paid));

  return json_build_object(
    'user_id', p_user_id,
    'domain', p_domain,
    'upcoming_sessions_in_track', v_upcoming,
    'of_which_have_paid_seats', v_paid);
end;
$$;

comment on function public.admin_revoke_credential is
  'Withdraw ONE track''s verification, leaving other tracks standing. Blocks new publishing in that track; reports — never silently cancels — classes already scheduled.';

revoke all on function public.admin_revoke_credential(uuid,text,text) from public, anon;
grant execute on function public.admin_revoke_credential(uuid,text,text) to authenticated;
