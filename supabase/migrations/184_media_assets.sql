-- ═══════════════════════════════════════════════════════════════════════════
--  184 — One moderated media layer, instead of five upload systems.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  THE NARROW VERSION OF THIS WAS PROPOSED AND WAS WRONG.
--
--     The obvious shape is `profiles.avatar_path` plus
--     `profiles.avatar_moderation_state`. It is smaller, it ships sooner, and
--     it is the first of five: a session preview image, a course thumbnail, a
--     portfolio artefact and a workshop image each want the same
--     upload-review-approve cycle, and each would grow its own columns, its
--     own queue and its own copy of "what happens while it is pending".
--
--     One owner-keyed asset table with a `kind` discriminator does all five.
--     `profiles.avatar_asset_id` then references it, so a profile points AT
--     an asset instead of embedding one.
--
-- ⚠️  A PHOTOGRAPH IS NOT AN IDENTITY CLAIM. THIS TABLE CANNOT GRANT TRUST.
--
--     Deliberately no link to verification, and no column here can produce a
--     badge. `mentor_profiles.verified_title` remains the only thing that
--     says somebody is who they claim — an approved avatar means "this image
--     is not offensive and is plausibly them", which is a moderation verdict
--     about a FILE, not about a person.
--
--     Keeping them apart matters because the failure is silent: a product
--     where a photo confers credibility is one where an impersonator needs
--     only a photo.
--
-- ⚠️  A STORAGE PATH, NEVER A URL (the portability seam).
--
--     `storage_path` holds an opaque key. The application resolves a
--     short-lived signed URL through `src/lib/storage/*` at render time, so
--     the bucket host, the provider and the expiry policy can all change
--     without a migration — and an expired URL can never be baked into a row.
--
--     Keys are IMMUTABLE and include the asset id:
--
--         avatars/{owner_user_id}/{asset_id}/original
--
--     so replacing a photo writes a NEW asset at a NEW key rather than
--     overwriting one. That makes a moderation decision permanently about
--     the bytes that were reviewed, which a mutable key cannot promise.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.media_assets (
  id                uuid primary key default gen_random_uuid(),
  owner_user_id     uuid not null references public.profiles(id) on delete cascade,

  -- What this image is FOR. A new kind is a migration, deliberately: each one
  -- needs a decision about who may see it before approval.
  kind              text not null
                    check (kind in ('avatar','session_preview','portfolio','workshop')),

  storage_path      text not null unique,

  /**
   * pending  — uploaded, not yet reviewed. The deterministic mark still shows.
   * approved — visible.
   * rejected — never shown; the owner may replace it.
   * withdrawn— the owner removed it themselves.
   */
  moderation_status text not null default 'pending'
                    check (moderation_status in ('pending','approved','rejected','withdrawn')),

  -- Recorded from the stored object, not from the client. A browser-supplied
  -- content type is a claim; `storage.stat()` is the fact.
  content_type      text not null,
  width             integer check (width is null or width > 0),
  height            integer check (height is null or height > 0),
  file_size         integer not null check (file_size > 0),

  created_at        timestamptz not null default now(),
  moderated_at      timestamptz,
  moderated_by      uuid references public.profiles(id),
  rejection_reason  text,

  -- A rejection without a reason is unappealable, so the pair is enforced
  -- rather than left to the caller.
  constraint media_assets_rejection_has_reason
    check (moderation_status <> 'rejected'
           or coalesce(trim(rejection_reason), '') <> ''),
  constraint media_assets_moderated_has_actor
    check (moderation_status in ('pending','withdrawn')
           or (moderated_at is not null and moderated_by is not null))
);

create index if not exists idx_media_assets_owner
  on public.media_assets (owner_user_id, kind, created_at desc);
create index if not exists idx_media_assets_queue
  on public.media_assets (created_at)
  where moderation_status = 'pending';

comment on table public.media_assets is
  'Owner-keyed, moderated media. One table for avatars, previews, portfolio '
  'and workshop images so there is one review queue and one pending policy. '
  'storage_path is an opaque key, never a URL (184).';

-- ── The profile reference ──────────────────────────────────────────────────
alter table public.profiles
  add column if not exists avatar_asset_id uuid references public.media_assets(id) on delete set null;

comment on column public.profiles.avatar_asset_id is
  'Approved avatar, if any. NULL is the normal state and means the '
  'deterministic lettermark is used — which is a permanent, legitimate '
  'choice, not a missing photo (184).';

-- ── Read rules ─────────────────────────────────────────────────────────────
alter table public.media_assets enable row level security;

/**
 * ⚠️  ONLY APPROVED ASSETS ARE PUBLIC. A PENDING ONE IS PRIVATE TO ITS OWNER.
 *
 *     The window between upload and review is exactly when an abusive image
 *     would be visible if this said otherwise. So the public predicate is
 *     `approved`, and everything else is readable only by the person who
 *     uploaded it and by staff with the safety scope.
 */
drop policy if exists media_assets_read on public.media_assets;
create policy media_assets_read on public.media_assets
  for select using (
    moderation_status = 'approved'
    or owner_user_id = auth.uid()
    or public.has_scope('safety')
  );

-- No insert/update/delete policies: every write goes through the functions
-- below, which enforce ownership, the one-live-avatar rule and the audit row.

/**
 * Register an uploaded object. The bytes are already in storage; this records
 * them and puts them in the queue.
 *
 * The caller supplies the path it was told to use — which is derived from the
 * owner and a fresh id — so a learner cannot register somebody else's object:
 * the path must start with their own prefix.
 */
create or replace function public.register_media_asset(
  p_asset_id      uuid,
  p_kind          text,
  p_storage_path  text,
  p_content_type  text,
  p_file_size     integer,
  p_width         integer default null,
  p_height        integer default null
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  /**
   * ⚠️  THE CALLER SUPPLIES THE ID, BECAUSE THE KEY ALREADY CONTAINS IT.
   *
   *     The object is written before this row exists — the key needs the id,
   *     so the id must be minted first. If this function generated its own
   *     instead, the uuid in the path would be a different, meaningless
   *     value and the promise that a key names its asset would be false the
   *     moment anyone checked.
   *
   *     A caller-chosen primary key is safe here precisely because of the
   *     two checks below: the path must sit under the caller's own prefix
   *     AND must contain this id, and the primary key refuses a collision.
   *     The worst a hostile caller achieves is failing to insert.
   */
  if p_asset_id is null then
    raise exception 'VALIDATION_FAILED: an asset id is required';
  end if;

  if p_kind not in ('avatar','session_preview','portfolio','workshop') then
    raise exception 'VALIDATION_FAILED: unknown media kind';
  end if;

  -- The path must belong to the caller AND name this asset. Without the
  -- first, registering `avatars/<someone-else>/…` would attach their object
  -- to your row; without the second, the key stops being immutable.
  if p_storage_path !~ ('^[a-z_]+/' || v_uid::text || '/' || p_asset_id::text || '/') then
    raise exception 'FORBIDDEN: that storage path is not yours';
  end if;

  if coalesce(p_content_type,'') not in ('image/jpeg','image/png','image/webp') then
    raise exception 'VALIDATION_FAILED: only JPEG, PNG or WebP images are accepted';
  end if;

  -- 5 MB. A ceiling belongs here as well as at the route: the route is one
  -- caller and this is the invariant.
  if p_file_size is null or p_file_size <= 0 or p_file_size > 5 * 1024 * 1024 then
    raise exception 'VALIDATION_FAILED: an image must be between 1 byte and 5 MB';
  end if;

  begin
    insert into public.media_assets
      (id, owner_user_id, kind, storage_path, content_type, file_size, width, height)
    values
      (p_asset_id, v_uid, p_kind, p_storage_path, p_content_type, p_file_size, p_width, p_height)
    returning id into v_id;
  exception when unique_violation then
    -- Either the id or the key is already taken. Both mean the same thing to
    -- a caller — this object is registered — and neither should surface as a
    -- raw 23505 that the API layer maps to a 500.
    raise exception 'CONFLICT: that image is already registered';
  end;

  /*
   * `actor_role` is descriptive metadata, so it reads the person's current
   * role rather than hardcoding one. A partner uploading a headshot logged
   * as `learner` would send anyone reading the audit trail looking for the
   * wrong person. It is NOT an authority check — `auth.uid()` above is.
   */
  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid,
          coalesce((select active_role from public.profiles where id = v_uid), 'learner'),
          'media.uploaded', 'media_asset', v_id::text,
          jsonb_build_object('kind', p_kind, 'bytes', p_file_size));

  return json_build_object('asset_id', v_id, 'moderation_status', 'pending');
end;
$$;

/**
 * A reviewer's verdict.
 *
 * ⚠️  APPROVING AN AVATAR IS ALSO WHAT ATTACHES IT. The two cannot be
 *     separate calls, or there is a state where an approved image is not
 *     shown and nobody can tell whether that is a bug or a decision.
 */
create or replace function public.moderate_media_asset(
  p_asset_id uuid,
  p_decision text,
  p_reason   text default null
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_asset public.media_assets%rowtype;
begin
  perform public.require_scope('safety');

  if p_decision not in ('approved','rejected') then
    raise exception 'VALIDATION_FAILED: decision must be approved or rejected';
  end if;
  if p_decision = 'rejected' and coalesce(trim(p_reason),'') = '' then
    raise exception 'REASON_REQUIRED: a rejection must say why so it can be answered';
  end if;

  select * into v_asset from public.media_assets where id = p_asset_id for update;
  if not found then raise exception 'NOT_FOUND: no such asset'; end if;
  if v_asset.moderation_status <> 'pending' then
    raise exception 'CONFLICT: this asset has already been reviewed';
  end if;

  update public.media_assets
     set moderation_status = p_decision,
         moderated_at = now(),
         moderated_by = v_uid,
         rejection_reason = case when p_decision = 'rejected' then trim(p_reason) else null end
   where id = p_asset_id;

  if p_decision = 'approved' and v_asset.kind = 'avatar' then
    /**
     * Supersede whatever was there. The previous asset is NOT deleted — it
     * stays as the record of what was approved and when, which is the point
     * of immutable keys.
     */
    update public.profiles set avatar_asset_id = p_asset_id
     where id = v_asset.owner_user_id;
  end if;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'media.' || p_decision, 'media_asset', p_asset_id::text,
          nullif(trim(coalesce(p_reason,'')),''),
          jsonb_build_object('kind', v_asset.kind, 'owner', v_asset.owner_user_id));

  return json_build_object('asset_id', p_asset_id, 'moderation_status', p_decision);
end;
$$;

/**
 * The owner taking their own photograph down. Always allowed, never needs a
 * reason, and detaches it in the same statement.
 */
create or replace function public.withdraw_media_asset(p_asset_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_asset public.media_assets%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_asset from public.media_assets where id = p_asset_id for update;
  if not found then raise exception 'NOT_FOUND: no such asset'; end if;
  if v_asset.owner_user_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  update public.media_assets set moderation_status = 'withdrawn' where id = p_asset_id;
  update public.profiles set avatar_asset_id = null
   where id = v_uid and avatar_asset_id = p_asset_id;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid,
          coalesce((select active_role from public.profiles where id = v_uid), 'learner'),
          'media.withdrawn', 'media_asset', p_asset_id::text,
          jsonb_build_object('kind', v_asset.kind));

  return json_build_object('asset_id', p_asset_id, 'moderation_status', 'withdrawn');
end;
$$;

revoke all on function public.register_media_asset(uuid,text,text,text,integer,integer,integer) from public, anon;
grant execute on function public.register_media_asset(uuid,text,text,text,integer,integer,integer) to authenticated;
revoke all on function public.moderate_media_asset(uuid,text,text) from public, anon;
grant execute on function public.moderate_media_asset(uuid,text,text) to authenticated;
revoke all on function public.withdraw_media_asset(uuid) from public, anon;
grant execute on function public.withdraw_media_asset(uuid) to authenticated;

-- ── The flag ───────────────────────────────────────────────────────────────
-- `rollout = 'none'`, because `enabled` is derived by a trigger and writing
-- it is a no-op (178). Audiences explicit so switching the master on does not
-- reach everybody at once.
insert into public.feature_flags(
  key, enabled, rollout, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableProfilePhotos', false, 'none',
  'Profile photographs',
  'Let people upload a profile photograph, reviewed before it appears. A photograph never implies verification — the lettermark stays a permanent, equally valid choice.',
  'trust', 'medium', 'beta',
  false, false, false, false, true
)
on conflict (key) do update set
  label = excluded.label, description = excluded.description,
  category = excluded.category, risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle, is_connected = excluded.is_connected;
