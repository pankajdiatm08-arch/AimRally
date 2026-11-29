-- ═══════════════════════════════════════════════════════════════════════
--  112 — has_scope(uuid, text) — a four-migration arity bug, found while
--  building the next feature, not by anything in this repo's own tests.
--
--  023 defines exactly one `has_scope`, taking a single `p_scope text` and
--  reading `auth.uid()` internally. Four LATER migrations — 029, 030, 032,
--  107 — call it as `has_scope(v_uid, 'safety')` / `has_scope(auth.uid(),
--  'finance')`: two arguments, a function that does not exist. Every one
--  of those call sites — `moderate_review`, `merge_topics`, live-room
--  moderator checks, the platform-fee RPC's scope guard — would raise
--  `function public.has_scope(uuid, text) does not exist` the first time
--  it ran against real Postgres.
--
--  ⚠️  WHY NO TEST CAUGHT THIS. The mock driver's `hasScope(store, uid,
--      scope)` in rpc.ts is a hand-written JS function, not generated from
--      SQL — it has no idea what arguments the real Postgres function
--      takes. Every unit test in this repo runs against the mock. This is
--      the single caveat this whole file exists to repeat: no migration —
--      001 through 111 — has ever executed against real Postgres, so an
--      arity mismatch four migrations introduced is invisible until the
--      day someone actually calls one of these four RPCs against a live
--      database.
--
--  The fix is additive, not corrective surgery on old files: Postgres
--  resolves by signature, so a NEW `has_scope(uuid, text)` overload makes
--  every one of those four already-written call sites correct without
--  touching them, and without editing migrations already numbered and
--  believed final.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.has_scope(p_user_id uuid, p_scope text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.role_memberships
    where user_id = p_user_id and role = 'admin' and status = 'active'
  ) and exists (
    select 1 from public.admin_profiles
    where user_id = p_user_id and p_scope = any (scopes)
  );
$$;

comment on function public.has_scope(uuid, text) is
  'Overload of has_scope(text) for call sites that already have a uid in hand (v_uid, auth.uid()) rather than relying on the implicit auth.uid() the single-argument form reads. Every existing two-argument call site always passed auth.uid() as p_user_id, so this is behaviour-preserving for all of them — see 029, 030, 032, 107.';
