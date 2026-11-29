-- ═══════════════════════════════════════════════════════════════════════
--  277 — CONSENT MEANS YES, A RESEARCHER SEES CODES NOT PEOPLE, AND EVERY
--        BUCKET THE CODE USES IS CREATED BY A MIGRATION
-- ═══════════════════════════════════════════════════════════════════════
--
--  Three findings from the 12 Oct spec follow-up (bug ledger 188, 189, 209).
--  Each change is the smallest one that closes its gap; nothing else moves.
--
--  1. NULL CONSENT WAS ACCEPTED (ledger 188 — DPDP).
--     `join_research_study` (095) refused with `if not p_consent`. With NULL
--     that condition is NULL, the refusal never ran, and `consented_at =
--     now()` was stored for somebody who never said yes. The recording check
--     had the same gap for a 'required' policy. The API sends
--     `z.literal(true)`, but a direct RPC call never meets the Zod schema.
--     Fix: both checks read `coalesce(..., false)`, so only an explicit TRUE
--     passes and NULL gets exactly the refusal FALSE gets. The rest of 095's
--     body is unchanged, character for character: the success value, the
--     participant code, the required-answer check, the upsert. (No migration
--     patched 095's body in place, and QA's live body is identical to 095's,
--     read 12 Oct — so rebuilding from 095 loses nothing.)
--
--  2. A RESEARCHER COULD READ PARTICIPANTS' user_id (ledger 189).
--     `research_participant_self` (091:38) let the study's researcher SELECT
--     every participant row straight from the table — user_id included —
--     which walks round the code-only export, its `enableResearchDataExport`
--     gate and its audit row. Fix: the policy keeps the participant's own row
--     and verification-scoped staff, exactly as before, and drops the
--     researcher branch.
--
--     The researcher workspace read that raw table (v13.ts researchParticipants:
--     code, status, screening answers, recording consent, consented_at — never
--     user_id). It now reads `research_participants_for_study`, a definer that
--     returns those columns and no identity, to the SAME callers the old
--     policy admitted (the study's researcher, the participant for their own
--     row, verification staff), in the same order. So every screen shows what
--     it showed before; only the raw table stops answering the researcher.
--     No flag check is added here — the raw read had none, and the route and
--     page already gate on `enableResearchStudies`.
--
--  3. THREE BUCKETS NO MIGRATION CREATED (ledger 209).
--     074 creates `verification-documents` and `session-materials`. The code
--     also writes `note-attachments` (113), `media` (184) and `branding`
--     (logo.ts). On a fresh project those uploads would fail. QA, read 12 Oct:
--     only the two from 074 exist, no storage.objects policies at all, no
--     objects. Every bucket is reached with the service-role key and read
--     through 5-minute signed URLs (provider.ts, media/service.ts,
--     notes/[noteId]/attachment-url, branding/logo.ts) — "public once the
--     note is" / "public once approved" are decided by the app before it
--     signs, not by the bucket. So all three are PRIVATE, like 074's.
--     Create-if-missing ONLY: a bucket someone already made by hand keeps its
--     settings; if one is public this migration says so and does not flip it.
--     No storage policies are added: nothing in the app uses a user-scoped
--     storage client, and QA has none to match.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. consent must be exactly TRUE ─────────────────────────────────────
create or replace function public.join_research_study(p_study_id uuid,p_answers jsonb,p_consent boolean,p_recording_consent boolean default false)
returns text language plpgsql security definer set search_path=public as $$
declare v_code text;v_policy text;v_missing int;begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;if not coalesce(p_consent,false) then raise exception 'CONSENT_REQUIRED'; end if;
 if not exists(select 1 from public.feature_flags_for_current_user('learner') where key='enableResearchStudies' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 select recording_policy into v_policy from public.research_studies where id=p_study_id and status='recruiting';if not found then raise exception 'NOT_FOUND';end if;
 if exists(select 1 from public.research_studies where id=p_study_id and researcher_id=auth.uid()) then raise exception 'CONFLICT';end if;
 if v_policy='required' and not coalesce(p_recording_consent,false) then raise exception 'RECORDING_CONSENT_REQUIRED';end if;
 select count(*) into v_missing from public.research_screening_questions q where q.study_id=p_study_id and q.required and not coalesce(p_answers,'{}'::jsonb) ? q.id::text;
 if v_missing>0 then raise exception 'VALIDATION_FAILED';end if;
 v_code:='P-'||upper(substr(encode(digest(p_study_id::text||':'||auth.uid()::text,'sha256'),'hex'),1,10));
 insert into public.research_participation(study_id,user_id,participant_code,consented_at,recording_consented_at,screening_answers,status)
 values(p_study_id,auth.uid(),v_code,now(),case when p_recording_consent then now() end,coalesce(p_answers,'{}'::jsonb),'screening')
 on conflict(study_id,user_id) do update set screening_answers=excluded.screening_answers,consented_at=excluded.consented_at,recording_consented_at=excluded.recording_consented_at,status=case when research_participation.status='withdrawn' then 'screening' else research_participation.status end,updated_at=now();return v_code;end;$$;

-- ── 2. the researcher reads codes through a projection, not the table ───
drop policy if exists research_participant_self on public.research_participation;
create policy research_participant_self on public.research_participation
  for select using (user_id = auth.uid() or public.has_scope('verification'));

-- The researcher workspace's read. Same rows the 091 policy showed each
-- caller, minus user_id: the study's researcher sees every participant, a
-- participant their own row, verification staff every row. Anyone else, and
-- a signed-out caller, gets nothing.
create or replace function public.research_participants_for_study(p_study_id uuid)
returns table(participant_code text, status text, screening_answers jsonb, recording_consented boolean, consented_at timestamptz)
language sql stable security definer set search_path = public as $$
  select rp.participant_code, rp.status, rp.screening_answers,
         (rp.recording_consented_at is not null), rp.consented_at
    from public.research_participation rp
   where rp.study_id = p_study_id
     and (exists (select 1 from public.research_studies s
                   where s.id = rp.study_id and s.researcher_id = auth.uid())
          or rp.user_id = auth.uid()
          or public.has_scope('verification'))
   order by rp.created_at, rp.participant_code;
$$;

-- On Supabase `revoke ... from public` leaves the separate default grant to
-- anon in place (see 225), so anon is named explicitly.
revoke all on function public.research_participants_for_study(uuid) from public;
revoke all on function public.research_participants_for_study(uuid) from anon;
grant execute on function public.research_participants_for_study(uuid) to authenticated, service_role;

-- ── 3. the three buckets, private, created only where missing ───────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  -- a note attachment: ALLOWED_DOCUMENT_TYPES and MAX_DOCUMENT_BYTES (provider.ts)
  ('note-attachments', 'note-attachments', false, 5242880,
    array['application/pdf','image/jpeg','image/png']),
  -- a moderated image: ALLOWED_IMAGE_TYPES and MAX_IMAGE_BYTES (provider.ts)
  ('media', 'media', false, 5242880,
    array['image/jpeg','image/png','image/webp']),
  -- the installation's logo, uploaded by an operator ("branding/logo.svg" is
  -- the documented example path, runtime.ts), so SVG is allowed here only
  ('branding', 'branding', false, 5242880,
    array['image/svg+xml','image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

-- ── PROOF: each change is in force on whichever database this is ────────
do $$
declare
  v_src  text;
  v_qual text;
  v_bucket text;
  v_public boolean;
begin
  select p.prosrc into v_src from pg_proc p
   where p.proname = 'join_research_study' and p.pronamespace = 'public'::regnamespace;
  if position('coalesce(p_consent,false)' in v_src) = 0
     or position('coalesce(p_recording_consent,false)' in v_src) = 0 then
    raise exception '277: join_research_study still lets a NULL consent through';
  end if;

  select pol.qual into v_qual from pg_policies pol
   where pol.schemaname = 'public' and pol.tablename = 'research_participation'
     and pol.policyname = 'research_participant_self';
  if v_qual is null or position('researcher_id' in v_qual) > 0 then
    raise exception '277: research_participant_self still admits the researcher (%)', v_qual;
  end if;

  if has_function_privilege('anon', 'public.research_participants_for_study(uuid)', 'execute') then
    raise exception '277: anon can execute research_participants_for_study';
  end if;

  foreach v_bucket in array array['note-attachments', 'media', 'branding'] loop
    select b.public into v_public from storage.buckets b where b.id = v_bucket;
    if not found then
      raise exception '277: bucket % does not exist', v_bucket;
    end if;
    if coalesce(v_public, false) then
      -- Reported, not flipped: somebody made it public by hand, and changing
      -- that is a decision for a person, not a side effect of a migration.
      raise warning '277: bucket % already exists and is PUBLIC; the code reads it through signed URLs and expects it private', v_bucket;
    end if;
  end loop;
  raise notice '277: consent is exactly TRUE, the researcher reads codes only, and all three buckets exist';
end $$;
