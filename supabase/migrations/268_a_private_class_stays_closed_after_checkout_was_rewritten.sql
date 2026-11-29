-- ═══════════════════════════════════════════════════════════════════════
--  268 — A PRIVATE (ROSTER) CLASS STAYS CLOSED AFTER CHECKOUT WAS REWRITTEN
-- ═══════════════════════════════════════════════════════════════════════
--
--  FOUND ON QA, NOT LOCALLY (10 Oct 2026). After 267 was applied, the QA
--  behaviour check "H. a roster class is closed at every seat door" failed:
--  an outsider could open a payment order for a roster-only class (and,
--  holding the seat that order reserved, the two waitlist doors behind it
--  then answered as if they belonged).
--
--  CAUSE. 248 did not redefine `create_payment_order` in full: it PATCHED the
--  body in place (`pg_temp.anchored_edit`) to add
--      if not public.may_hold_seat(p_session_id, v_uid) then
--        raise exception 'NOT_FOUND: no such session'; end if;
--  267 rebuilt the function from its last FULL definition in the files (190)
--  and so never saw 248's patch. `verify:redefinitions` compares full
--  definitions only, so it reported "no function silently lost behaviour".
--  A sweep of every migration found 248 to be the ONLY in-place patcher, and
--  `create_payment_order` the only patched function rebuilt since.
--
--  FIX. Re-apply 248's exact patch to 267's body through the same helper
--  (which refuses unless the anchor occurs exactly once and the result is the
--  old body plus the edit), and — so this can never happen silently again —
--  prove that ALL SIX functions 248 patched still carry the rule. Any future
--  rewrite of one of them that drops it fails this migration chain.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function pg_temp.anchored_edit(p_fn text, p_old text, p_new text)
returns void
language plpgsql
as $f$
declare
  v_oid   oid;
  v_src   text;
  v_count int;
begin
  select p.oid into strict v_oid from pg_proc p
   where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  select p.prosrc into v_src from pg_proc p where p.oid = v_oid;
  v_count := (length(v_src) - length(replace(v_src, p_old, ''))) / length(p_old);
  if v_count <> 1 then
    raise exception '268: the anchor "%" occurs % times in %, not once', left(p_old, 70), v_count, p_fn;
  end if;
  execute replace(pg_get_functiondef(v_oid), p_old, p_new);
  if (select p.prosrc from pg_proc p where p.oid = v_oid) is distinct from replace(v_src, p_old, p_new) then
    raise exception '268: % is not exactly its old body plus the edit', p_fn;
  end if;
end;
$f$;

-- Only if 267's rewrite really lost it (idempotent: a database that still has
-- the rule — or a later fix — is left alone).
do $$
begin
  if position('may_hold_seat' in (select p.prosrc from pg_proc p
       where p.proname = 'create_payment_order' and p.pronamespace = 'public'::regnamespace)) = 0 then
    perform pg_temp.anchored_edit('create_payment_order',
$a$if not found then raise exception 'NOT_FOUND: no such session'; end if;$a$,
$a$if not found then raise exception 'NOT_FOUND: no such session'; end if;
-- 248 (restored by 268 after 267's rewrite): a roster class only for those who may hold a seat in it.
if not public.may_hold_seat(p_session_id, v_uid) then raise exception 'NOT_FOUND: no such session'; end if;$a$);
  end if;
end $$;

-- ── PROOF: every seat door 248 closed still carries the rule ────────────
do $$
declare
  v_fn text;
  v_missing text[] := '{}';
begin
  foreach v_fn in array array['create_payment_order', 'create_seat_order', 'join_waitlist',
                              'claim_waitlist_seat', 'offer_next_waitlist_seat', 'admit_to_session'] loop
    if not exists (select 1 from pg_proc p
                    where p.proname = v_fn and p.pronamespace = 'public'::regnamespace
                      -- each of 248's six patches left a '-- 248' marker beside its rule
                      and position('-- 248' in p.prosrc) > 0) then
      v_missing := v_missing || v_fn;
    end if;
  end loop;
  if cardinality(v_missing) > 0 then
    raise exception '268: these seat doors no longer check who may hold a seat in a roster class: %', v_missing;
  end if;
  raise notice '268: all six roster seat doors carry the rule';
end $$;
