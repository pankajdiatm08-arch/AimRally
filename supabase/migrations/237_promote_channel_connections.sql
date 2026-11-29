-- ═══════════════════════════════════════════════════════════════════════
--  237 — PROMOTE: AN ORGANISER CONNECTS THEIR OWN CHANNEL WITH A CREDENTIAL
-- ═══════════════════════════════════════════════════════════════════════
--
--  228 shipped Promote link-only: every place is a URL the organiser opens
--  and every post is text they paste. The owner then asked (4 Oct 2026, the
--  F27/F28 cases): "they will pass their credential or link for those
--  channel". This is the credential half, as a SEPARATE module behind its
--  own flag, so nothing 228 built changes shape.
--
--  ── WHAT IT DOES ──────────────────────────────────────────────────────
--
--  An organiser connects a channel THEY run by pasting a credential for it
--  (for Telegram: their own bot's token and the channel's @name). The
--  server checks the credential with the platform first, stores it in a
--  secret store, and keeps only an opaque reference here. "Share this pool
--  to my channel" then posts the pool's announcement through that
--  credential. Disconnecting deletes the credential.
--
--  Only Telegram has a connector. The other five platforms are listed so
--  the screen can say plainly that they are not available yet; the
--  database refuses to connect them, so nothing can fake success.
--
--  ── WHERE THE CREDENTIAL LIVES — NEVER IN A PUBLIC COLUMN ─────────────
--
--    DB_DRIVER=supabase   Supabase Vault. `secret_vault_put` calls
--                         `vault.create_secret`; the value is encrypted at
--                         rest by Vault and this schema keeps `vault:<id>`.
--    local drivers        an AES-256-GCM file store run by the SERVER, keyed
--                         by CHANNEL_SECRETS_KEY. The database keeps
--                         `aesgcm:<id>` and never sees the value at all.
--
--  `secret_ref` is the only reference-shaped column in the feature. A CHECK
--  constraint lets it hold nothing but `vault:<uuid>` or `aesgcm:<uuid>`,
--  every text column refuses a credential-shaped string, a session cannot
--  even SELECT the column (column privilege), and the in-chain block below
--  proves each of those by trying to break it.
--
--  ── WHO MAY CALL WHAT ─────────────────────────────────────────────────
--
--    signed in (authenticated)   promote_connections_board
--                                promote_disconnect_channel
--                                promote_share_begin
--    the server only             promote_connect_channel      (after it has
--      (service_role)            promote_share_secret_ref      checked the
--                                promote_share_finish          credential
--                                secret_vault_put/reveal/      with the
--                                  destroy                     platform)
--    platform staff              promote_admin_connection_platforms
--                                promote_admin_save_connection_platform
--
--  Connecting and recording a send are server-only because the server is
--  the one that VERIFIED something: that the platform accepted the token,
--  and that a post really went out. A browser calling PostgREST directly
--  could otherwise write "connected as @bot" or "posted" rows that nobody
--  checked — including the audit rows that say so.
--
--  ── THE COPY IS DATA (owner directive, 4 Oct 2026) ────────────────────
--
--  Platform names, descriptions, help text and the share message's wording
--  in each language live in `promotion_connection_platforms`, seeded below
--  and edited by platform staff through an audited function. The code keeps
--  only the platform KEYS (each connector is code) and the template filling.
--
--  ── LIMITS ────────────────────────────────────────────────────────────
--
--    10 active connections per organiser          (trigger, advisory lock)
--    5 posts per connection per rolling hour      (promote_share_begin)
--    30 posts per organiser per rolling hour      (promote_share_begin)
--    one share per idempotency key; a second click while the first is
--    still sending is the first click             (promote_share_begin)
--
--  ── THE FLAG ──────────────────────────────────────────────────────────
--
--  `enablePromoteChannelConnections`, a CHILD of `enablePromoteChannels`
--  (`parent_key`), ships `rollout='none'` with all three audiences explicit
--  `false`. Every function checks BOTH flags itself — `flag_on_for_me` and
--  `feature_flag_for_user` do not walk `parent_key` — except
--  `promote_disconnect_channel`: removing a credential stays possible with
--  the feature switched off, because a switch must never trap a secret.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  THE COPY, PER PLATFORM — data, editable by platform staff
-- ═══════════════════════════════════════════════════════════════════════
create table public.promotion_connection_platforms (
  platform         text primary key check (platform in ('telegram','whatsapp_business','facebook_page',
                                                         'instagram','x','linkedin')),
  label            text not null check (length(btrim(label)) between 2 and 60),
  description      text not null check (length(btrim(description)) between 2 and 600),
  credential_label text not null check (length(btrim(credential_label)) between 2 and 60),
  target_label     text not null check (length(btrim(target_label)) between 2 and 60),
  help_text        text not null default '' check (length(help_text) <= 2000),
  -- {"<language>": "<post>"}: the same shape 228 validates for a place's posts.
  share_templates  jsonb not null default '{}'::jsonb check (public.promote_templates_ok(share_templates)),
  updated_by       uuid references public.profiles(id) on delete set null,
  updated_at       timestamptz not null default now()
);

comment on table public.promotion_connection_platforms is
  'What the connections panel says about each platform, and the post it shares, per language. Data, not code: edited by platform staff through promote_admin_save_connection_platform, which audits every change. Availability is NOT here - a platform is available only when the server has a connector for it.';

insert into public.promotion_connection_platforms
  (platform, label, description, credential_label, target_label, help_text, share_templates)
values
  ('telegram', 'Telegram channel',
   'Post a pool''s announcement to a Telegram channel or group you run, through a bot you created. You paste the bot''s token once. It is stored encrypted and never shown again, to you or to anyone else.',
   'Bot token', 'Channel or group',
   E'1. In Telegram, open @BotFather and send /newbot. It replies with your bot''s token.\n2. Add the bot to your channel as an administrator that may post messages.\n3. Paste the token here with the channel''s @name, or its numeric id for a private channel.\nDisconnecting deletes the stored token. To stop the bot everywhere, also revoke the token in @BotFather.',
   jsonb_build_object('en', E'{{title}}\n\nA small group is forming to learn this together. {{price}} per person, the same for everyone, and it only goes ahead once enough people join.\n\nDetails and how to join: {{url}}')),
  ('whatsapp_business', 'WhatsApp Business',
   'Not available yet. Posting through WhatsApp needs an approved WhatsApp Business account and pre-approved message templates. Add your WhatsApp community as a link under Your own channels instead.',
   'Access token', 'Phone number id', '', '{}'::jsonb),
  ('facebook_page', 'Facebook Page',
   'Not available yet. Posting to a Page needs a Page access token from an app Meta has reviewed. Add the Page as a link under Your own channels instead.',
   'Page access token', 'Page', '', '{}'::jsonb),
  ('instagram', 'Instagram account',
   'Not available yet. Instagram only accepts posts with an image, through an approved business app. Add your profile as a link under Your own channels instead.',
   'Access token', 'Account', '', '{}'::jsonb),
  ('x', 'X account',
   'Not available yet. Posting needs a paid X API plan. Add your profile as a link under Your own channels instead.',
   'Access token', 'Account', '', '{}'::jsonb),
  ('linkedin', 'LinkedIn page',
   'Not available yet. Posting needs a LinkedIn app approved for page management. Add the page as a link under Your own channels instead.',
   'Access token', 'Page', '', '{}'::jsonb)
on conflict (platform) do nothing;

-- ═══════════════════════════════════════════════════════════════════════
--  A CONNECTION — one organiser, one channel, one credential reference
-- ═══════════════════════════════════════════════════════════════════════
create table public.promotion_channel_connections (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references public.profiles(id) on delete cascade,
  platform        text not null check (platform in ('telegram','whatsapp_business','facebook_page',
                                                     'instagram','x','linkedin')),
  label           text not null check (length(btrim(label)) between 2 and 120),
  target          text not null check (length(target) between 2 and 200),
  -- What the platform said when the credential was checked. Public facts.
  target_title    text check (target_title is null or length(target_title) <= 255),
  account_name    text check (account_name is null or length(account_name) <= 120),
  -- The link-only twin in "Your own channels" (228), so a post shared
  -- through this connection is attributed with `?src=my_<id>`.
  my_channel_id   uuid references public.promotion_my_channels(id) on delete set null,
  -- ⚠️  AN OPAQUE REFERENCE, NEVER THE CREDENTIAL. See the header.
  secret_ref      text check (secret_ref is null or
                              secret_ref ~ '^(vault|aesgcm):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  status          text not null default 'active' check (status in ('active','needs_reconnect','disconnected')),
  last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{2,40}$'),
  connected_at    timestamptz not null default now(),
  disconnected_at timestamptz,
  last_shared_at  timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  -- A credential exists exactly while the connection is usable. Disconnecting
  -- or a platform rejecting the credential clears it.
  constraint promotion_channel_connections_secret_only_while_active
    check ((status = 'active') = (secret_ref is not null)),
  constraint promotion_channel_connections_telegram_target
    check (platform <> 'telegram' or target ~ '^(@[A-Za-z][A-Za-z0-9_]{3,31}|-?[0-9]{5,20})$'),
  -- No text column can carry a credential by accident (a token pasted into
  -- the name box). The shape is a Telegram bot token's: digits, a colon,
  -- and thirty or more URL-safe characters.
  constraint promotion_channel_connections_no_credential_text check (
        label !~ '[0-9]{5,16}:[A-Za-z0-9_-]{30,}'
    and target !~ '[0-9]{5,16}:[A-Za-z0-9_-]{30,}'
    and coalesce(target_title, '') !~ '[0-9]{5,16}:[A-Za-z0-9_-]{30,}'
    and coalesce(account_name, '') !~ '[0-9]{5,16}:[A-Za-z0-9_-]{30,}')
);

comment on table public.promotion_channel_connections is
  'A channel an organiser runs, connected with their own credential. Holds an opaque reference to the credential (Supabase Vault, or the server''s encrypted store), never the credential. Owner-readable except secret_ref; written only through the 237 functions.';
comment on column public.promotion_channel_connections.secret_ref is
  'vault:<uuid> or aesgcm:<uuid> - a pointer into the secret store, null once the connection stops being usable. Not selectable by any session.';

create unique index idx_promotion_channel_connections_active_target
  on public.promotion_channel_connections (owner_id, platform, lower(target)) where status = 'active';
create unique index idx_promotion_channel_connections_secret_ref
  on public.promotion_channel_connections (secret_ref) where secret_ref is not null;
create index idx_promotion_channel_connections_owner
  on public.promotion_channel_connections (owner_id, created_at desc);

create trigger trg_touch_promotion_channel_connections before update on public.promotion_channel_connections
  for each row execute function public.touch_updated_at();

-- ⚠️  A COUNT IN THE FUNCTION WOULD NOT HOLD under two tabs connecting at
--     once; the advisory lock on the OWNER makes the second writer wait and
--     count again. 228's my-channels cap, same shape.
create or replace function public.promote_connection_cap()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_count int;
begin
  perform pg_advisory_xact_lock(hashtextextended('promote:connections:' || new.owner_id::text, 0));
  select count(*) into v_count
    from public.promotion_channel_connections c
   where c.owner_id = new.owner_id and c.status = 'active';
  if v_count >= 10 then
    raise exception 'CAPACITY_REACHED: you can connect up to 10 channels';
  end if;
  return new;
end;
$$;

create trigger trg_promotion_channel_connections_cap
  before insert on public.promotion_channel_connections
  for each row when (new.status = 'active') execute function public.promote_connection_cap();

-- ═══════════════════════════════════════════════════════════════════════
--  A SHARE — one attempt to post one pool through one connection
-- ═══════════════════════════════════════════════════════════════════════
create table public.promotion_connection_shares (
  id              uuid primary key default gen_random_uuid(),
  connection_id   uuid not null references public.promotion_channel_connections(id) on delete cascade,
  campaign_id     uuid not null references public.campaigns(id) on delete cascade,
  owner_id        uuid not null references public.profiles(id) on delete cascade,
  idempotency_key uuid not null,
  status          text not null default 'pending' check (status in ('pending','sent','failed')),
  -- True when the server's transport did not contact the platform (a dry run).
  dry_run         boolean,
  -- The platform's id for the post it made. Telegram: a message id.
  message_ref     text check (message_ref is null or message_ref ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  error_code      text check (error_code is null or error_code ~ '^[A-Z][A-Z0-9_]{2,40}$'),
  created_at      timestamptz not null default now(),
  finished_at     timestamptz,

  constraint promotion_connection_shares_one_per_key unique (owner_id, idempotency_key),
  constraint promotion_connection_shares_finished_when_done check ((status = 'pending') = (finished_at is null)),
  constraint promotion_connection_shares_error_only_on_failure check (error_code is null or status = 'failed')
);

comment on table public.promotion_connection_shares is
  'Each attempt to post a pool through a connection. Idempotent per (owner, key); counted for the hourly limits; finished only by the server, which is the one that knows whether the platform accepted the post.';

create index idx_promotion_connection_shares_owner_time
  on public.promotion_connection_shares (owner_id, created_at desc);
create index idx_promotion_connection_shares_connection_time
  on public.promotion_connection_shares (connection_id, created_at desc);
create index idx_promotion_connection_shares_campaign
  on public.promotion_connection_shares (campaign_id, connection_id, created_at desc);

-- ═══════════════════════════════════════════════════════════════════════
--  INTERNAL HELPERS — reached only through the definer functions below
-- ═══════════════════════════════════════════════════════════════════════

-- Supabase installs Vault (`supabase_vault`) on every project; PGlite has no
-- such schema. Every Vault statement below is DYNAMIC SQL behind this check,
-- so the functions compile everywhere and a database without Vault answers
-- CONFIGURATION_MISSING instead of an undefined-schema error.
create or replace function public.secret_vault_available()
returns boolean
language plpgsql stable security definer set search_path = public
as $$
begin
  return to_regnamespace('vault') is not null
     and to_regclass('vault.secrets') is not null
     and to_regclass('vault.decrypted_secrets') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'vault' and p.proname = 'create_secret');
end;
$$;

-- Deletes one secret this seam created. If the role may not delete from
-- Vault, the value is overwritten and the name changed instead, so the
-- credential is gone even where the row is not.
create or replace function public.secret_vault_erase(p_id uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_n int := 0;
begin
  if p_id is null or not public.secret_vault_available() then
    return false;
  end if;
  begin
    execute 'delete from vault.secrets s where s.id = $1 and left(s.name, 11) = ''app_secret:'''
      using p_id;
    get diagnostics v_n = row_count;
  exception when insufficient_privilege then
    execute 'select vault.update_secret(secret_id => $1, new_secret => $2, new_name => $3)'
      using p_id, gen_random_uuid()::text || gen_random_uuid()::text, 'app_secret:erased:' || p_id::text;
    v_n := 1;
  end;
  return v_n > 0;
end;
$$;

-- Both switches, for one person. The child alone is not enough: neither
-- `flag_on_for_me` nor `feature_flag_for_user` walks `parent_key`.
create or replace function public.promote_connections_on_for(p_user_id uuid)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_parent boolean;
  v_child  boolean;
begin
  if p_user_id is null then
    return false;
  end if;
  select f.enabled into v_parent from public.feature_flag_for_user('enablePromoteChannels', p_user_id, null) f;
  select f.enabled into v_child from public.feature_flag_for_user('enablePromoteChannelConnections', p_user_id, null) f;
  return coalesce(v_parent, false) and coalesce(v_child, false);
exception when others then
  -- Fail closed: an unreadable flag is an off flag.
  return false;
end;
$$;

-- One connection as its owner sees it. NO secret_ref, by construction.
create or replace function public.promote_connection_json(p_id uuid, p_campaign_id uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
           'id', c.id, 'platform', c.platform, 'label', c.label, 'target', c.target,
           'target_title', c.target_title, 'account_name', c.account_name,
           'my_channel_id', c.my_channel_id,
           'my_channel_ref', case when c.my_channel_id is null then null else 'my_' || c.my_channel_id::text end,
           'status', c.status, 'last_error_code', c.last_error_code,
           'connected_at', c.connected_at, 'disconnected_at', c.disconnected_at,
           'last_shared_at', c.last_shared_at,
           'shared_here_at', (select max(s.finished_at) from public.promotion_connection_shares s
                               where s.connection_id = c.id and s.campaign_id = p_campaign_id
                                 and s.status = 'sent'),
           'shares_last_hour', (select count(*) from public.promotion_connection_shares s
                                 where s.connection_id = c.id and s.created_at > now() - interval '1 hour'))
    from public.promotion_channel_connections c
   where c.id = p_id;
$$;

-- One share as its owner sees it, with what the server needs to write the
-- post: the pool, its language, and the platform's post in each language.
create or replace function public.promote_share_json(p_share_id uuid, p_created boolean)
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
           'share_id', s.id, 'created', p_created, 'status', s.status, 'dry_run', s.dry_run,
           'message_ref', s.message_ref, 'error_code', s.error_code,
           'created_at', s.created_at, 'finished_at', s.finished_at,
           'connection', json_build_object(
             'id', c.id, 'platform', c.platform, 'label', c.label, 'target', c.target,
             'my_channel_ref', case when c.my_channel_id is null then null else 'my_' || c.my_channel_id::text end),
           'campaign', json_build_object(
             'id', cp.id, 'title', cp.title, 'per_learner_paise', cp.per_learner_paise,
             'vertical_key', cp.vertical_key, 'status', cp.status),
           'language', (select l.language from public.promote_campaign_language(cp.id) l),
           'templates', coalesce((select pl.share_templates from public.promotion_connection_platforms pl
                                   where pl.platform = c.platform), '{}'::jsonb),
           'shares_last_hour', (select count(*) from public.promotion_connection_shares x
                                 where x.connection_id = c.id and x.created_at > now() - interval '1 hour'))
    from public.promotion_connection_shares s
    join public.promotion_channel_connections c on c.id = s.connection_id
    join public.campaigns cp on cp.id = s.campaign_id
   where s.id = p_share_id;
$$;

-- The copy for every platform, as the panel shows it (no templates).
create or replace function public.promote_connection_platforms_json()
returns json
language sql stable security definer set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
           'platform', p.platform, 'label', p.label, 'description', p.description,
           'credential_label', p.credential_label, 'target_label', p.target_label,
           'help_text', p.help_text,
           'share_languages', (select coalesce(json_agg(k order by k), '[]'::json)
                                 from jsonb_object_keys(p.share_templates) k))
         order by case p.platform when 'telegram' then 0 else 1 end, p.platform), '[]'::json)
    from public.promotion_connection_platforms p;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RLS AND PRIVILEGES — default deny, then grant explicitly
--
--  ⚠️  NO INSERT/UPDATE/DELETE POLICY ON ANY OF THE THREE TABLES. Every
--      write is a definer function below. And the table privileges are
--      revoked from the session roles outright, so even a policy added by
--      mistake later would not open a write path.
--
--  ⚠️  `secret_ref` IS NOT SELECTABLE BY A SESSION. RLS grants whole rows,
--      so the column is withheld with a COLUMN privilege instead: the table
--      grant is revoked and every other column granted back by name.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.promotion_connection_platforms enable row level security;
alter table public.promotion_channel_connections  enable row level security;
alter table public.promotion_connection_shares    enable row level security;

create policy promotion_connection_platforms_read on public.promotion_connection_platforms
  for select to authenticated
  using (true);

create policy promotion_channel_connections_owner_read on public.promotion_channel_connections
  for select to authenticated
  using (owner_id = auth.uid());

create policy promotion_connection_shares_owner_read on public.promotion_connection_shares
  for select to authenticated
  using (owner_id = auth.uid());

revoke all on table public.promotion_connection_platforms from anon, authenticated;
grant select on table public.promotion_connection_platforms to authenticated;

revoke all on table public.promotion_channel_connections from anon, authenticated;
grant select (id, owner_id, platform, label, target, target_title, account_name, my_channel_id,
              status, last_error_code, connected_at, disconnected_at, last_shared_at,
              created_at, updated_at)
  on public.promotion_channel_connections to authenticated;

revoke all on table public.promotion_connection_shares from anon, authenticated;
grant select on table public.promotion_connection_shares to authenticated;

grant all on table public.promotion_connection_platforms,
                   public.promotion_channel_connections,
                   public.promotion_connection_shares to service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  THE SECRET STORE (Supabase Vault). Server only.
--
--  A secret this seam creates is named `app_secret:<purpose>:<owner>:<uuid>`,
--  so reading one back checks WHOSE it is and WHAT it is for, and deletion
--  never touches a secret anything else put in Vault.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.secret_vault_put(p_owner_id uuid, p_purpose text, p_value text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_purpose text := lower(btrim(coalesce(p_purpose, '')));
  v_id      uuid;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'FORBIDDEN: only the server stores a credential';
  end if;
  if p_owner_id is null then
    raise exception 'VALIDATION_FAILED: a credential belongs to somebody';
  end if;
  if v_purpose !~ '^[a-z][a-z0-9_.]{2,60}$' then
    raise exception 'VALIDATION_FAILED: say what the credential is for';
  end if;
  if p_value is null or length(p_value) not between 1 and 4096 then
    raise exception 'VALIDATION_FAILED: a credential is between 1 and 4096 characters';
  end if;
  if not public.secret_vault_available() then
    raise exception 'CONFIGURATION_MISSING: Supabase Vault is not installed on this database';
  end if;
  begin
    execute 'select vault.create_secret(new_secret => $1, new_name => $2, new_description => $3)'
       into v_id
      using p_value,
            'app_secret:' || v_purpose || ':' || p_owner_id::text || ':' || gen_random_uuid()::text,
            'Held by the secrets seam for ' || v_purpose || '. Never edit by hand; disconnecting deletes it.';
  exception when insufficient_privilege or undefined_function then
    raise exception 'CONFIGURATION_MISSING: Vault is installed but this database role cannot write to it';
  end;
  return 'vault:' || v_id::text;
end;
$$;

create or replace function public.secret_vault_reveal(p_ref text, p_owner_id uuid, p_purpose text)
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  v_ref     text := lower(btrim(coalesce(p_ref, '')));
  v_purpose text := lower(btrim(coalesce(p_purpose, '')));
  v_prefix  text;
  v_name    text;
  v_value   text;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'FORBIDDEN: only the server reads a credential';
  end if;
  if v_ref !~ '^vault:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'VALIDATION_FAILED: that is not a Vault reference';
  end if;
  if p_owner_id is null or v_purpose !~ '^[a-z][a-z0-9_.]{2,60}$' then
    raise exception 'VALIDATION_FAILED: say whose credential it is and what it is for';
  end if;
  if not public.secret_vault_available() then
    raise exception 'CONFIGURATION_MISSING: Supabase Vault is not installed on this database';
  end if;
  v_prefix := 'app_secret:' || v_purpose || ':' || p_owner_id::text || ':';
  begin
    execute 'select ds.name, ds.decrypted_secret from vault.decrypted_secrets ds where ds.id = $1'
       into v_name, v_value
      using substr(v_ref, 7)::uuid;
  exception when insufficient_privilege or undefined_function or undefined_column then
    raise exception 'CONFIGURATION_MISSING: Vault is installed but this database role cannot read it';
  end;
  if v_name is null or v_value is null or left(v_name, length(v_prefix)) <> v_prefix then
    raise exception 'NOT_FOUND: no such credential';
  end if;
  return v_value;
end;
$$;

create or replace function public.secret_vault_destroy(p_ref text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_ref text := lower(btrim(coalesce(p_ref, '')));
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'FORBIDDEN: only the server deletes a credential';
  end if;
  if v_ref !~ '^vault:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'VALIDATION_FAILED: that is not a Vault reference';
  end if;
  return public.secret_vault_erase(substr(v_ref, 7)::uuid);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE ORGANISER'S CONNECTIONS
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_connections_board(p_campaign_id uuid default null)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_rows json;
  v_used int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.promote_connections_on_for(v_uid) then raise exception 'FEATURE_DISABLED'; end if;

  select coalesce(json_agg(public.promote_connection_json(c.id, p_campaign_id)
           order by c.created_at, c.id), '[]'::json)
    into v_rows
    from public.promotion_channel_connections c
   where c.owner_id = v_uid and c.status <> 'disconnected';

  select count(*) into v_used
    from public.promotion_connection_shares s
   where s.owner_id = v_uid and s.created_at > now() - interval '1 hour';

  return json_build_object(
    'connections', v_rows,
    'platforms', public.promote_connection_platforms_json(),
    'shares_last_hour', v_used,
    'limits', json_build_object('max_connections', 10,
                                'shares_per_connection_per_hour', 5,
                                'shares_per_owner_per_hour', 30));
end;
$$;

-- ⚠️  SERVER ONLY. Called after the server has checked the credential with
--     the platform and put it in the secret store. `p_owner_id` comes from
--     the signed-in identity, never from a request body.
create or replace function public.promote_connect_channel(
  p_owner_id     uuid,
  p_platform     text,
  p_label        text,
  p_target       text,
  p_target_title text,
  p_account_name text,
  p_link_url     text,
  p_secret_ref   text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_platform text := lower(btrim(coalesce(p_platform, '')));
  v_label    text := btrim(coalesce(p_label, ''));
  v_target   text := btrim(coalesce(p_target, ''));
  v_title    text := nullif(btrim(coalesce(p_target_title, '')), '');
  v_account  text := nullif(btrim(coalesce(p_account_name, '')), '');
  v_link     text := nullif(btrim(coalesce(p_link_url, '')), '');
  v_ref      text := lower(btrim(coalesce(p_secret_ref, '')));
  v_shape    text := '[0-9]{5,16}:[A-Za-z0-9_-]{30,}';
  v_prefix   text;
  v_vault    boolean;
  v_name     text;
  v_mine     uuid;
  v_id       uuid;
  v_role     text;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'FORBIDDEN: a channel is connected by the server once it has checked the credential';
  end if;
  if p_owner_id is null or not exists (select 1 from public.profiles p where p.id = p_owner_id) then
    raise exception 'VALIDATION_FAILED: a connection belongs to somebody';
  end if;
  if not public.promote_connections_on_for(p_owner_id) then
    raise exception 'FEATURE_DISABLED';
  end if;
  if v_platform not in ('telegram','whatsapp_business','facebook_page','instagram','x','linkedin') then
    raise exception 'VALIDATION_FAILED: unknown platform';
  end if;
  if v_platform <> 'telegram' then
    raise exception 'VALIDATION_FAILED: connecting % is not available yet', v_platform;
  end if;
  if length(v_label) not between 2 and 120 then
    raise exception 'VALIDATION_FAILED: a name is between 2 and 120 characters';
  end if;
  if v_target !~ '^(@[A-Za-z][A-Za-z0-9_]{3,31}|-?[0-9]{5,20})$' then
    raise exception 'VALIDATION_FAILED: a Telegram channel is its @name or its numeric id';
  end if;
  if (v_title is not null and length(v_title) > 255) or (v_account is not null and length(v_account) > 120) then
    raise exception 'VALIDATION_FAILED: the channel title or bot name is too long';
  end if;
  if v_label ~ v_shape or v_target ~ v_shape
     or coalesce(v_title, '') ~ v_shape or coalesce(v_account, '') ~ v_shape then
    raise exception 'VALIDATION_FAILED: a credential cannot be stored as text';
  end if;
  if v_link is not null and not public.promote_url_ok(v_link) then
    raise exception 'VALIDATION_FAILED: the channel link is not a complete https address';
  end if;
  if v_ref !~ '^(vault|aesgcm):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'VALIDATION_FAILED: that is not a credential reference';
  end if;

  -- The reference must come from the store this database uses, and on Vault
  -- it must be a secret the server created for THIS person and platform.
  v_vault := public.secret_vault_available();
  if v_vault then
    if left(v_ref, 6) <> 'vault:' then
      raise exception 'VALIDATION_FAILED: this database keeps credentials in Vault';
    end if;
    v_prefix := 'app_secret:promote.' || v_platform || ':' || p_owner_id::text || ':';
    begin
      execute 'select s.name from vault.secrets s where s.id = $1' into v_name using substr(v_ref, 7)::uuid;
    exception when insufficient_privilege or undefined_column then
      raise exception 'CONFIGURATION_MISSING: Vault is installed but this database role cannot read it';
    end;
    if v_name is null or left(v_name, length(v_prefix)) <> v_prefix then
      raise exception 'NOT_FOUND: that credential is not this person''s';
    end if;
  elsif left(v_ref, 7) <> 'aesgcm:' then
    raise exception 'VALIDATION_FAILED: this database has no Vault, so the server''s encrypted store holds credentials';
  end if;

  if exists (select 1 from public.promotion_channel_connections c where c.secret_ref = v_ref) then
    raise exception 'CONFLICT: that credential is already attached to a connection';
  end if;
  if exists (select 1 from public.promotion_channel_connections c
              where c.owner_id = p_owner_id and c.platform = v_platform and c.status = 'active'
                and lower(c.target) = lower(v_target)) then
    raise exception 'CONFLICT: that channel is already connected';
  end if;

  -- The link-only twin in "Your own channels", reused when it exists. At
  -- 228's fifty-channel cap the connection still works, unattributed.
  if v_link is not null then
    select mc.id into v_mine
      from public.promotion_my_channels mc
     where mc.owner_id = p_owner_id and lower(mc.url) = lower(v_link);
    if v_mine is null then
      begin
        insert into public.promotion_my_channels (owner_id, label, url, kind, vertical_tags, languages)
        values (p_owner_id, v_label, v_link, 'telegram', '{}', '{}')
        returning id into v_mine;
      exception when others then
        if sqlerrm not like 'CAPACITY_REACHED%' then raise; end if;
        v_mine := null;
      end;
    end if;
  end if;

  insert into public.promotion_channel_connections
    (owner_id, platform, label, target, target_title, account_name, my_channel_id, secret_ref, status)
  values
    (p_owner_id, v_platform, v_label, v_target, v_title, v_account, v_mine, v_ref, 'active')
  returning id into v_id;

  select coalesce(p.active_role, 'learner') into v_role from public.profiles p where p.id = p_owner_id;
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (p_owner_id,
          case when v_role in ('learner','mentor','admin') then v_role else 'learner' end,
          'promotion.connection_created', 'promotion_connection', v_id::text,
          jsonb_build_object('platform', v_platform, 'target', v_target, 'label', v_label,
                             'account_name', v_account, 'my_channel_id', v_mine,
                             'secret_store', case when v_vault then 'vault' else 'server_encrypted' end));

  return public.promote_connection_json(v_id, null);
end;
$$;

-- ⚠️  NOT GATED ON EITHER FLAG, deliberately: a switch must never trap a
--     credential. Returns the reference it cleared so the server can delete
--     the secret from its store; on Vault it is also erased right here.
create or replace function public.promote_disconnect_channel(p_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_row     public.promotion_channel_connections%rowtype;
  v_prev    text;
  v_erased  boolean := false;
  v_role    text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_row
    from public.promotion_channel_connections c
   where c.id = p_id and c.owner_id = v_uid
   for update;
  if not found then
    raise exception 'NOT_FOUND: that is not one of your connections';
  end if;
  if v_row.status = 'disconnected' then
    return json_build_object('id', v_row.id, 'status', 'disconnected', 'changed', false,
                             'secret_cleared', true, 'previous_secret_ref', null);
  end if;

  v_prev := v_row.secret_ref;
  update public.promotion_channel_connections c
     set status = 'disconnected', secret_ref = null, disconnected_at = now()
   where c.id = v_row.id;

  if v_prev like 'vault:%' then
    v_erased := public.secret_vault_erase(substr(v_prev, 7)::uuid);
  end if;

  select coalesce(p.active_role, 'learner') into v_role from public.profiles p where p.id = v_uid;
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid,
          case when v_role in ('learner','mentor','admin') then v_role else 'learner' end,
          'promotion.connection_removed', 'promotion_connection', v_row.id::text,
          jsonb_build_object('platform', v_row.platform, 'target', v_row.target,
                             'previous_status', v_row.status, 'secret_cleared', true,
                             'erased_in_vault', v_erased));

  return json_build_object('id', v_row.id, 'status', 'disconnected', 'changed', true,
                           'secret_cleared', true, 'previous_secret_ref', v_prev);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  SHARING — begin (the organiser), then the server sends and finishes
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_share_begin(
  p_connection_id   uuid,
  p_campaign_id     uuid,
  p_idempotency_key uuid
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_conn     public.promotion_channel_connections%rowtype;
  v_campaign public.campaigns%rowtype;
  v_existing public.promotion_connection_shares%rowtype;
  v_count    int;
  v_share    uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.promote_connections_on_for(v_uid) then raise exception 'FEATURE_DISABLED'; end if;
  if p_idempotency_key is null then
    raise exception 'VALIDATION_FAILED: a share needs an idempotency key';
  end if;

  select * into v_conn
    from public.promotion_channel_connections c
   where c.id = p_connection_id and c.owner_id = v_uid;
  if not found then
    raise exception 'NOT_FOUND: that is not one of your connections';
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found then raise exception 'NOT_FOUND: no such pool'; end if;
  if not public.promote_is_organizer(p_campaign_id) then
    raise exception 'FORBIDDEN: only this pool''s organiser shares it';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('promote:share:' || v_uid::text, 0));

  -- The same key is the same share, whatever has happened since.
  select * into v_existing
    from public.promotion_connection_shares s
   where s.owner_id = v_uid and s.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.connection_id <> v_conn.id or v_existing.campaign_id <> p_campaign_id then
      raise exception 'CONFLICT: that key was already used for a different share';
    end if;
    return public.promote_share_json(v_existing.id, false);
  end if;

  if v_conn.status <> 'active' then
    raise exception 'CONFLICT: that channel is not connected; connect it again first';
  end if;
  if v_campaign.status in ('expired','cancelled') then
    raise exception 'CONFLICT: this pool is closed, so there is nothing to share';
  end if;

  -- A second click while the first is still sending is the first click.
  select * into v_existing
    from public.promotion_connection_shares s
   where s.connection_id = v_conn.id and s.campaign_id = p_campaign_id
     and s.status = 'pending' and s.created_at > now() - interval '2 minutes'
   order by s.created_at desc
   limit 1;
  if found then
    return public.promote_share_json(v_existing.id, false);
  end if;

  select count(*) into v_count
    from public.promotion_connection_shares s
   where s.connection_id = v_conn.id and s.created_at > now() - interval '1 hour';
  if v_count >= 5 then
    raise exception 'RATE_LIMITED: at most 5 posts an hour to one channel';
  end if;
  select count(*) into v_count
    from public.promotion_connection_shares s
   where s.owner_id = v_uid and s.created_at > now() - interval '1 hour';
  if v_count >= 30 then
    raise exception 'RATE_LIMITED: at most 30 posts an hour across your channels';
  end if;

  insert into public.promotion_connection_shares (connection_id, campaign_id, owner_id, idempotency_key)
  values (v_conn.id, p_campaign_id, v_uid, p_idempotency_key)
  returning id into v_share;

  return public.promote_share_json(v_share, true);
end;
$$;

-- ⚠️  SERVER ONLY. The reference for a share that is still waiting to be
--     sent, through a connection that is still active — and nothing else.
create or replace function public.promote_share_secret_ref(p_share_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_row record;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'FORBIDDEN: only the server reads a credential reference';
  end if;
  select s.id, s.status, c.owner_id, c.platform, c.target, c.secret_ref, c.status as conn_status
    into v_row
    from public.promotion_connection_shares s
    join public.promotion_channel_connections c on c.id = s.connection_id
   where s.id = p_share_id;
  if not found then
    raise exception 'NOT_FOUND: no such share';
  end if;
  if v_row.status <> 'pending' or v_row.conn_status <> 'active' or v_row.secret_ref is null then
    raise exception 'CONFLICT: that share is not waiting to be sent';
  end if;
  return json_build_object('secret_ref', v_row.secret_ref, 'owner_id', v_row.owner_id,
                           'platform', v_row.platform, 'target', v_row.target,
                           'purpose', 'promote.' || v_row.platform);
end;
$$;

-- ⚠️  SERVER ONLY. Records what the platform answered. Idempotent: a share
--     that already finished is returned as it is. A credential the platform
--     REJECTED is cleared at once — the connection then needs reconnecting.
create or replace function public.promote_share_finish(
  p_share_id    uuid,
  p_ok          boolean,
  p_message_ref text default null,
  p_error_code  text default null,
  p_dry_run     boolean default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_share  public.promotion_connection_shares%rowtype;
  v_conn   public.promotion_channel_connections%rowtype;
  v_msg    text := nullif(btrim(coalesce(p_message_ref, '')), '');
  v_err    text := nullif(upper(btrim(coalesce(p_error_code, ''))), '');
  v_prev   text;
  v_role   text;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'FORBIDDEN: only the server records what was posted';
  end if;
  if p_ok is null then
    raise exception 'VALIDATION_FAILED: say whether the post went out';
  end if;
  if v_msg is not null and v_msg !~ '^[A-Za-z0-9_.:-]{1,64}$' then
    raise exception 'VALIDATION_FAILED: unexpected message reference';
  end if;
  if v_err is not null and v_err !~ '^[A-Z][A-Z0-9_]{2,40}$' then
    raise exception 'VALIDATION_FAILED: unexpected error code';
  end if;
  if p_ok and v_err is not null then
    raise exception 'VALIDATION_FAILED: a post that went out has no error';
  end if;

  select * into v_share from public.promotion_connection_shares s where s.id = p_share_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such share';
  end if;
  if v_share.status <> 'pending' then
    return json_build_object('share', public.promote_share_json(v_share.id, false), 'previous_secret_ref', null);
  end if;

  update public.promotion_connection_shares s
     set status      = case when p_ok then 'sent' else 'failed' end,
         message_ref = case when p_ok then v_msg end,
         error_code  = case when p_ok then null else coalesce(v_err, 'SEND_FAILED') end,
         dry_run     = p_dry_run,
         finished_at = now()
   where s.id = v_share.id;

  select * into v_conn from public.promotion_channel_connections c where c.id = v_share.connection_id for update;
  if p_ok then
    update public.promotion_channel_connections c
       set last_shared_at = now(), last_error_code = null
     where c.id = v_conn.id;
  elsif v_err = 'TOKEN_REJECTED' and v_conn.status = 'active' then
    v_prev := v_conn.secret_ref;
    update public.promotion_channel_connections c
       set status = 'needs_reconnect', secret_ref = null, last_error_code = v_err
     where c.id = v_conn.id;
    if v_prev like 'vault:%' then
      perform public.secret_vault_erase(substr(v_prev, 7)::uuid);
    end if;
  else
    update public.promotion_channel_connections c
       set last_error_code = coalesce(v_err, 'SEND_FAILED')
     where c.id = v_conn.id;
  end if;

  select coalesce(p.active_role, 'learner') into v_role from public.profiles p where p.id = v_share.owner_id;
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_share.owner_id,
          case when v_role in ('learner','mentor','admin') then v_role else 'learner' end,
          case when p_ok then 'promotion.connection_shared' else 'promotion.connection_share_failed' end,
          'promotion_connection', v_conn.id::text,
          jsonb_build_object('share_id', v_share.id, 'campaign_id', v_share.campaign_id,
                             'platform', v_conn.platform, 'target', v_conn.target,
                             'dry_run', p_dry_run, 'message_ref', case when p_ok then v_msg end,
                             'error_code', case when p_ok then null else coalesce(v_err, 'SEND_FAILED') end,
                             'credential_cleared', v_prev is not null));

  return json_build_object('share', public.promote_share_json(v_share.id, false), 'previous_secret_ref', v_prev);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  STAFF: THE COPY. `platform` scope, every change audited.
--
--  Not gated on the flag, like 228's catalog: the words have to be right
--  BEFORE organisers are switched on. The scope check sits inside the
--  statements (214's pattern) so the function sweep compiles every one.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_admin_connection_platforms()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_allowed boolean := public.has_scope('platform');
  v_rows    json;
begin
  select coalesce(json_agg(json_build_object(
           'platform', p.platform, 'label', p.label, 'description', p.description,
           'credential_label', p.credential_label, 'target_label', p.target_label,
           'help_text', p.help_text, 'share_templates', p.share_templates,
           'updated_at', p.updated_at, 'updated_by_name', u.full_name)
         order by case p.platform when 'telegram' then 0 else 1 end, p.platform), '[]'::json)
    into v_rows
    from public.promotion_connection_platforms p
    left join public.profiles u on u.id = p.updated_by
   where v_allowed;

  if not v_allowed then perform public.require_scope('platform'); end if;
  return json_build_object('platforms', v_rows);
end;
$$;

create or replace function public.promote_admin_save_connection_platform(
  p_platform         text,
  p_label            text,
  p_description      text,
  p_credential_label text,
  p_target_label     text,
  p_help_text        text,
  p_share_templates  jsonb,
  p_reason           text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_allowed   boolean := public.has_scope('platform');
  v_platform  text := lower(btrim(coalesce(p_platform, '')));
  v_label     text := btrim(coalesce(p_label, ''));
  v_desc      text := btrim(coalesce(p_description, ''));
  v_cred      text := btrim(coalesce(p_credential_label, ''));
  v_target    text := btrim(coalesce(p_target_label, ''));
  v_help      text := coalesce(p_help_text, '');
  v_templates jsonb := coalesce(p_share_templates, '{}'::jsonb);
  v_reason    text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before    public.promotion_connection_platforms%rowtype;
  v_entry     record;
  v_hit       text;
begin
  if v_platform not in ('telegram','whatsapp_business','facebook_page','instagram','x','linkedin') then
    raise exception 'VALIDATION_FAILED: unknown platform';
  end if;
  if length(v_label) not between 2 and 60 or length(v_cred) not between 2 and 60
     or length(v_target) not between 2 and 60 then
    raise exception 'VALIDATION_FAILED: names are between 2 and 60 characters';
  end if;
  if length(v_desc) not between 2 and 600 then
    raise exception 'VALIDATION_FAILED: a description is between 2 and 600 characters';
  end if;
  if length(v_help) > 2000 then
    raise exception 'VALIDATION_FAILED: help text is at most 2000 characters';
  end if;
  if not public.promote_templates_ok(v_templates) then
    raise exception 'VALIDATION_FAILED: posts are {"<language>": "<text>"} with at most 2000 characters each';
  end if;
  for v_entry in select e.key, e.value #>> '{}' as body from jsonb_each(v_templates) e loop
    if v_entry.body !~ '\{\{\s*url\s*\}\}' then
      raise exception 'VALIDATION_FAILED: every post version needs {{url}}';
    end if;
  end loop;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why the copy is changing';
  end if;
  if length(v_reason) > 300 then
    raise exception 'VALIDATION_FAILED: a reason is at most 300 characters';
  end if;

  select * into v_before from public.promotion_connection_platforms p where p.platform = v_platform;

  update public.promotion_connection_platforms p
     set label = v_label, description = v_desc, credential_label = v_cred, target_label = v_target,
         help_text = v_help, share_templates = v_templates, updated_by = v_uid, updated_at = now()
   where p.platform = v_platform and v_allowed
  returning p.platform into v_hit;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  select v_uid, 'admin', 'promotion.connection_copy_updated', 'promotion_connection_platform', v_platform, v_reason,
         jsonb_build_object(
           'changed', to_jsonb(array_remove(array[
             case when v_before.label is distinct from v_label then 'label' end,
             case when v_before.description is distinct from v_desc then 'description' end,
             case when v_before.credential_label is distinct from v_cred then 'credential_label' end,
             case when v_before.target_label is distinct from v_target then 'target_label' end,
             case when v_before.help_text is distinct from v_help then 'help_text' end,
             case when v_before.share_templates is distinct from v_templates then 'share_templates' end
           ], null)),
           'before', jsonb_build_object('label', v_before.label, 'description', v_before.description,
                                        'share_templates', v_before.share_templates),
           'after', jsonb_build_object('label', v_label, 'description', v_desc,
                                       'share_templates', v_templates))
   where v_allowed and v_hit is not null;

  if not v_allowed then perform public.require_scope('platform'); end if;
  if v_hit is null then raise exception 'NOT_FOUND: no such platform'; end if;

  return (select json_build_object('platform', p.platform, 'label', p.label, 'description', p.description,
                                   'credential_label', p.credential_label, 'target_label', p.target_label,
                                   'help_text', p.help_text, 'share_templates', p.share_templates,
                                   'updated_at', p.updated_at)
            from public.promotion_connection_platforms p where p.platform = v_platform);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS
--
--  ⚠️  `revoke ... from public` IS NOT ENOUGH ON SUPABASE (225): default
--      privileges grant EXECUTE to `anon` and `authenticated` directly, so
--      every revoke names them.
-- ═══════════════════════════════════════════════════════════════════════

-- Trigger body: not callable directly anyway; hygiene, as in 206.
revoke all on function public.promote_connection_cap() from public, anon, authenticated;

-- Internal composition only: reached through the definer functions above,
-- which run as their owner.
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'secret_vault_available()',
    'secret_vault_erase(uuid)',
    'promote_connections_on_for(uuid)',
    'promote_connection_json(uuid,uuid)',
    'promote_share_json(uuid,boolean)',
    'promote_connection_platforms_json()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to service_role', sig);
  end loop;
end $$;

-- Signed in. Ownership, the organiser rule and both flags are in the body.
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'promote_connections_board(uuid)',
    'promote_disconnect_channel(uuid)',
    'promote_share_begin(uuid,uuid,uuid)',
    'promote_admin_connection_platforms()',
    'promote_admin_save_connection_platform(text,text,text,text,text,text,jsonb,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', sig);
    execute format('grant execute on function public.%s to authenticated, service_role', sig);
  end loop;
end $$;

-- The server only.
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'secret_vault_put(uuid,text,text)',
    'secret_vault_reveal(text,uuid,text)',
    'secret_vault_destroy(text)',
    'promote_connect_channel(uuid,text,text,text,text,text,text,text)',
    'promote_share_secret_ref(uuid)',
    'promote_share_finish(uuid,boolean,text,text,boolean)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to service_role', sig);
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE FLAG — ships OFF the documented way
--
--  ⚠️  `rollout = 'none'` IS THE OFF SWITCH; `enabled` is derived by
--      `sync_flag_rollout` (125). All three audiences explicit `false`,
--      because NULL inherits the master.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enablePromoteChannelConnections',
  'Connect your own channel to share a pool',
  'Let a pool''s organiser connect a channel they run with their own credential (Telegram: a bot token) and post the pool''s announcement there. The credential is checked with the platform, kept in Supabase Vault or the server''s encrypted store, never shown again, and deleted on disconnect. Needs Promote on. Other platforms are listed as not available yet.',
  'growth', 'high', 'beta',
  'none', false, false, false,
  false, true, 'enablePromoteChannels'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = false,
  mentor_enabled = false,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  parent_key = 'enablePromoteChannels',
  rollout = 'none';

-- ═══════════════════════════════════════════════════════════════════════
--  ASSERTED IN THE CHAIN: the grants, and that no column can hold a token.
--
--  Run BEFORE the PGlite harness's blanket re-grant, so this is the one
--  place a revoke can be checked locally; on a real project it checks the
--  real ACL (225's lesson).
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_sig  text;
  v_cols text;
  v_n    int;
begin
  foreach v_sig in array array[
    'public.promote_connections_board(uuid)',
    'public.promote_disconnect_channel(uuid)',
    'public.promote_share_begin(uuid,uuid,uuid)',
    'public.promote_admin_connection_platforms()',
    'public.promote_admin_save_connection_platform(text,text,text,text,text,text,jsonb,text)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute') then
      raise exception '237: % is executable signed out', v_sig;
    end if;
    if not has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '237: % is not executable by a signed-in user', v_sig;
    end if;
  end loop;

  foreach v_sig in array array[
    'public.secret_vault_put(uuid,text,text)',
    'public.secret_vault_reveal(text,uuid,text)',
    'public.secret_vault_destroy(text)',
    'public.promote_connect_channel(uuid,text,text,text,text,text,text,text)',
    'public.promote_share_secret_ref(uuid)',
    'public.promote_share_finish(uuid,boolean,text,text,boolean)',
    'public.secret_vault_available()',
    'public.secret_vault_erase(uuid)',
    'public.promote_connections_on_for(uuid)',
    'public.promote_connection_json(uuid,uuid)',
    'public.promote_share_json(uuid,boolean)',
    'public.promote_connection_platforms_json()'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute')
       or has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '237: % must be callable by the server only', v_sig;
    end if;
    if not has_function_privilege('service_role', v_sig, 'execute') then
      raise exception '237: the server cannot call %', v_sig;
    end if;
  end loop;

  -- No column is named for a credential or a person's contact details.
  select string_agg(c.table_name || '.' || c.column_name, ', ') into v_cols
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name in ('promotion_connection_platforms', 'promotion_channel_connections',
                          'promotion_connection_shares')
     and c.column_name ~ '(password|token|cookie|credential|api_key|phone|email|ip_addr|user_agent|member)'
     and c.column_name <> 'credential_label';
  if v_cols is not null then
    raise exception '237: a connection table carries a column it must not: %', v_cols;
  end if;

  -- Exactly one column in all of Promote points at a secret...
  select count(*) into v_n
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name like 'promotion\_%' and c.column_name ~ 'secret';
  if v_n <> 1 then
    raise exception '237: expected exactly one secret reference column in Promote, found %', v_n;
  end if;
  -- ...it is constrained to an opaque reference...
  if not exists (
    select 1 from pg_constraint k
     where k.conrelid = 'public.promotion_channel_connections'::regclass
       and k.contype = 'c'
       and pg_get_constraintdef(k.oid) like '%secret_ref%(vault|aesgcm)%'
  ) then
    raise exception '237: secret_ref is not constrained to an opaque reference';
  end if;
  -- ...and no session can read it or write any of these tables.
  if has_column_privilege('anon', 'public.promotion_channel_connections', 'secret_ref', 'select')
     or has_column_privilege('authenticated', 'public.promotion_channel_connections', 'secret_ref', 'select') then
    raise exception '237: a session can read the credential reference';
  end if;
  foreach v_sig in array array['public.promotion_channel_connections', 'public.promotion_connection_shares',
                                'public.promotion_connection_platforms'] loop
    if has_table_privilege('authenticated', v_sig, 'insert') or has_table_privilege('authenticated', v_sig, 'update')
       or has_table_privilege('authenticated', v_sig, 'delete') or has_table_privilege('anon', v_sig, 'select') then
      raise exception '237: a session can write % or read it signed out', v_sig;
    end if;
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. APPLYING IS NOT RUNNING.
--
--  One block, one savepoint, one rollback (214's lesson). It builds a
--  disposable organiser and a stranger, two pools, switches both flags on,
--  and drives every function end to end as the server, the organiser and
--  the stranger — connect, refuse a second identical connect, refuse every
--  unavailable platform, refuse a token in a text column (in the function
--  AND in the table), share, replay the same key, click twice while
--  sending, refuse somebody else's pool, finish, refuse a sixth post in an
--  hour, clear a credential the platform rejected, disconnect, stay
--  disconnected, refuse everything with either flag off — then rolls it
--  all back.
--
--  ON SUPABASE it also round-trips a real secret through Vault: put,
--  reveal as the owner, refuse to reveal for anybody else, erase on
--  disconnect. Without Vault (PGlite) the same path runs on an
--  `aesgcm:` reference and the Vault functions must say CONFIGURATION_MISSING.
--
--  The credential used is built at run time, so no credential-shaped
--  literal sits in this file for a scanner to trip over.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_org          uuid := gen_random_uuid();
  v_other        uuid := gen_random_uuid();
  v_vertical     text;
  v_pool         uuid;
  v_their_pool   uuid;
  v_vault        boolean := public.secret_vault_available();
  v_token        text := '7000000001:' || repeat('Q', 35);
  v_ref          text;
  v_ref2         text;
  v_conn         uuid;
  v_conn2        uuid;
  v_res          json;
  v_share        uuid;
  v_key          uuid := gen_random_uuid();
  v_stage        text := 'arrange';
  v_vault_before int := 0;
  v_vault_after  int := 0;
  v_platform     text;
  i              int;
begin
  if v_vault then
    execute 'select count(*) from vault.secrets s where left(s.name, 11) = ''app_secret:''' into v_vault_before;
  end if;

  begin
    -- ── Arrange ──────────────────────────────────────────────────────
    select v.key into v_vertical from public.verticals v where v.enabled order by v.key limit 1;
    if v_vertical is null then
      raise exception 'promote-connections-probe-skip: no enabled track to hang a pool from';
    end if;

    insert into auth.users (id) values (v_org), (v_other);
    insert into public.profiles (id, full_name) values
      (v_org, 'Connections probe organiser'), (v_other, 'Connections probe stranger')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status) values
      (v_org, 'learner', 'active'), (v_other, 'learner', 'active')
      on conflict (user_id, role) do nothing;

    insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
    values (v_org, 'Connections migration probe pool', v_vertical, 0, 0, now() + interval '30 days')
    returning id into v_pool;
    insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
    values (v_other, 'Somebody else''s probe pool', v_vertical, 0, 0, now() + interval '30 days')
    returning id into v_their_pool;

    update public.feature_flags
       set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = true
     where key in ('enablePromoteChannels', 'enablePromoteChannelConnections');

    v_stage := 'act';

    -- ── The server stores the credential and connects ───────────────
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    if v_vault then
      v_ref := public.secret_vault_put(v_org, 'promote.telegram', v_token);
      if public.secret_vault_reveal(v_ref, v_org, 'promote.telegram') is distinct from v_token then
        raise exception '237: Vault did not give back what it was given';
      end if;
      begin
        perform public.secret_vault_reveal(v_ref, v_other, 'promote.telegram');
        raise exception '237: a credential was revealed for somebody it does not belong to';
      exception when others then
        if sqlerrm not like 'NOT_FOUND%' then raise; end if;
      end;
    else
      v_ref := 'aesgcm:' || gen_random_uuid()::text;
      begin
        perform public.secret_vault_put(v_org, 'promote.telegram', v_token);
        raise exception '237: secret_vault_put must refuse on a database without Vault';
      exception when others then
        if sqlerrm not like 'CONFIGURATION_MISSING%' then raise; end if;
      end;
    end if;

    v_res := public.promote_connect_channel(v_org, 'telegram', 'Probe channel', '@probe_conn_channel',
                                            'Probe channel', 'probe_conn_bot',
                                            'https://t.me/probe_conn_channel', v_ref);
    v_conn := (v_res->>'id')::uuid;
    if v_res->>'status' <> 'active' or v_res->>'my_channel_ref' is null then
      raise exception '237: connect did not return an active, attributed connection: %', v_res;
    end if;
    if strpos(v_res::text, v_ref) > 0 or strpos(v_res::text, 'secret') > 0 then
      raise exception '237: connect returned the credential reference';
    end if;

    begin
      perform public.promote_connect_channel(v_org, 'telegram', 'Again', '@PROBE_conn_channel',
                                             null, null, null, v_ref);
      raise exception '237: the same credential was attached twice';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    foreach v_platform in array array['whatsapp_business', 'facebook_page', 'instagram', 'x', 'linkedin'] loop
      begin
        perform public.promote_connect_channel(v_org, v_platform, 'Probe page', '@probe_page_conn',
                                               null, null, null, 'aesgcm:' || gen_random_uuid()::text);
        raise exception '237: % was connected although it is not available', v_platform;
      exception when others then
        if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
      end;
    end loop;

    begin
      perform public.promote_connect_channel(v_org, 'telegram', v_token, '@probe_conn_named',
                                             null, null, null, 'aesgcm:' || gen_random_uuid()::text);
      raise exception '237: a credential-shaped name was accepted';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;
    begin
      insert into public.promotion_channel_connections (owner_id, platform, label, target, secret_ref, status)
      values (v_org, 'telegram', 'Raw insert', '@probe_raw_insert', v_token, 'active');
      raise exception '237: the secret_ref column accepted a credential';
    exception when check_violation then
      null;
    end;
    begin
      insert into public.promotion_channel_connections (owner_id, platform, label, target, secret_ref, status)
      values (v_org, 'telegram', v_token, '@probe_raw_label', 'aesgcm:' || gen_random_uuid()::text, 'active');
      raise exception '237: the label column accepted a credential';
    exception when check_violation then
      null;
    end;

    -- ── The organiser ────────────────────────────────────────────────
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);

    v_res := public.promote_connections_board(v_pool);
    if json_array_length(v_res->'connections') <> 1 or json_array_length(v_res->'platforms') <> 6 then
      raise exception '237: the organiser must see their one connection and six platforms, got %', v_res;
    end if;
    if strpos(v_res::text, v_ref) > 0 or strpos(v_res::text, v_token) > 0 then
      raise exception '237: the board carries the credential or its reference';
    end if;

    -- The server-only functions refuse a session.
    begin
      perform public.secret_vault_put(v_org, 'promote.telegram', 'x');
      raise exception '237: a session stored a credential';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.promote_connect_channel(v_org, 'telegram', 'Mine', '@probe_conn_mine', null, null, null, v_ref);
      raise exception '237: a session connected a channel';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.promote_share_secret_ref(gen_random_uuid());
      raise exception '237: a session read a credential reference';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.promote_share_finish(gen_random_uuid(), true, '1', null, true);
      raise exception '237: a session recorded a post';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    v_res := public.promote_share_begin(v_conn, v_pool, v_key);
    v_share := (v_res->>'share_id')::uuid;
    if (v_res->>'created')::boolean is not true or v_res->>'status' <> 'pending'
       or v_res->'connection'->>'my_channel_ref' is null or v_res->'templates'->>'en' is null then
      raise exception '237: the first share must start pending with the platform''s post, got %', v_res;
    end if;
    v_res := public.promote_share_begin(v_conn, v_pool, v_key);
    if (v_res->>'created')::boolean or (v_res->>'share_id')::uuid <> v_share then
      raise exception '237: the same key made a second share';
    end if;
    v_res := public.promote_share_begin(v_conn, v_pool, gen_random_uuid());
    if (v_res->>'created')::boolean or (v_res->>'share_id')::uuid <> v_share then
      raise exception '237: a second click while the first was sending made a second share';
    end if;
    begin
      perform public.promote_share_begin(v_conn, v_their_pool, gen_random_uuid());
      raise exception '237: a pool the organiser does not run was shared';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    -- ── The server sends, and records it ────────────────────────────
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    v_res := public.promote_share_secret_ref(v_share);
    if v_res->>'secret_ref' <> v_ref or (v_res->>'owner_id')::uuid <> v_org then
      raise exception '237: the share pointed at the wrong credential';
    end if;
    if v_vault and public.secret_vault_reveal(v_res->>'secret_ref', v_org, v_res->>'purpose') is distinct from v_token then
      raise exception '237: the share''s credential did not reveal for its owner';
    end if;
    v_res := public.promote_share_finish(v_share, true, '42', null, true);
    if v_res->'share'->>'status' <> 'sent' then
      raise exception '237: a post that went out was not recorded as sent';
    end if;
    v_res := public.promote_share_finish(v_share, false, null, 'SEND_FAILED', true);
    if v_res->'share'->>'status' <> 'sent' then
      raise exception '237: a finished share was rewritten';
    end if;
    begin
      perform public.promote_share_secret_ref(v_share);
      raise exception '237: a finished share still handed out its credential reference';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    -- ── Five posts an hour to one channel, and no sixth ─────────────
    for i in 1..4 loop
      perform set_config('request.jwt.claim.sub', v_org::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);
      v_res := public.promote_share_begin(v_conn, v_pool, gen_random_uuid());
      perform set_config('request.jwt.claim.sub', '', true);
      perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
      perform public.promote_share_finish((v_res->>'share_id')::uuid, true, (100 + i)::text, null, true);
    end loop;
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);
    begin
      perform public.promote_share_begin(v_conn, v_pool, gen_random_uuid());
      raise exception '237: a sixth post in an hour was allowed';
    exception when others then
      if sqlerrm not like 'RATE_LIMITED%' then raise; end if;
    end;

    -- ── A stranger sees nothing and changes nothing ─────────────────
    perform set_config('request.jwt.claim.sub', v_other::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_other::text, 'role', 'authenticated')::text, true);
    v_res := public.promote_connections_board(null);
    if json_array_length(v_res->'connections') <> 0 then
      raise exception '237: a stranger saw somebody else''s connection';
    end if;
    begin
      perform public.promote_share_begin(v_conn, v_their_pool, gen_random_uuid());
      raise exception '237: a stranger shared through somebody else''s connection';
    exception when others then
      if sqlerrm not like 'NOT_FOUND%' then raise; end if;
    end;
    begin
      perform public.promote_disconnect_channel(v_conn);
      raise exception '237: a stranger disconnected somebody else''s channel';
    exception when others then
      if sqlerrm not like 'NOT_FOUND%' then raise; end if;
    end;

    -- ── The platform rejects a credential: it is cleared at once ────
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    if v_vault then
      v_ref2 := public.secret_vault_put(v_org, 'promote.telegram', v_token || 'B');
    else
      v_ref2 := 'aesgcm:' || gen_random_uuid()::text;
    end if;
    v_res := public.promote_connect_channel(v_org, 'telegram', 'Second probe channel', '-1001234567890',
                                            'Second', 'probe_conn_bot', 'https://t.me/c/1234567890', v_ref2);
    v_conn2 := (v_res->>'id')::uuid;
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);
    v_res := public.promote_share_begin(v_conn2, v_pool, gen_random_uuid());
    v_share := (v_res->>'share_id')::uuid;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    v_res := public.promote_share_finish(v_share, false, null, 'TOKEN_REJECTED', true);
    if v_res->>'previous_secret_ref' is distinct from v_ref2 then
      raise exception '237: a rejected credential was not handed back for deletion';
    end if;
    if exists (select 1 from public.promotion_channel_connections c
                where c.id = v_conn2 and (c.status <> 'needs_reconnect' or c.secret_ref is not null)) then
      raise exception '237: a rejected credential was kept';
    end if;
    if v_vault then
      begin
        perform public.secret_vault_reveal(v_ref2, v_org, 'promote.telegram');
        raise exception '237: a rejected credential is still in Vault';
      exception when others then
        if sqlerrm not like 'NOT_FOUND%' then raise; end if;
      end;
    end if;
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);
    begin
      perform public.promote_share_begin(v_conn2, v_pool, gen_random_uuid());
      raise exception '237: a connection whose credential was rejected could still post';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    -- ── Disconnect: the credential is cleared and nothing can post ──
    v_res := public.promote_disconnect_channel(v_conn);
    if v_res->>'status' <> 'disconnected' or v_res->>'previous_secret_ref' is distinct from v_ref then
      raise exception '237: disconnect did not clear the credential, got %', v_res;
    end if;
    if exists (select 1 from public.promotion_channel_connections c where c.id = v_conn and c.secret_ref is not null) then
      raise exception '237: a disconnected channel still points at a credential';
    end if;
    v_res := public.promote_disconnect_channel(v_conn);
    if (v_res->>'changed')::boolean then
      raise exception '237: disconnecting twice changed something';
    end if;
    begin
      perform public.promote_share_begin(v_conn, v_pool, gen_random_uuid());
      raise exception '237: a disconnected channel could still post';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;
    if v_vault then
      perform set_config('request.jwt.claim.sub', '', true);
      perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
      begin
        perform public.secret_vault_reveal(v_ref, v_org, 'promote.telegram');
        raise exception '237: a disconnected credential is still in Vault';
      exception when others then
        if sqlerrm not like 'NOT_FOUND%' then raise; end if;
      end;
    end if;

    -- ── Audited, and no audit row carries the credential ────────────
    if (select count(*) from public.audit_log a
         where a.actor_id = v_org and a.action like 'promotion.connection%') <> 9 then
      raise exception '237: expected 9 connection audit rows (2 connected, 5 shared, 1 failed, 1 removed)';
    end if;
    if exists (select 1 from public.audit_log a
                where a.actor_id = v_org
                  and (strpos(a.metadata::text, v_token) > 0 or strpos(a.metadata::text, v_ref) > 0)) then
      raise exception '237: an audit row carries the credential or its reference';
    end if;

    -- ── Either switch off: everything but disconnect refuses ────────
    update public.feature_flags set rollout = 'none' where key = 'enablePromoteChannelConnections';
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);
    begin
      perform public.promote_connections_board(null);
      raise exception '237: the board answered with connections switched off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;
    begin
      perform public.promote_share_begin(v_conn2, v_pool, gen_random_uuid());
      raise exception '237: a share began with connections switched off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    begin
      perform public.promote_connect_channel(v_org, 'telegram', 'Late', '@probe_conn_late', null, null, null,
                                             'aesgcm:' || gen_random_uuid()::text);
      raise exception '237: a channel was connected with connections switched off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;
    update public.feature_flags set rollout = 'all' where key = 'enablePromoteChannelConnections';
    update public.feature_flags set rollout = 'none' where key = 'enablePromoteChannels';
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);
    begin
      perform public.promote_connections_board(null);
      raise exception '237: the board answered with Promote itself switched off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;
    v_res := public.promote_disconnect_channel(v_conn2);
    if v_res->>'status' <> 'disconnected' then
      raise exception '237: a credential could not be removed with the feature switched off';
    end if;

    raise exception 'promote-connections-probe-rollback';
  exception when others then
    if sqlerrm like 'promote-connections-probe-rollback%' then
      raise notice '237: the connection path ran end to end (Vault: %) and was rolled back', v_vault;
    elsif v_stage = 'arrange' then
      raise notice '237: connection probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '237:%' then
      raise;
    else
      raise exception '237: the connection path is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  if v_vault then
    execute 'select count(*) from vault.secrets s where left(s.name, 11) = ''app_secret:''' into v_vault_after;
    if v_vault_after <> v_vault_before then
      raise exception '237: the probe left % Vault secret(s) behind', v_vault_after - v_vault_before;
    end if;
  end if;
end $$;

-- And the rollback really happened: the flag ships off and nothing was left.
do $$
declare
  v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enablePromoteChannelConnections';
  if not found then
    raise exception '237: enablePromoteChannelConnections was not created';
  end if;
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '237: enablePromoteChannelConnections must ship off (rollout=%, enabled=%)', v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not false or v_flag.mentor_enabled is not false
     or v_flag.anonymous_enabled is not false then
    raise exception '237: every audience must be explicitly off, not inherited';
  end if;
  if v_flag.parent_key is distinct from 'enablePromoteChannels' then
    raise exception '237: connections must sit under enablePromoteChannels';
  end if;
  if v_flag.is_connected is not true then
    raise exception '237: the flag must be marked connected - it has a runtime reader';
  end if;
  if exists (select 1 from public.promotion_channel_connections)
     or exists (select 1 from public.promotion_connection_shares) then
    raise exception '237: the probe left rows behind - the rollback did not take';
  end if;
  if (select count(*) from public.promotion_connection_platforms) <> 6 then
    raise exception '237: expected the six platform rows';
  end if;
end $$;
