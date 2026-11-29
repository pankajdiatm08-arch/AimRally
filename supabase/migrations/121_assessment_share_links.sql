-- ═══════════════════════════════════════════════════════════════════════
--  121 — SIT A TEST FROM A LINK
--
--  078 scopes an assessment to a class, a cohort, or learners named one at a
--  time by username (`assign_assessment_learner`). That is right for "a quiz
--  for my Tuesday batch" and useless for the thing a mock-test product lives
--  on: "here is the link, anyone can take it".
--
--  ⚠️  A LINK GRANTS ELIGIBILITY BY CREATING AN ASSIGNMENT, NOT BY BYPASSING
--      THE CHECK. Redeeming inserts the same `assessment_assignments` row
--      `assign_assessment_learner` would have, so every downstream rule —
--      eligibility, attempt limits, deadlines, scoring, results, publishing —
--      keeps working unchanged and there is no second path to audit.
--
--  ⚠️  SIGN-IN IS STILL REQUIRED, DELIBERATELY. `assessment_attempts.learner_id`
--      references `profiles` and everything downstream (a result, a
--      certificate, a published proof, attempt limits, abuse traceability)
--      depends on that being a real person. A truly anonymous attempt would
--      need guest identities threaded through all of it, and would make
--      "one attempt per candidate" unenforceable. A link removes the need to
--      be INVITED, not the need to be someone.
--
--  ⚠️  THE TOKEN NEVER REVEALS A QUESTION. `assessment_share_link_preview`
--      returns title, duration, question count and window — enough to decide
--      whether to start — and no prompts, options or keys. Nothing about the
--      questions is readable until an attempt exists, which is what 078's
--      answer-key isolation was for.
-- ═══════════════════════════════════════════════════════════════════════

create table public.assessment_share_links (
  id           uuid primary key default gen_random_uuid(),
  run_id       uuid not null references public.assessment_runs(id) on delete cascade,
  -- Opaque and unguessable. Not derived from the run id: a token that can be
  -- computed from something visible is not a secret.
  token        text not null unique check (length(token) between 32 and 64),
  created_by   uuid not null references public.profiles(id) on delete cascade,
  label        text check (label is null or length(trim(label)) between 2 and 80),
  -- Revocation is a flag, not a delete: a link that was live and is now shut
  -- has to stay auditable, and the redemptions must keep their foreign key.
  enabled      boolean not null default true,
  expires_at   timestamptz,
  -- A total cap across everyone, distinct from the template's per-candidate
  -- `max_attempts`. Null means uncapped.
  max_uses     integer check (max_uses is null or max_uses > 0),
  uses         integer not null default 0 check (uses >= 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index idx_share_links_run on public.assessment_share_links(run_id);

comment on table public.assessment_share_links is
  'A link that lets a signed-in learner sit an assessment without having been named. Redeeming creates an ordinary assessment_assignments row, so no downstream rule needs to know a link was involved.';

create table public.assessment_share_redemptions (
  link_id     uuid not null references public.assessment_share_links(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  primary key (link_id, user_id)
);

comment on table public.assessment_share_redemptions is
  'Who used a link. Also what makes redemption idempotent: a second click by the same person is not a second use, so refreshing the page cannot burn through max_uses.';

alter table public.assessment_share_links enable row level security;
alter table public.assessment_share_redemptions enable row level security;

-- The creator manages their own links. Nobody reads the token table to
-- redeem — that goes through the security-definer functions below, because a
-- reader who could select tokens could sit every test on the platform.
create policy share_links_creator on public.assessment_share_links
  for all using (
    exists (
      select 1 from public.assessment_runs r
        join public.assessment_templates t on t.id = r.template_id
       where r.id = run_id and t.creator_id = auth.uid()
    ) or public.is_admin()
  ) with check (
    exists (
      select 1 from public.assessment_runs r
        join public.assessment_templates t on t.id = r.template_id
       where r.id = run_id and t.creator_id = auth.uid()
    )
  );

create policy share_redemptions_read on public.assessment_share_redemptions
  for select using (
    user_id = auth.uid()
    or exists (
      select 1 from public.assessment_share_links l
        join public.assessment_runs r on r.id = l.run_id
        join public.assessment_templates t on t.id = r.template_id
       where l.id = link_id and t.creator_id = auth.uid()
    )
    or public.is_admin()
  );

/**
 * Issue a link. The creator may hold several per run — one per batch, per
 * college, per campaign — so revoking one does not shut the others.
 */
create or replace function public.create_assessment_share_link(
  p_run_id uuid, p_label text default null,
  p_expires_at timestamptz default null, p_max_uses integer default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_template public.assessment_templates%rowtype;
  v_run public.assessment_runs%rowtype;
  v_token text;
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.assessment_flag_enabled('enableAssessmentShareLinks','mentor') then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_run from public.assessment_runs where id = p_run_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_template from public.assessment_templates where id = v_run.template_id;
  if not public.is_assessment_creator(v_template, v_uid) then raise exception 'FORBIDDEN'; end if;
  if p_expires_at is not null and p_expires_at <= now() then raise exception 'VALIDATION_FAILED'; end if;

  -- 32 hex chars from gen_random_bytes: unguessable, and short enough to
  -- paste into WhatsApp without wrapping.
  v_token := encode(gen_random_bytes(16), 'hex');

  insert into public.assessment_share_links(run_id, token, created_by, label, expires_at, max_uses)
  values (p_run_id, v_token, v_uid, nullif(trim(p_label), ''), p_expires_at, p_max_uses)
  returning id into v_id;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'assessment.share_link_created', 'assessment_share_link', v_id::text,
          jsonb_build_object('run_id', p_run_id, 'max_uses', p_max_uses, 'expires_at', p_expires_at));

  return json_build_object('id', v_id, 'token', v_token);
end;
$$;

/** Revoking is a flag, and it is audited: a shut link must stay explainable. */
create or replace function public.set_assessment_share_link_enabled(
  p_link_id uuid, p_enabled boolean
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_link public.assessment_share_links%rowtype; v_template public.assessment_templates%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_link from public.assessment_share_links where id = p_link_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  select t.* into v_template from public.assessment_runs r
    join public.assessment_templates t on t.id = r.template_id where r.id = v_link.run_id;
  if not public.is_assessment_creator(v_template, v_uid) then raise exception 'FORBIDDEN'; end if;

  update public.assessment_share_links
     set enabled = coalesce(p_enabled, false), updated_at = now()
   where id = p_link_id;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'assessment.share_link_toggled', 'assessment_share_link', p_link_id::text,
          jsonb_build_object('enabled', coalesce(p_enabled, false)));
end;
$$;

/**
 * What a visitor sees BEFORE signing in: enough to decide whether to start,
 * and not one word of the paper.
 *
 * Returns null rather than raising for a bad, shut or expired token — a
 * distinct error would confirm which tokens exist, and a guesser learns
 * nothing from a uniform "no".
 */
create or replace function public.assessment_share_link_preview(p_token text)
returns json
language plpgsql stable security definer set search_path = public as $$
declare v_link public.assessment_share_links%rowtype; v_run public.assessment_runs%rowtype; v_template public.assessment_templates%rowtype;
begin
  select * into v_link from public.assessment_share_links where token = p_token;
  if not found or not v_link.enabled then return null; end if;
  if v_link.expires_at is not null and v_link.expires_at <= now() then return null; end if;
  if v_link.max_uses is not null and v_link.uses >= v_link.max_uses then return null; end if;

  select * into v_run from public.assessment_runs where id = v_link.run_id;
  select * into v_template from public.assessment_templates where id = v_run.template_id;

  return json_build_object(
    'run_id', v_run.id,
    'title', v_template.title,
    'description', v_template.description,
    'language', v_template.language,
    'duration_minutes', v_template.duration_minutes,
    -- The COUNT a candidate will face, which is the per-attempt limit rather
    -- than the size of the pool it is drawn from (120).
    'question_count', least(v_template.question_limit, coalesce(array_length(v_run.question_order, 1), 0)),
    'max_attempts', v_template.max_attempts,
    'opens_at', v_run.opens_at,
    'closes_at', v_run.closes_at,
    'open_now', now() >= v_run.opens_at and now() < v_run.closes_at and v_run.status in ('scheduled','open')
  );
end;
$$;

/**
 * Redeem. Idempotent: a refresh, a second tab or a re-click by the same
 * person is not a second use, so `max_uses` counts PEOPLE rather than clicks.
 *
 * Rate-limited per user because a token is a public URL: without it, one
 * account could hammer redemption across every link it can guess.
 */
create or replace function public.redeem_assessment_share_link(p_token text)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_link public.assessment_share_links%rowtype;
  v_run public.assessment_runs%rowtype;
  v_template public.assessment_templates%rowtype;
  v_limit json;
  v_already boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.assessment_flag_enabled('enableAssessmentShareLinks','learner') then raise exception 'FEATURE_DISABLED'; end if;

  v_limit := public.consume_rate_limit('assessment_link', v_uid::text, 20, 3600);
  if (v_limit->>'allowed')::boolean is not true then raise exception 'RATE_LIMITED'; end if;

  select * into v_link from public.assessment_share_links where token = p_token for update;
  if not found or not v_link.enabled then raise exception 'NOT_FOUND'; end if;
  if v_link.expires_at is not null and v_link.expires_at <= now() then raise exception 'LINK_EXPIRED'; end if;

  select * into v_run from public.assessment_runs where id = v_link.run_id;
  select * into v_template from public.assessment_templates where id = v_run.template_id;
  if v_run.status not in ('scheduled','open') or now() >= v_run.closes_at then raise exception 'WINDOW_CLOSED'; end if;

  -- ⚠️  CHECKED BEFORE THE ROLE, deliberately. A creator sitting their own
  --     test would corrupt the result set they are reading, and they already
  --     have every other way in — but a mentor-only creator would otherwise
  --     be told 'ROLE_NOT_HELD', which is true and useless. The specific
  --     refusal is the one worth giving, whichever roles they happen to hold.
  if v_template.creator_id = v_uid then raise exception 'CONFLICT'; end if;

  if not exists (
    select 1 from public.role_memberships
     where user_id = v_uid and role = 'learner' and status = 'active'
  ) then raise exception 'ROLE_NOT_HELD'; end if;

  select exists (
    select 1 from public.assessment_share_redemptions where link_id = v_link.id and user_id = v_uid
  ) into v_already;

  if not v_already then
    if v_link.max_uses is not null and v_link.uses >= v_link.max_uses then raise exception 'LINK_EXHAUSTED'; end if;
    insert into public.assessment_share_redemptions(link_id, user_id) values (v_link.id, v_uid);
    update public.assessment_share_links set uses = uses + 1, updated_at = now() where id = v_link.id;
  end if;

  -- The whole trick: eligibility comes from an ORDINARY assignment row, so
  -- nothing downstream needs to know a link existed.
  insert into public.assessment_assignments(run_id, learner_id, required, assigned_by, status)
  values (v_link.run_id, v_uid, false, v_template.creator_id, 'assigned')
  on conflict (run_id, learner_id) do nothing;

  return json_build_object('run_id', v_link.run_id, 'already_redeemed', v_already);
end;
$$;

/** The creator's own view: which links exist, and how much they have been used. */
create or replace function public.assessment_share_links_for_run(p_run_id uuid)
returns table (
  id uuid, token text, label text, enabled boolean,
  expires_at timestamptz, max_uses integer, uses integer, created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select l.id, l.token, l.label, l.enabled, l.expires_at, l.max_uses, l.uses, l.created_at
    from public.assessment_share_links l
    join public.assessment_runs r on r.id = l.run_id
    join public.assessment_templates t on t.id = r.template_id
   where l.run_id = p_run_id
     and (t.creator_id = auth.uid() or public.is_admin())
   order by l.created_at desc;
$$;

-- ⚠️  OFF BY DEFAULT. This is the only assessment surface reachable by
--     somebody nobody invited, so it fails closed like every other
--     public-facing feature in this codebase.
insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enableAssessmentShareLinks',false,
  'A creator may issue a link that lets any signed-in learner sit an assessment without being named individually - the mock-test case. Links can be labelled, capped by total uses, expired and revoked. Sign-in is still required, so one attempt per candidate and every result stay attributable.',
  'Assessment share links','learning','medium','beta',
  null,null,false,true,true
) on conflict(key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

revoke all on function public.create_assessment_share_link(uuid,text,timestamptz,integer) from public,anon;
grant execute on function public.create_assessment_share_link(uuid,text,timestamptz,integer) to authenticated;
revoke all on function public.redeem_assessment_share_link(text) from public,anon;
grant execute on function public.redeem_assessment_share_link(text) to authenticated;
-- The preview is deliberately readable by an anonymous visitor: they have to
-- see what they are being asked to sit before being told to sign in.
grant execute on function public.assessment_share_link_preview(text) to anon, authenticated;
