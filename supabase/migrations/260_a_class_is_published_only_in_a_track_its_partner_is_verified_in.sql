-- ═══════════════════════════════════════════════════════════════════════
-- 260 · A CLASS IS PUBLISHED ONLY IN A TRACK ITS PARTNER IS VERIFIED IN
-- ═══════════════════════════════════════════════════════════════════════
--
-- Found by the owner's reviewer, confirmed by the lead. Publishing a single
-- class is a DIRECT INSERT — `sessionsRepo.create` (sessions.ts:474), called
-- by `createSession` (src/lib/sessions/service.ts), whose only gate is
-- `assertVerifiedMentor`: "has a verified title", in ANY track. The insert
-- policy `sessions_verified_mentor_insert` (014:291) is the same test,
-- `is_verified_mentor(auth.uid())`. So a partner verified for BPSC could
-- publish an SSC class through the product's own form, under a verified
-- badge that says nothing about SSC.
--
-- Every other way a class comes to exist already asks the right question,
-- `assert_can_publish_in` (026, re-declared 129): the publishing restriction
-- first (it covers the open track too), then `general` open to any active
-- partner, then a LIVE credential in the track (`is_verified_in_domain`,
-- 145, which ignores revoked credentials). `create_series` (032) and pool
-- acceptance (222) call it. The direct insert never did.
--
-- THE FIX asks the same function, on the same door 256 uses: a BEFORE
-- INSERT / BEFORE UPDATE OF vertical_key trigger that runs only when
-- `current_user` is `authenticated` or `anon` (`is_direct_client_write`,
-- 256). Definer paths run as their owner and have asserted already; the
-- service role and the seed loaders are the platform.
--
--   · INSERT: the class must be in the caller's own name (the insert
--     policy says so too, but it runs AFTER this trigger, and a refusal
--     should name the real reason) and the caller must be able to publish
--     in its track.
--   · UPDATE of vertical_key: only the partner who runs the class may move
--     it, and only into a track they may publish in. Nothing in the app
--     does this directly — 144's edit RPC is a definer — so this closes the
--     REST door without touching a real path.
--
-- Error codes are the ones already mapped: NOT_VERIFIED_IN_DOMAIN (403),
-- PUBLISHING_RESTRICTED (403), VERIFICATION_REQUIRED (403), FORBIDDEN.
--
-- ⚠️  THE SEED IS NOT CHANGED AND STILL LOADS. Some demo classes are in a
--     track their partner holds no credential for (Anita on SSC and SDET).
--     The loaders (`pglite/seedCsv.ts`, `load-csv-into-supabase.mjs`) run as
--     the owner with `session_replication_role = replica`, so this trigger
--     never fires on them; and existing rows are not re-checked. Those rows
--     stay a fixture the product could no longer produce.
--
-- ⚠️  THE TRIGGER FUNCTION MUST NOT BE SECURITY DEFINER, for the reason in
--     256: it reads `current_user`. Asserted below.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.refuse_class_outside_verified_track()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not public.is_direct_client_write() then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.vertical_key is not distinct from old.vertical_key then
      return new;
    end if;
    if new.mentor_id is distinct from auth.uid() then
      raise exception 'FORBIDDEN: only the partner who runs a class may move it to another track';
    end if;
  elsif new.mentor_id is distinct from auth.uid() then
    raise exception 'FORBIDDEN: a class is published in your own name';
  end if;

  -- 129: restriction, then `general`, then a live credential in the track.
  perform public.assert_can_publish_in(new.vertical_key);
  return new;
end;
$$;

comment on function public.refuse_class_outside_verified_track() is
  '260: a class written directly by a client must be the caller''s own and in a track assert_can_publish_in allows. Not SECURITY DEFINER: it reads current_user.';

-- `trg_b_…`: after 256's state guard (`trg_a_…`), before the commitment and
-- vocational triggers, so a cross-track class is refused for that reason
-- rather than for a commitment limit it would also have hit.
drop trigger if exists trg_b_class_track_is_verified on public.sessions;
create trigger trg_b_class_track_is_verified
  before insert or update of vertical_key on public.sessions
  for each row execute function public.refuse_class_outside_verified_track();

-- ── Proof ───────────────────────────────────────────────────────────────
--  The negative cases need no fixture: a caller with no credential and no
--  partner role. They run as a real `authenticated` caller inside a
--  sub-block that is ALWAYS rolled back (it ends by raising a sentinel), so
--  the temporary INSERT grant, the role switch and the claims leave no
--  trace — on the fresh chain, where `authenticated` holds no table grants,
--  and on Supabase, where it already holds INSERT and the grant is a no-op.
--  The positive cases (a verified partner, `general`, a revoked credential)
--  need real rows and are in pglite/deliveryAndSessionWrites.test.ts.
do $$
declare
  v_caller   uuid := gen_random_uuid();
  v_track    text;
  v_general  text;
  v_skip     boolean := false;
  v_proc     record;
begin
  select p.prosecdef, t.tgenabled into v_proc
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where t.tgrelid = 'public.sessions'::regclass
     and t.tgname = 'trg_b_class_track_is_verified';
  if not found then raise exception '260: the trigger is missing'; end if;
  if v_proc.tgenabled = 'D' then raise exception '260: the trigger is disabled'; end if;
  if v_proc.prosecdef then
    raise exception '260: the trigger function is SECURITY DEFINER, so it would see its owner and check nothing';
  end if;

  begin
    -- Supabase already grants this; a role that cannot re-grant it there
    -- has nothing to add, so carry on and let the inserts speak.
    begin
      grant insert on public.sessions to authenticated;
    exception when insufficient_privilege then
      null;
    end;
    perform set_config('request.jwt.claim.sub', v_caller::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_caller, 'role', 'authenticated')::text, true);

    begin
      set local role authenticated;
    exception when insufficient_privilege then
      v_skip := true;
    end;

    if not v_skip then
      -- A caller with no credential, in a credentialed track.
      begin
        insert into public.sessions (mentor_id, title, vertical_key, price_paise, scheduled_at)
        values (v_caller, 'proof 260 track', 'bpsc', 0, now() + interval '1 day');
        v_track := 'ACCEPTED';
      exception when others then
        v_track := sqlerrm;
      end;
      -- The same caller, not a partner at all, in the open track.
      begin
        insert into public.sessions (mentor_id, title, vertical_key, price_paise, scheduled_at)
        values (v_caller, 'proof 260 general', 'general', 0, now() + interval '1 day');
        v_general := 'ACCEPTED';
      exception when others then
        v_general := sqlerrm;
      end;
      reset role;
    end if;

    raise exception 'proof-260-rollback';
  exception when others then
    if sqlerrm <> 'proof-260-rollback' then
      raise;
    end if;
  end;

  if v_skip then
    raise notice '260: SKIPPED the real-role refusals — this role cannot SET ROLE authenticated; pglite/deliveryAndSessionWrites.test.ts covers them';
    return;
  end if;

  if coalesce(v_track, '') not like 'NOT_VERIFIED_IN_DOMAIN%' then
    raise exception '260: a caller with no credential could publish a class in a credentialed track (%)', v_track;
  end if;
  if coalesce(v_general, '') not like 'VERIFICATION_REQUIRED%' then
    raise exception '260: a caller who is not a partner could publish in the open track (%)', v_general;
  end if;

  -- And the rollback really rolled back.
  if exists (select 1 from public.sessions where mentor_id = v_caller) then
    raise exception '260: a proof class survived the rollback';
  end if;
end $$;
