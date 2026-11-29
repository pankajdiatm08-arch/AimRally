-- 294 — RECORDING DOWNLOAD COMMERCE (DORMANT BY DEFAULT)
--
-- A class payment buys a seat and carries class-specific attendance,
-- refunds, invoices and mentor-payout rules. A recording download is a
-- separate digital product. It must never be squeezed into `payment_orders`
-- just because both are paid for: doing so would accidentally grant a seat,
-- alter a class payout, or make a recording refund look like a no-show.
--
-- This migration intentionally ships a small, platform-owned pilot only.
-- It records a mentor's affirmative right-to-distribute statement, requires
-- an admin approval before a recording becomes sellable, and issues an
-- individual download grant only from a verified server-to-server capture.
-- It does NOT create creator revenue share, payout, tax or refund logic.
-- Those need their own reviewed product and settlement policy; a nullable
-- field or a fake "YouTube commission" button would be materially worse
-- than holding the capability dark.

-- ── Flag: a child of existing recording playback, OFF in every audience ───
insert into public.feature_flags (
  key, enabled, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableRecordingDownloads',
  false,
  'Paid offline recording downloads',
  'Let eligible attendees buy a personal offline copy of an admin-approved recording. The recording, price, rights statement, payment capture and download grant are each checked separately. Off hides offers and refuses new download issuance; it never changes ordinary attendee-only streaming.',
  'money', 'high', 'beta',
  'none', false, false, false,
  true, true, 'enableRecordings'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = excluded.learner_enabled,
  mentor_enabled = excluded.mentor_enabled,
  anonymous_enabled = excluded.anonymous_enabled,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

do $$
declare f public.feature_flags%rowtype;
begin
  select * into f from public.feature_flags where key = 'enableRecordingDownloads';
  if not found then raise exception '294: enableRecordingDownloads was not created'; end if;
  if f.enabled is not false or f.rollout <> 'none' then
    raise exception '294: recording downloads must ship off (enabled %, rollout %)', f.enabled, f.rollout;
  end if;
  if f.parent_key is distinct from 'enableRecordings'
     or f.category <> 'money' or f.risk_level <> 'high'
     or f.is_guardrail is not true or f.is_connected is not true then
    raise exception '294: recording-download flag metadata is not as declared';
  end if;
end;
$$;

-- ── Private commercial state ───────────────────────────────────────────────
-- No default price or licence exists. Turning the flag on alone can therefore
-- never turn an uploaded MP4 into a chargeable product.
create table public.recording_download_settings (
  id                    boolean primary key default true check (id),
  default_price_paise   integer check (default_price_paise between 100 and 5000000),
  default_license       text check (default_license is null or length(btrim(default_license)) between 3 and 120),
  updated_by            uuid references public.profiles(id),
  updated_at            timestamptz not null default now()
);

insert into public.recording_download_settings (id, default_price_paise, default_license)
values (true, null, null)
on conflict (id) do nothing;

comment on table public.recording_download_settings is
  '294. One platform-admin staging row. NULL price or licence means no offer can be approved. It stores no provider credentials and no creator commission.';

create table public.recording_download_offers (
  id                       uuid primary key default gen_random_uuid(),
  recording_id             uuid not null unique references public.session_recordings(id) on delete cascade,
  session_id               uuid not null references public.sessions(id) on delete cascade,
  mentor_id                uuid not null references public.profiles(id) on delete restrict,
  status                   text not null default 'draft'
                             check (status in ('draft', 'submitted', 'approved', 'paused', 'removed')),
  suggested_price_paise    integer check (suggested_price_paise is null or suggested_price_paise between 100 and 5000000),
  -- Immutable terms for a live offer. `suggested_*` is not a price a buyer
  -- can see or pay; it is merely a mentor's request to the reviewer.
  price_paise              integer check (price_paise is null or price_paise between 100 and 5000000),
  license_version          text check (license_version is null or length(btrim(license_version)) between 3 and 120),
  rights_confirmed_at      timestamptz,
  rights_confirmed_by      uuid references public.profiles(id),
  submitted_at             timestamptz,
  reviewed_at              timestamptz,
  reviewed_by              uuid references public.profiles(id),
  review_reason            text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  check ((rights_confirmed_at is null) = (rights_confirmed_by is null)),
  check (review_reason is null or length(btrim(review_reason)) between 3 and 500),
  check (
    status <> 'approved'
    or (price_paise is not null and license_version is not null
        and rights_confirmed_at is not null and reviewed_at is not null and reviewed_by is not null)
  )
);

create index recording_download_offers_mentor_status
  on public.recording_download_offers (mentor_id, status, updated_at desc);

comment on table public.recording_download_offers is
  '294. One opt-in commercial offer per published recording. The mentor affirms rights; a platform admin approves exact price/licence snapshots. Direct table access is denied.';

create table public.recording_download_orders (
  id                 uuid primary key default gen_random_uuid(),
  offer_id           uuid not null references public.recording_download_offers(id) on delete restrict,
  recording_id       uuid not null references public.session_recordings(id) on delete restrict,
  buyer_id           uuid not null references public.profiles(id) on delete restrict,
  amount_paise       integer not null check (amount_paise between 100 and 5000000),
  license_version    text not null check (length(btrim(license_version)) between 3 and 120),
  status             text not null default 'created'
                       check (status in ('created', 'captured', 'cancelled')),
  gateway            text,
  gateway_order_id   text unique check (gateway_order_id is null or length(btrim(gateway_order_id)) between 4 and 180),
  gateway_payment_id text unique check (gateway_payment_id is null or length(btrim(gateway_payment_id)) between 4 and 180),
  captured_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (buyer_id, recording_id),
  check ((status = 'captured') = (captured_at is not null))
);

create index recording_download_orders_gateway_lookup
  on public.recording_download_orders (gateway_order_id) where gateway_order_id is not null;
create index recording_download_orders_buyer
  on public.recording_download_orders (buyer_id, created_at desc);

comment on table public.recording_download_orders is
  '294. Standalone order ledger for a personal recording-download licence. It has no seat, class-refund, invoice or mentor-payout semantics.';

create table public.recording_download_grants (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null unique references public.recording_download_orders(id) on delete restrict,
  recording_id    uuid not null references public.session_recordings(id) on delete restrict,
  buyer_id        uuid not null references public.profiles(id) on delete restrict,
  granted_at      timestamptz not null default now(),
  revoked_at      timestamptz,
  revoked_by      uuid references public.profiles(id),
  revoke_reason   text,
  unique (buyer_id, recording_id),
  check ((revoked_at is null) = (revoked_by is null)),
  check (revoke_reason is null or length(btrim(revoke_reason)) between 3 and 500)
);

create index recording_download_grants_buyer
  on public.recording_download_grants (buyer_id, recording_id) where revoked_at is null;

comment on table public.recording_download_grants is
  '294. A personal entitlement issued only after a verified payment capture. It never marks class attendance, completion, certificates or reviews.';

create table public.recording_download_gateway_events (
  id                uuid primary key default gen_random_uuid(),
  gateway           text not null check (length(btrim(gateway)) between 2 and 40),
  external_event_id text not null check (length(btrim(external_event_id)) between 3 and 240),
  gateway_order_id  text,
  event_type        text not null check (length(btrim(event_type)) between 3 and 120),
  amount_paise      integer,
  order_id          uuid references public.recording_download_orders(id) on delete set null,
  received_at       timestamptz not null default now(),
  unique (gateway, external_event_id)
);

create index recording_download_gateway_events_order
  on public.recording_download_gateway_events (order_id, received_at desc);

comment on table public.recording_download_gateway_events is
  '294. Append-only, provider-authenticated download-payment event ledger. No raw webhook body, signature or customer details are stored here.';

alter table public.recording_download_settings enable row level security;
alter table public.recording_download_offers enable row level security;
alter table public.recording_download_orders enable row level security;
alter table public.recording_download_grants enable row level security;
alter table public.recording_download_gateway_events enable row level security;

revoke all on table public.recording_download_settings from public, anon, authenticated;
revoke all on table public.recording_download_offers from public, anon, authenticated;
revoke all on table public.recording_download_orders from public, anon, authenticated;
revoke all on table public.recording_download_grants from public, anon, authenticated;
revoke all on table public.recording_download_gateway_events from public, anon, authenticated;

-- ── Small private predicates ───────────────────────────────────────────────
create or replace function public.recording_download_playback_eligible(
  p_recording_id uuid,
  p_user_id uuid default auth.uid()
) returns boolean
language sql stable security definer set search_path = public
as $$
  select p_user_id is not null and exists (
    select 1
      from public.session_recordings r
     where r.id = p_recording_id
       and r.visible = true
       and r.available_until > now()
       and (
         exists (
           select 1 from public.session_participants sp
            where sp.session_id = r.session_id
              and sp.user_id = p_user_id
              and sp.attended = true
         )
         or exists (
           select 1 from public.sessions s
            where s.id = r.session_id and s.mentor_id = p_user_id
         )
       )
  );
$$;

revoke all on function public.recording_download_playback_eligible(uuid, uuid) from public, anon, authenticated;

-- ── Admin staging settings ─────────────────────────────────────────────────
create or replace function public.recording_download_settings_for_admin()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare v_settings public.recording_download_settings%rowtype;
begin
  perform public.require_scope('platform');
  select * into v_settings from public.recording_download_settings where id;
  if not found then
    return json_build_object('default_price_paise', null, 'default_license', null, 'configured', false);
  end if;
  return json_build_object(
    'default_price_paise', v_settings.default_price_paise,
    'default_license', v_settings.default_license,
    'configured', v_settings.default_price_paise is not null and v_settings.default_license is not null,
    'updated_at', v_settings.updated_at
  );
end;
$$;

create or replace function public.admin_set_recording_download_settings(
  p_default_price_paise integer,
  p_default_license text,
  p_reason text
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_license text := nullif(btrim(coalesce(p_default_license, '')), '');
  v_before public.recording_download_settings%rowtype;
begin
  perform public.require_scope('platform');
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'REASON_REQUIRED: say why recording download terms changed';
  end if;
  if p_default_price_paise is not null and p_default_price_paise not between 100 and 5000000 then
    raise exception 'VALIDATION_FAILED: default price must be between 100 and 5000000 paise';
  end if;
  if v_license is not null and length(v_license) not between 3 and 120 then
    raise exception 'VALIDATION_FAILED: licence version must be 3 to 120 characters';
  end if;

  select * into v_before from public.recording_download_settings where id for update;
  if not found then
    insert into public.recording_download_settings (id, default_price_paise, default_license, updated_by)
    values (true, p_default_price_paise, v_license, v_uid)
    returning * into v_before;
  else
    update public.recording_download_settings
       set default_price_paise = p_default_price_paise,
           default_license = v_license,
           updated_by = v_uid,
           updated_at = now()
     where id;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (
    v_uid, 'admin', 'recording_download.settings_updated', 'recording_download_settings', 'default', v_reason,
    jsonb_build_object(
      'before', jsonb_build_object('defaultPricePaise', v_before.default_price_paise, 'defaultLicense', v_before.default_license),
      'after', jsonb_build_object('defaultPricePaise', p_default_price_paise, 'defaultLicense', v_license)
    )
  );

  return json_build_object(
    'default_price_paise', p_default_price_paise,
    'default_license', v_license,
    'configured', p_default_price_paise is not null and v_license is not null
  );
end;
$$;

-- ── Mentor rights statement, then platform review ──────────────────────────
create or replace function public.submit_recording_download_offer(
  p_recording_id uuid,
  p_suggested_price_paise integer default null,
  p_rights_confirmed boolean default false
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_recording public.session_recordings%rowtype;
  v_offer public.recording_download_offers%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  -- The parent recording capability must exist before a mentor can even stage
  -- an offer. The child may remain off while admin/mentor prepare a pilot.
  if not public.flag_on_for_me('enableRecordings') then raise exception 'FEATURE_DISABLED'; end if;
  if p_suggested_price_paise is not null and p_suggested_price_paise not between 100 and 5000000 then
    raise exception 'VALIDATION_FAILED: suggested price must be between 100 and 5000000 paise';
  end if;
  if p_rights_confirmed is not true then
    raise exception 'RIGHTS_CONFIRMATION_REQUIRED';
  end if;

  select r.* into v_recording
    from public.session_recordings r
    join public.sessions s on s.id = r.session_id
   where r.id = p_recording_id and s.mentor_id = v_uid
   for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if not v_recording.visible or v_recording.available_until <= now() then
    raise exception 'RECORDING_UNAVAILABLE';
  end if;

  select * into v_offer from public.recording_download_offers where recording_id = p_recording_id for update;
  if found and v_offer.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  if found then
    update public.recording_download_offers
       set status = 'submitted',
           suggested_price_paise = p_suggested_price_paise,
           rights_confirmed_at = coalesce(rights_confirmed_at, now()),
           rights_confirmed_by = coalesce(rights_confirmed_by, v_uid),
           submitted_at = now(),
           reviewed_at = null,
           reviewed_by = null,
           review_reason = null,
           -- A newly submitted revision cannot retain a previous approval.
           price_paise = null,
           license_version = null,
           updated_at = now()
     where id = v_offer.id
     returning * into v_offer;
  else
    insert into public.recording_download_offers (
      recording_id, session_id, mentor_id, status, suggested_price_paise,
      rights_confirmed_at, rights_confirmed_by, submitted_at
    ) values (
      v_recording.id, v_recording.session_id, v_uid, 'submitted', p_suggested_price_paise,
      now(), v_uid, now()
    ) returning * into v_offer;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor', 'recording_download.offer_submitted', 'recording_download_offer', v_offer.id::text,
    jsonb_build_object('recording_id', p_recording_id, 'suggested_price_paise', p_suggested_price_paise)
  );

  return json_build_object('id', v_offer.id, 'status', v_offer.status);
end;
$$;

create or replace function public.admin_review_recording_download_offer(
  p_offer_id uuid,
  p_status text,
  p_price_paise integer default null,
  p_license_version text default null,
  p_reason text default null
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_license text := nullif(btrim(coalesce(p_license_version, '')), '');
  v_offer public.recording_download_offers%rowtype;
  v_settings public.recording_download_settings%rowtype;
  v_price integer;
begin
  perform public.require_scope('platform');
  if v_status not in ('approved', 'paused', 'removed') then
    raise exception 'VALIDATION_FAILED: review status must be approved, paused or removed';
  end if;
  if v_reason is null or length(v_reason) not between 3 and 500 then
    raise exception 'REASON_REQUIRED: state why this recording download offer changed';
  end if;

  select * into v_offer from public.recording_download_offers where id = p_offer_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  if v_status = 'approved' then
    if v_offer.status <> 'submitted' or v_offer.rights_confirmed_at is null then
      raise exception 'CONFLICT: only a rights-confirmed submitted offer can be approved';
    end if;
    if not exists (
      select 1 from public.session_recordings r
       where r.id = v_offer.recording_id and r.visible and r.available_until > now()
    ) then
      raise exception 'RECORDING_UNAVAILABLE';
    end if;
    select * into v_settings from public.recording_download_settings where id;
    v_price := coalesce(p_price_paise, v_settings.default_price_paise);
    v_license := coalesce(v_license, v_settings.default_license);
    if v_price is null or v_license is null then
      raise exception 'DOWNLOAD_COMMERCE_NOT_CONFIGURED: set a price and licence before approving an offer';
    end if;
    if v_price not between 100 and 5000000 or length(v_license) not between 3 and 120 then
      raise exception 'VALIDATION_FAILED: invalid recording download terms';
    end if;
  else
    v_price := null;
    v_license := null;
  end if;

  update public.recording_download_offers
     set status = v_status,
         price_paise = v_price,
         license_version = v_license,
         reviewed_at = now(),
         reviewed_by = v_uid,
         review_reason = v_reason,
         updated_at = now()
   where id = v_offer.id
  returning * into v_offer;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (
    v_uid, 'admin', 'recording_download.offer_reviewed', 'recording_download_offer', v_offer.id::text, v_reason,
    jsonb_build_object('status', v_offer.status, 'price_paise', v_offer.price_paise, 'recording_id', v_offer.recording_id)
  );

  return json_build_object('id', v_offer.id, 'status', v_offer.status,
                           'price_paise', v_offer.price_paise, 'license_version', v_offer.license_version);
end;
$$;

-- ── Learner-safe state and order creation ──────────────────────────────────
-- This returns no storage path and reveals no unpublished offer. A mentor can
-- see their own management state, but cannot use this function to view any
-- learner's grant or order.
create or replace function public.recording_download_offer_for_viewer(
  p_recording_id uuid
) returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_offer public.recording_download_offers%rowtype;
  v_is_mentor boolean := false;
  v_has_grant boolean := false;
  v_payments_on boolean := false;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enableRecordings')
     or not public.flag_on_for_me('enableRecordingDownloads') then
    return json_build_object('enabled', false);
  end if;

  select exists (
    select 1 from public.session_recordings r
    join public.sessions s on s.id = r.session_id
    where r.id = p_recording_id and s.mentor_id = v_uid
  ) into v_is_mentor;

  if not v_is_mentor and not public.recording_download_playback_eligible(p_recording_id, v_uid) then
    return json_build_object('enabled', true, 'available', false);
  end if;

  select * into v_offer from public.recording_download_offers
   where recording_id = p_recording_id;
  if not found then
    return json_build_object('enabled', true, 'available', false);
  end if;

  if v_is_mentor then
    return json_build_object(
      'enabled', true, 'available', false, 'mentor_offer', true,
      'status', v_offer.status, 'suggested_price_paise', v_offer.suggested_price_paise,
      'price_paise', v_offer.price_paise, 'license_version', v_offer.license_version,
      'review_reason', v_offer.review_reason
    );
  end if;

  select exists (
    select 1 from public.recording_download_grants g
     where g.recording_id = p_recording_id and g.buyer_id = v_uid and g.revoked_at is null
  ) into v_has_grant;
  v_payments_on := public.flag_on_for_me('enablePayments');

  if v_offer.status <> 'approved' and not v_has_grant then
    return json_build_object('enabled', true, 'available', false);
  end if;

  return json_build_object(
    'enabled', true,
    'available', true,
    'granted', v_has_grant,
    'purchasable', v_offer.status = 'approved' and not v_has_grant and v_payments_on,
    'price_paise', case when v_offer.status = 'approved' then v_offer.price_paise else null end,
    'license_version', case when v_offer.status = 'approved' then v_offer.license_version else null end
  );
end;
$$;

create or replace function public.begin_recording_download_order(
  p_recording_id uuid
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_offer public.recording_download_offers%rowtype;
  v_order public.recording_download_orders%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enableRecordings')
     or not public.flag_on_for_me('enableRecordingDownloads')
     or not public.flag_on_for_me('enablePayments') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if not public.recording_download_playback_eligible(p_recording_id, v_uid) then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_offer from public.recording_download_offers
   where recording_id = p_recording_id and status = 'approved'
   for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_offer.price_paise is null or v_offer.license_version is null then
    raise exception 'DOWNLOAD_COMMERCE_NOT_CONFIGURED';
  end if;

  select * into v_order from public.recording_download_orders
   where buyer_id = v_uid and recording_id = p_recording_id
   for update;
  if found then
    if v_order.status = 'captured' then
      return json_build_object('order_id', v_order.id, 'status', 'captured',
                               'amount_paise', v_order.amount_paise, 'gateway_order_id', v_order.gateway_order_id);
    end if;
    if v_order.status = 'cancelled' then
      raise exception 'CONFLICT: this recording download order is cancelled';
    end if;
    return json_build_object('order_id', v_order.id, 'status', v_order.status,
                             'amount_paise', v_order.amount_paise, 'gateway_order_id', v_order.gateway_order_id,
                             'gateway', v_order.gateway);
  end if;

  insert into public.recording_download_orders (
    offer_id, recording_id, buyer_id, amount_paise, license_version
  ) values (
    v_offer.id, p_recording_id, v_uid, v_offer.price_paise, v_offer.license_version
  ) returning * into v_order;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'learner', 'recording_download.order_started', 'recording_download_order', v_order.id::text,
          jsonb_build_object('recording_id', p_recording_id, 'amount_paise', v_order.amount_paise));

  return json_build_object('order_id', v_order.id, 'status', v_order.status,
                           'amount_paise', v_order.amount_paise, 'gateway_order_id', null, 'gateway', null);
end;
$$;

create or replace function public.bind_recording_download_gateway_order(
  p_order_id uuid,
  p_gateway_order_id text,
  p_gateway text default null
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_gateway_order_id text := nullif(btrim(coalesce(p_gateway_order_id, '')), '');
  v_gateway text := nullif(lower(btrim(coalesce(p_gateway, ''))), '');
  v_order public.recording_download_orders%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enableRecordings')
     or not public.flag_on_for_me('enableRecordingDownloads')
     or not public.flag_on_for_me('enablePayments') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if v_gateway_order_id is null or length(v_gateway_order_id) not between 4 and 180 then
    raise exception 'VALIDATION_FAILED: invalid gateway order id';
  end if;
  if v_gateway is not null and not exists (select 1 from public.payment_gateways g where g.key = v_gateway) then
    raise exception 'VALIDATION_FAILED: unknown payment provider';
  end if;

  select * into v_order from public.recording_download_orders
   where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_order.buyer_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_order.status <> 'created' then raise exception 'CONFLICT'; end if;
  if v_order.gateway_order_id is not null and v_order.gateway_order_id <> v_gateway_order_id then
    raise exception 'GATEWAY_BINDING_CONFLICT';
  end if;

  update public.recording_download_orders
     set gateway_order_id = v_gateway_order_id,
         gateway = coalesce(v_gateway, gateway),
         updated_at = now()
   where id = v_order.id
  returning * into v_order;

  return json_build_object('order_id', v_order.id, 'gateway_order_id', v_order.gateway_order_id,
                           'amount_paise', v_order.amount_paise, 'gateway', v_order.gateway);
exception
  when unique_violation then
    raise exception 'GATEWAY_BINDING_CONFLICT';
end;
$$;

-- Safe buyer fact. It deliberately does not return a storage path or an URL.
create or replace function public.recording_download_grant_status(
  p_recording_id uuid
) returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_granted boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enableRecordings')
     or not public.flag_on_for_me('enableRecordingDownloads') then
    return json_build_object('enabled', false, 'granted', false);
  end if;
  select exists (
    select 1 from public.recording_download_grants g
    join public.session_recordings r on r.id = g.recording_id
    where g.recording_id = p_recording_id
      and g.buyer_id = v_uid
      and g.revoked_at is null
      and r.visible
      and r.available_until > now()
  ) into v_granted;
  return json_build_object('enabled', true, 'granted', v_granted);
end;
$$;

-- Service-only resolver: the HTTP route first proves the signed-in caller has
-- a grant via `recording_download_grant_status`, then asks this function for
-- the path to sign. An ordinary browser cannot call this RPC to enumerate
-- private storage paths.
create or replace function public.recording_download_for_server(
  p_recording_id uuid,
  p_buyer_id uuid
) returns json
language plpgsql stable security definer set search_path = public
as $$
declare v_recording public.session_recordings%rowtype;
begin
  if auth.uid() is not null or coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (
    select 1 from public.recording_download_grants g
    where g.recording_id = p_recording_id and g.buyer_id = p_buyer_id and g.revoked_at is null
  ) then raise exception 'FORBIDDEN'; end if;
  select * into v_recording from public.session_recordings
   where id = p_recording_id and visible and available_until > now();
  if not found then raise exception 'NOT_FOUND'; end if;
  return json_build_object('storage_path', v_recording.storage_path, 'recording_id', v_recording.id);
end;
$$;

-- ── Provider capture: server only, idempotent, no browser success shortcut ──
create or replace function public.record_recording_download_gateway_event(
  p_gateway text,
  p_external_event_id text,
  p_gateway_order_id text,
  p_event_type text,
  p_amount_paise integer,
  p_gateway_payment_id text default null
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_gateway text := nullif(lower(btrim(coalesce(p_gateway, ''))), '');
  v_event_id text := nullif(btrim(coalesce(p_external_event_id, '')), '');
  v_gateway_order_id text := nullif(btrim(coalesce(p_gateway_order_id, '')), '');
  v_event_type text := nullif(btrim(coalesce(p_event_type, '')), '');
  v_payment_id text := nullif(btrim(coalesce(p_gateway_payment_id, '')), '');
  v_order public.recording_download_orders%rowtype;
  v_event_id_row uuid;
  v_grant_id uuid;
begin
  if auth.uid() is not null or coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  if v_gateway is null or length(v_gateway) not between 2 and 40
     or v_event_id is null or length(v_event_id) not between 3 and 240
     or v_gateway_order_id is null or length(v_gateway_order_id) not between 4 and 180
     or v_event_type is null or length(v_event_type) not between 3 and 120
     or p_amount_paise is null or p_amount_paise < 0
     or (v_payment_id is not null and length(v_payment_id) not between 4 and 180) then
    raise exception 'VALIDATION_FAILED';
  end if;

  -- The unique event key is the idempotency lock. Do this before mutating the
  -- order so a provider retry cannot grant twice.
  insert into public.recording_download_gateway_events (
    gateway, external_event_id, gateway_order_id, event_type, amount_paise
  ) values (v_gateway, v_event_id, v_gateway_order_id, v_event_type, p_amount_paise)
  on conflict (gateway, external_event_id) do nothing
  returning id into v_event_id_row;
  if v_event_id_row is null then
    return json_build_object('duplicate', true, 'moved_money', false, 'order_id', null);
  end if;

  select * into v_order from public.recording_download_orders
   where gateway_order_id = v_gateway_order_id
   for update;
  if not found then
    return json_build_object('duplicate', false, 'moved_money', false, 'order_id', null);
  end if;
  update public.recording_download_gateway_events set order_id = v_order.id where id = v_event_id_row;

  if v_order.gateway is not null and v_order.gateway <> v_gateway then
    raise exception 'CONFLICT: gateway does not match the order';
  end if;
  if v_order.amount_paise <> p_amount_paise then
    raise exception 'CONFLICT: amount does not match the order';
  end if;

  if v_event_type not in ('payment.captured', 'order.paid') then
    return json_build_object('duplicate', false, 'moved_money', false, 'order_id', v_order.id);
  end if;
  if v_order.status = 'captured' then
    return json_build_object('duplicate', false, 'moved_money', false, 'order_id', v_order.id);
  end if;
  if v_order.status <> 'created' then
    raise exception 'CONFLICT';
  end if;

  update public.recording_download_orders
     set status = 'captured',
         captured_at = now(),
         gateway = coalesce(gateway, v_gateway),
         gateway_payment_id = coalesce(v_payment_id, gateway_payment_id),
         updated_at = now()
   where id = v_order.id
  returning * into v_order;

  insert into public.recording_download_grants (order_id, recording_id, buyer_id)
  values (v_order.id, v_order.recording_id, v_order.buyer_id)
  on conflict (order_id) do update set order_id = excluded.order_id
  returning id into v_grant_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_order.buyer_id, 'learner', 'recording_download.captured', 'recording_download_order', v_order.id::text,
    jsonb_build_object('gateway', v_gateway, 'gateway_order_id', v_gateway_order_id,
                       'gateway_payment_id', v_payment_id, 'grant_id', v_grant_id,
                       'amount_paise', v_order.amount_paise)
  );

  return json_build_object('duplicate', false, 'moved_money', true,
                           'order_id', v_order.id, 'grant_id', v_grant_id);
end;
$$;

-- ── Function permissions: direct tables remain unreadable and unwritable ───
revoke all on function public.recording_download_settings_for_admin() from public, anon;
revoke all on function public.admin_set_recording_download_settings(integer, text, text) from public, anon;
revoke all on function public.submit_recording_download_offer(uuid, integer, boolean) from public, anon;
revoke all on function public.admin_review_recording_download_offer(uuid, text, integer, text, text) from public, anon;
revoke all on function public.recording_download_offer_for_viewer(uuid) from public, anon;
revoke all on function public.begin_recording_download_order(uuid) from public, anon;
revoke all on function public.bind_recording_download_gateway_order(uuid, text, text) from public, anon;
revoke all on function public.recording_download_grant_status(uuid) from public, anon;
revoke all on function public.recording_download_for_server(uuid, uuid) from public, anon, authenticated;
revoke all on function public.record_recording_download_gateway_event(text, text, text, text, integer, text) from public, anon, authenticated;

grant execute on function public.recording_download_settings_for_admin() to authenticated, service_role;
grant execute on function public.admin_set_recording_download_settings(integer, text, text) to authenticated, service_role;
grant execute on function public.submit_recording_download_offer(uuid, integer, boolean) to authenticated, service_role;
grant execute on function public.admin_review_recording_download_offer(uuid, text, integer, text, text) to authenticated, service_role;
grant execute on function public.recording_download_offer_for_viewer(uuid) to authenticated, service_role;
grant execute on function public.begin_recording_download_order(uuid) to authenticated, service_role;
grant execute on function public.bind_recording_download_gateway_order(uuid, text, text) to authenticated, service_role;
grant execute on function public.recording_download_grant_status(uuid) to authenticated, service_role;
grant execute on function public.recording_download_for_server(uuid, uuid) to service_role;
grant execute on function public.record_recording_download_gateway_event(text, text, text, text, integer, text) to service_role;

-- Migration proof: only structural facts; no test person, order or offer is
-- left in the production database.
do $$
begin
  if (select count(*) from public.recording_download_settings) <> 1 then
    raise exception '294: recording_download_settings must contain exactly one row';
  end if;
  if exists (
    select 1 from public.recording_download_settings
     where default_price_paise is not null or default_license is not null
  ) then
    raise exception '294: recording download terms must ship unconfigured';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.recording_download_orders'::regclass)
     or not (select c.relrowsecurity from pg_class c where c.oid = 'public.recording_download_grants'::regclass)
     or not (select c.relrowsecurity from pg_class c where c.oid = 'public.recording_download_gateway_events'::regclass) then
    raise exception '294: RLS must be on for recording download commerce';
  end if;
  if has_table_privilege('authenticated', 'public.recording_download_orders', 'select')
     or has_table_privilege('authenticated', 'public.recording_download_orders', 'insert')
     or has_table_privilege('authenticated', 'public.recording_download_grants', 'select')
     or has_table_privilege('authenticated', 'public.recording_download_gateway_events', 'insert') then
    raise exception '294: authenticated must use recording-download RPCs, not tables';
  end if;
end;
$$;
