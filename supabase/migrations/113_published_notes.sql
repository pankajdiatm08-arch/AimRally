-- ═══════════════════════════════════════════════════════════════════════
--  113 — LEARNER/MENTOR-PUBLISHED NOTES: UPVOTE, DOWNVOTE, COMMENT, SHARE
--
--  Any learner or mentor can publish a note — text, an optional attached
--  image/PDF (a photographed handwritten page counts), tagged to a track
--  and/or a topic. Anyone can read a published note, including a signed-
--  out visitor who followed a shared link; voting and commenting require
--  holding an active learner or mentor role, same as everywhere else in
--  this codebase that gates a mutation on identity rather than content.
--
--  ⚠️  PUBLIC BY DESIGN, LIKE SESSION REVIEWS. `ratings_public_read` (014)
--      already established "reviews are public — that is the point of
--      them"; a published note is the same shape of claim; a byline is
--      what makes a reputation worth having, so the author's name is
--      shown, never withheld the way `mentor_skill_endorsements` (077)
--      withholds an endorser's identity — endorsing someone else is
--      different from publishing your own work under your own name.
--
--  ⚠️  A VOTE CANNOT BE SILENTLY IDENTIFIED. `note_votes` grants a voter
--      read of their own row only, matching `webinar_question_votes` (092)
--      — the aggregate score is public, who cast which vote is not.
--
--  ⚠️  CONTENT SAFETY REUSES `offline_text_flagged` (076), NOT A NEW
--      SCANNER. A public, permanent, searchable note is a MORE attractive
--      place to plant a phone number or a WhatsApp handle than the private
--      search signals or session titles this function already guards —
--      the same check applies to a note's title, body and every comment.
--
--  ⚠️  MODERATION MIRRORS `moderate_cohort_content` (056): hidden_at /
--      hidden_by / hidden_reason, never a hard delete, so a removed note
--      or comment leaves an auditable trace instead of disappearing
--      without one. Unlike cohort moderation, the AUTHOR can also hide
--      their own note or comment — this is open publishing, not a private
--      cohort an administrator owns, so self-removal has to exist. Only an
--      admin acting on somebody ELSE'S content is scoped (`safety`,
--      migration 112's `has_scope(uuid,text)`) and audited; removing your
--      own content is not a privileged mutation.
--
--  ⚠️  OFF BY DEFAULT. New, open, public UGC surface with real moderation
--      exposure — same posture as `enableStandingPoolRequests` (110), not
--      `enableCohortSpaces` (056), because a cohort is membership-gated
--      and this is not.
-- ═══════════════════════════════════════════════════════════════════════

create table public.published_notes (
  id                       uuid primary key default gen_random_uuid(),
  author_id                uuid not null references public.profiles(id) on delete cascade,
  vertical_key             text references public.verticals(key),
  topic_slug               text references public.topics(slug),
  title                    text not null check (length(trim(title)) between 3 and 160),
  body                     text check (body is null or length(body) <= 20000),
  attachment_path          text,
  attachment_content_type  text check (attachment_content_type is null or attachment_content_type in ('application/pdf','image/jpeg','image/png')),
  status                   text not null default 'published' check (status in ('published','hidden')),
  hidden_at                timestamptz,
  hidden_by                uuid references public.profiles(id),
  hidden_reason            text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  check (body is not null or attachment_path is not null)
);

create index idx_published_notes_feed on public.published_notes(status, created_at desc);
create index idx_published_notes_vertical on public.published_notes(vertical_key, status, created_at desc);
create index idx_published_notes_topic on public.published_notes(topic_slug, status, created_at desc);
create index idx_published_notes_author on public.published_notes(author_id, created_at desc);

create trigger trg_touch_published_notes before update on public.published_notes
  for each row execute function public.touch_updated_at();

create table public.note_votes (
  note_id     uuid not null references public.published_notes(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  vote        smallint not null check (vote in (-1, 1)),
  created_at  timestamptz not null default now(),
  primary key (note_id, user_id)
);

create table public.note_comments (
  id             uuid primary key default gen_random_uuid(),
  note_id        uuid not null references public.published_notes(id) on delete cascade,
  author_id      uuid not null references public.profiles(id) on delete cascade,
  body           text not null check (length(trim(body)) between 1 and 2000),
  hidden_at      timestamptz,
  hidden_by      uuid references public.profiles(id),
  hidden_reason  text,
  created_at     timestamptz not null default now()
);

create index idx_note_comments_note on public.note_comments(note_id, created_at);

alter table public.published_notes enable row level security;
alter table public.note_votes enable row level security;
alter table public.note_comments enable row level security;

-- Published content is public; an author (or a safety-scoped admin) can
-- also see their own hidden note, e.g. to confirm a removal took effect.
create policy published_notes_read on public.published_notes
  for select using (
    status = 'published' or author_id = auth.uid() or public.has_scope(auth.uid(), 'safety')
  );
create policy published_notes_no_direct_insert on public.published_notes for insert with check (false);
create policy published_notes_no_direct_update on public.published_notes for update using (false);

create policy note_votes_self_read on public.note_votes for select using (user_id = auth.uid());
create policy note_votes_no_direct_write on public.note_votes for insert with check (false);

create policy note_comments_read on public.note_comments
  for select using (
    (hidden_at is null and exists (
      select 1 from public.published_notes n where n.id = note_id and n.status = 'published'
    ))
    or author_id = auth.uid()
    or public.has_scope(auth.uid(), 'safety')
  );
create policy note_comments_no_direct_insert on public.note_comments for insert with check (false);
create policy note_comments_no_direct_update on public.note_comments for update using (false);

/** Publish a note. At least text or an attachment is required — not necessarily both. */
create or replace function public.publish_note(
  p_title text,
  p_body text default null,
  p_vertical text default null,
  p_topic_slug text default null,
  p_attachment_path text default null,
  p_attachment_content_type text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_title text;
  v_body text;
  v_id uuid;
  v_limit json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.feature_flags_for_current_user() where key = 'enableNotePublishing' and enabled
  ) then raise exception 'FEATURE_DISABLED'; end if;
  if not exists (
    select 1 from public.role_memberships where user_id = v_uid and role in ('learner','mentor') and status = 'active'
  ) then raise exception 'ROLE_NOT_HELD'; end if;

  v_title := trim(coalesce(p_title, ''));
  v_body := nullif(trim(coalesce(p_body, '')), '');
  if length(v_title) not between 3 and 160 then raise exception 'VALIDATION_FAILED: title'; end if;
  if v_body is null and p_attachment_path is null then
    raise exception 'VALIDATION_FAILED: add note text or an attachment';
  end if;
  if v_body is not null and length(v_body) > 20000 then raise exception 'VALIDATION_FAILED: body'; end if;
  if p_attachment_path is not null and coalesce(p_attachment_content_type,'') not in ('application/pdf','image/jpeg','image/png') then
    raise exception 'VALIDATION_FAILED: attachment type';
  end if;
  if p_vertical is not null and not exists (select 1 from public.verticals where key = p_vertical and enabled) then
    raise exception 'VERTICAL_DISABLED';
  end if;
  if p_topic_slug is not null and not exists (select 1 from public.topics where slug = p_topic_slug) then
    raise exception 'NOT_FOUND: topic';
  end if;
  if public.offline_text_flagged(v_title) or public.offline_text_flagged(v_body) then
    raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED';
  end if;

  select public.consume_rate_limit('publish_note', v_uid::text, 10, 86400) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean, false) is false then raise exception 'RATE_LIMITED'; end if;

  insert into public.published_notes (author_id, vertical_key, topic_slug, title, body, attachment_path, attachment_content_type)
  values (v_uid, p_vertical, p_topic_slug, v_title, v_body, p_attachment_path, p_attachment_content_type)
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Author-only. Not rate-limited, unlike `publish_note` — matches
 * `save_cohort_note` (056), which edits its own owner's content freely;
 * the abuse vector rate limiting guards against is unbounded NEW content,
 * not editing what you already published.
 *
 * ⚠️  ATTACHMENT HAS THREE STATES, NOT TWO. A client never holds the
 *     current `attachment_path` — `note_detail` deliberately never returns
 *     it (see `note_attachment_path` below) — so "the field was omitted"
 *     cannot mean "remove it" the way a naive full overwrite would. A new
 *     `p_attachment_path` replaces it; `p_remove_attachment` clears it;
 *     neither means keep whatever is already there.
 */
create or replace function public.update_note(
  p_note_id uuid,
  p_title text,
  p_body text default null,
  p_vertical text default null,
  p_topic_slug text default null,
  p_attachment_path text default null,
  p_attachment_content_type text default null,
  p_remove_attachment boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_existing_path text;
  v_existing_type text;
  v_title text;
  v_body text;
  v_new_path text;
  v_new_type text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select author_id, attachment_path, attachment_content_type
    into v_author, v_existing_path, v_existing_type
    from public.published_notes where id = p_note_id;
  if v_author is null then raise exception 'NOT_FOUND'; end if;
  if v_author <> v_uid then raise exception 'FORBIDDEN'; end if;

  if p_attachment_path is not null then
    v_new_path := p_attachment_path;
    v_new_type := p_attachment_content_type;
  elsif p_remove_attachment then
    v_new_path := null;
    v_new_type := null;
  else
    v_new_path := v_existing_path;
    v_new_type := v_existing_type;
  end if;

  v_title := trim(coalesce(p_title, ''));
  v_body := nullif(trim(coalesce(p_body, '')), '');
  if length(v_title) not between 3 and 160 then raise exception 'VALIDATION_FAILED: title'; end if;
  if v_body is null and v_new_path is null then
    raise exception 'VALIDATION_FAILED: add note text or an attachment';
  end if;
  if v_body is not null and length(v_body) > 20000 then raise exception 'VALIDATION_FAILED: body'; end if;
  if v_new_path is not null and coalesce(v_new_type,'') not in ('application/pdf','image/jpeg','image/png') then
    raise exception 'VALIDATION_FAILED: attachment type';
  end if;
  if p_vertical is not null and not exists (select 1 from public.verticals where key = p_vertical and enabled) then
    raise exception 'VERTICAL_DISABLED';
  end if;
  if p_topic_slug is not null and not exists (select 1 from public.topics where slug = p_topic_slug) then
    raise exception 'NOT_FOUND: topic';
  end if;
  if public.offline_text_flagged(v_title) or public.offline_text_flagged(v_body) then
    raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED';
  end if;

  update public.published_notes
     set title = v_title, body = v_body, vertical_key = p_vertical, topic_slug = p_topic_slug,
         attachment_path = v_new_path, attachment_content_type = v_new_type, updated_at = now()
   where id = p_note_id;
end;
$$;

/** Author self-removal is not privileged; a safety-scoped admin acting on someone else's note is, and is audited. */
create or replace function public.hide_note(p_note_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_author uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  select author_id into v_author from public.published_notes where id = p_note_id;
  if v_author is null then raise exception 'NOT_FOUND'; end if;
  if v_author <> v_uid and not public.has_scope(v_uid, 'safety') then raise exception 'FORBIDDEN'; end if;

  update public.published_notes
     set status = 'hidden', hidden_at = now(), hidden_by = v_uid, hidden_reason = trim(p_reason), updated_at = now()
   where id = p_note_id;

  if v_author <> v_uid then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason)
    values (v_uid, 'admin', 'note.hidden', 'published_note', p_note_id::text, p_reason);
  end if;
end;
$$;

/** p_vote of 1 or -1 sets/changes a vote; null or 0 clears it. Never on your own note. */
create or replace function public.vote_note(p_note_id uuid, p_vote smallint)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_author uuid; v_status text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.feature_flags_for_current_user() where key = 'enableNotePublishing' and enabled
  ) then raise exception 'FEATURE_DISABLED'; end if;
  if not exists (
    select 1 from public.role_memberships where user_id = v_uid and role in ('learner','mentor') and status = 'active'
  ) then raise exception 'ROLE_NOT_HELD'; end if;

  select author_id, status into v_author, v_status from public.published_notes where id = p_note_id;
  if v_author is null or v_status <> 'published' then raise exception 'NOT_FOUND'; end if;
  if v_author = v_uid then raise exception 'FORBIDDEN: cannot vote on your own note'; end if;

  if p_vote is null or p_vote = 0 then
    delete from public.note_votes where note_id = p_note_id and user_id = v_uid;
  elsif p_vote in (-1, 1) then
    insert into public.note_votes (note_id, user_id, vote) values (p_note_id, v_uid, p_vote)
    on conflict (note_id, user_id) do update set vote = excluded.vote, created_at = now();
  else
    raise exception 'VALIDATION_FAILED';
  end if;
end;
$$;

create or replace function public.comment_on_note(p_note_id uuid, p_body text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_status text; v_body text; v_id uuid; v_limit json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.feature_flags_for_current_user() where key = 'enableNotePublishing' and enabled
  ) then raise exception 'FEATURE_DISABLED'; end if;
  if not exists (
    select 1 from public.role_memberships where user_id = v_uid and role in ('learner','mentor') and status = 'active'
  ) then raise exception 'ROLE_NOT_HELD'; end if;

  select status into v_status from public.published_notes where id = p_note_id;
  if v_status is null or v_status <> 'published' then raise exception 'NOT_FOUND'; end if;

  v_body := trim(coalesce(p_body, ''));
  if length(v_body) not between 1 and 2000 then raise exception 'VALIDATION_FAILED'; end if;
  if public.offline_text_flagged(v_body) then raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED'; end if;

  select public.consume_rate_limit('note_comment', v_uid::text, 30, 3600) into v_limit;
  if coalesce((v_limit->>'allowed')::boolean, false) is false then raise exception 'RATE_LIMITED'; end if;

  insert into public.note_comments (note_id, author_id, body) values (p_note_id, v_uid, v_body) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.hide_note_comment(p_comment_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_author uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  select author_id into v_author from public.note_comments where id = p_comment_id;
  if v_author is null then raise exception 'NOT_FOUND'; end if;
  if v_author <> v_uid and not public.has_scope(v_uid, 'safety') then raise exception 'FORBIDDEN'; end if;

  update public.note_comments
     set hidden_at = now(), hidden_by = v_uid, hidden_reason = trim(p_reason)
   where id = p_comment_id;

  if v_author <> v_uid then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason)
    values (v_uid, 'admin', 'note_comment.hidden', 'note_comment', p_comment_id::text, p_reason);
  end if;
end;
$$;

/** p_sort: 'top' (default, by live vote score) or 'new' (by recency). Readable signed out — a shared link must work for a visitor who is not signed in. */
create or replace function public.note_feed(
  p_vertical text default null,
  p_topic_slug text default null,
  p_sort text default 'top',
  p_limit int default 20,
  p_offset int default 0
) returns table (
  note_id uuid, title text, excerpt text, has_attachment boolean, attachment_content_type text,
  vertical_key text, topic_slug text, author_id uuid, author_name text,
  vote_score bigint, comment_count bigint, my_vote smallint, created_at timestamptz, total_count bigint
)
language sql stable security definer set search_path = public as $$
  with base as (
    select n.*,
           coalesce((select sum(v.vote) from public.note_votes v where v.note_id = n.id), 0) as score,
           (select count(*) from public.note_comments c where c.note_id = n.id and c.hidden_at is null) as comments,
           (select v2.vote from public.note_votes v2 where v2.note_id = n.id and v2.user_id = auth.uid()) as mine
      from public.published_notes n
     where n.status = 'published'
       and (p_vertical is null or n.vertical_key = p_vertical)
       and (p_topic_slug is null or n.topic_slug = p_topic_slug)
  )
  select b.id, b.title, left(coalesce(b.body, ''), 240), b.attachment_path is not null, b.attachment_content_type,
         b.vertical_key, b.topic_slug, b.author_id, p.full_name, b.score, b.comments, b.mine, b.created_at,
         count(*) over () as total_count
    from base b join public.profiles p on p.id = b.author_id
   order by
     case when p_sort = 'new' then b.created_at end desc,
     case when p_sort <> 'new' then b.score end desc,
     b.created_at desc
   limit greatest(1, least(coalesce(p_limit, 20), 50)) offset greatest(0, coalesce(p_offset, 0));
$$;

create or replace function public.note_detail(p_note_id uuid)
returns table (
  note_id uuid, title text, body text, has_attachment boolean, attachment_content_type text,
  vertical_key text, topic_slug text, author_id uuid, author_name text, status text,
  vote_score bigint, comment_count bigint, my_vote smallint, created_at timestamptz, updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select n.id, n.title, n.body, n.attachment_path is not null, n.attachment_content_type,
         n.vertical_key, n.topic_slug, n.author_id, p.full_name, n.status,
         coalesce((select sum(v.vote) from public.note_votes v where v.note_id = n.id), 0),
         (select count(*) from public.note_comments c where c.note_id = n.id and c.hidden_at is null),
         (select v2.vote from public.note_votes v2 where v2.note_id = n.id and v2.user_id = auth.uid()),
         n.created_at, n.updated_at
    from public.published_notes n join public.profiles p on p.id = n.author_id
   where n.id = p_note_id
     and (n.status = 'published' or n.author_id = auth.uid() or public.has_scope(auth.uid(), 'safety'));
$$;

create or replace function public.note_comments_for(p_note_id uuid)
returns table (comment_id uuid, body text, author_id uuid, author_name text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id,
         case when c.hidden_at is null then c.body else '[removed]' end,
         c.author_id, p.full_name, c.created_at
    from public.note_comments c
    join public.published_notes n on n.id = c.note_id
    join public.profiles p on p.id = c.author_id
   where c.note_id = p_note_id
     and (n.status = 'published' or n.author_id = auth.uid() or public.has_scope(auth.uid(), 'safety'))
   order by c.created_at;
$$;

/**
 * The only way the app layer learns a note's storage path — never returned
 * by `note_detail`. A route handler calls this server-side, mints a
 * short-lived signed URL from the path, and hands the BROWSER only the
 * URL, matching every other consumer of the storage seam in this codebase.
 */
create or replace function public.note_attachment_path(p_note_id uuid)
returns text
language sql stable security definer set search_path = public as $$
  select n.attachment_path from public.published_notes n
   where n.id = p_note_id
     and (n.status = 'published' or n.author_id = auth.uid() or public.has_scope(auth.uid(), 'safety'));
$$;

revoke all on function public.publish_note(text,text,text,text,text,text) from public, anon;
grant execute on function public.publish_note(text,text,text,text,text,text) to authenticated;
revoke all on function public.update_note(uuid,text,text,text,text,text,text,boolean) from public, anon;
grant execute on function public.update_note(uuid,text,text,text,text,text,text,boolean) to authenticated;
revoke all on function public.hide_note(uuid,text) from public, anon;
grant execute on function public.hide_note(uuid,text) to authenticated;
revoke all on function public.vote_note(uuid,smallint) from public, anon;
grant execute on function public.vote_note(uuid,smallint) to authenticated;
revoke all on function public.comment_on_note(uuid,text) from public, anon;
grant execute on function public.comment_on_note(uuid,text) to authenticated;
revoke all on function public.hide_note_comment(uuid,text) from public, anon;
grant execute on function public.hide_note_comment(uuid,text) to authenticated;
grant execute on function public.note_feed(text,text,text,int,int) to anon, authenticated;
grant execute on function public.note_detail(uuid) to anon, authenticated;
grant execute on function public.note_comments_for(uuid) to anon, authenticated;
revoke all on function public.note_attachment_path(uuid) from public;
grant execute on function public.note_attachment_path(uuid) to anon, authenticated;

-- ── Fold in: a topic merge must carry its notes along, same as sessions,
-- follows and interests already do (032). Superseding, not editing 032 in
-- place — that migration is long since numbered and believed final. ─────
create or replace function public.merge_topics(
  p_source text, p_target text, p_reason text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_moved_sessions int;
  v_moved_followers int;
  v_moved_interests int;
  v_moved_mentors int;
  v_moved_notes int;
begin
  if not public.has_scope(v_uid, 'safety') then raise exception 'SCOPE_REQUIRED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  if p_source = p_target then raise exception 'CONFLICT'; end if;

  if not exists (select 1 from public.topics where slug = p_source) then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (select 1 from public.topics where slug = p_target and status = 'active') then
    raise exception 'NOT_FOUND';
  end if;

  insert into public.session_topics (session_id, topic_slug)
  select session_id, p_target from public.session_topics where topic_slug = p_source
  on conflict do nothing;
  select count(*) into v_moved_sessions from public.session_topics where topic_slug = p_source;
  delete from public.session_topics where topic_slug = p_source;

  insert into public.topic_follows (user_id, topic_slug)
  select user_id, p_target from public.topic_follows where topic_slug = p_source
  on conflict do nothing;
  select count(*) into v_moved_followers from public.topic_follows where topic_slug = p_source;
  delete from public.topic_follows where topic_slug = p_source;

  insert into public.learner_topics (user_id, topic_slug)
  select user_id, p_target from public.learner_topics where topic_slug = p_source
  on conflict do nothing;
  select count(*) into v_moved_interests from public.learner_topics where topic_slug = p_source;
  delete from public.learner_topics where topic_slug = p_source;

  insert into public.mentor_topics (user_id, topic_slug)
  select user_id, p_target from public.mentor_topics where topic_slug = p_source
  on conflict do nothing;
  select count(*) into v_moved_mentors from public.mentor_topics where topic_slug = p_source;
  delete from public.mentor_topics where topic_slug = p_source;

  -- Notes keep their own identity (a note has one topic, not a set to
  -- union), so this is a plain re-tag rather than an insert-then-delete.
  update public.published_notes set topic_slug = p_target where topic_slug = p_source;
  get diagnostics v_moved_notes = row_count;

  update public.topics
     set status = 'merged', merged_into = p_target, reviewed_at = now(), reviewed_by = v_uid
   where slug = p_source;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'admin', 'topic.merged', 'topic', p_source,
          json_build_object('into', p_target, 'reason', p_reason,
                            'sessions', v_moved_sessions,
                            'followers', v_moved_followers,
                            'interests', v_moved_interests,
                            'mentor_topics', v_moved_mentors,
                            'notes', v_moved_notes));

  return json_build_object(
    'target', p_target,
    'sessions_moved', v_moved_sessions,
    'followers_moved', v_moved_followers,
    'interests_moved', v_moved_interests,
    'notes_moved', v_moved_notes,
    'followers_now', (select count(*) from public.topic_follows where topic_slug = p_target)
  );
end;
$$;

insert into public.feature_flags (
  key, enabled, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableNotePublishing', false, 'Publish notes: upvote, downvote, comment, share',
  'Any learner or mentor may publish a note — text and/or an attached image or PDF — that anyone can read, vote on and comment on. Publishing, voting and commenting require an active learner or mentor role; reading a published note does not.',
  'growth', 'medium', 'beta', null, null, true, false, true
) on conflict (key) do nothing;
