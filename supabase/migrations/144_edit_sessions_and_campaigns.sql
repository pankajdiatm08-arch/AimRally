-- ═══════════════════════════════════════════════════════════════════════
--  144 — EDITING A CLASS OR A GROUP AFTER IT EXISTS
-- ═══════════════════════════════════════════════════════════════════════
--  Reported gap: `/api/sessions/[id]` and `/api/campaigns/[id]` were both
--  GET-only, so a typo in a title — or a wrong subject, or a wrong price —
--  was permanent. The only escape was cancelling and starting again, which
--  for a paid class means refunding everybody over a spelling mistake.
--
--  ⚠️  TWO TIERS, AND THE LINE BETWEEN THEM IS CONSENT, NOT CONVENIENCE.
--
--      PRESENTATION (title, description) is the owner's own words about
--      their own class. Editing it changes nothing anybody agreed to, so
--      the owner may do it themselves, any time before delivery ends.
--
--      TERMS (subject, price) are what a learner decided on. Changing the
--      price after someone paid, or the subject after someone joined for
--      the old one, is substituting the goods after the sale. That is not a
--      form field. It goes through staff, with a written reason, and is
--      refused outright once money is committed — at which point the honest
--      remedy is cancel-and-refund, which already exists.
--
--  ⚠️  EVERY FUNCTION HERE WRITES AN AUDIT ROW. Rule 6. An edit to a paid
--      class is a privileged mutation even when the field looks cosmetic:
--      "the description changed after I booked" is a dispute, and the answer
--      has to be reconstructable.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Presentation: the owner's own words ───────────────────────────────
create or replace function public.update_session_details(
  p_session_id  uuid,
  p_title       text,
  p_description text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_admin   boolean := public.is_admin();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.mentor_id <> v_uid and not v_admin then
    raise exception 'FORBIDDEN: only the partner running this class may edit it';
  end if;

  -- Terminal states are the record of what happened. Rewriting the title of
  -- a class that already ran changes what a learner's history says they
  -- attended.
  if v_session.status in ('completed','cancelled','not_held','mentor_no_show') then
    raise exception 'SESSION_CLOSED: a finished class cannot be edited';
  end if;

  if p_title is null or length(trim(p_title)) < 3 then
    raise exception 'VALIDATION_FAILED: a title needs at least 3 characters';
  end if;
  if length(trim(p_title)) > 160 then
    raise exception 'VALIDATION_FAILED: a title cannot exceed 160 characters';
  end if;
  if p_description is not null and length(p_description) > 4000 then
    raise exception 'VALIDATION_FAILED: description too long';
  end if;

  update public.sessions
     set title = trim(p_title),
         description = nullif(trim(coalesce(p_description, '')), ''),
         updated_at = now()
   where id = p_session_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid,
     case when v_admin and v_session.mentor_id <> v_uid then 'admin' else 'mentor' end,
     'session.details_updated', 'session', p_session_id::text, null,
     jsonb_build_object('title_before', v_session.title,
                        'title_after', trim(p_title),
                        'description_changed',
                          coalesce(v_session.description, '') <> coalesce(trim(p_description), '')));

  return json_build_object('session_id', p_session_id, 'title', trim(p_title));
end;
$$;

-- ── Terms: staff only, and refused once money is committed ────────────
create or replace function public.admin_update_session_terms(
  p_session_id  uuid,
  p_vertical    text,
  p_price_paise integer,
  p_reason      text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_paid    integer;
  v_seats   integer;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  -- Money and catalogue placement both sit under `platform`; a finance-only
  -- admin has no business renaming a subject, and vice versa.
  if not public.has_scope('platform') then
    raise exception 'SCOPE_REQUIRED: platform';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED: say why, in at least 10 characters';
  end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;
  if v_session.status in ('completed','cancelled','not_held','mentor_no_show') then
    raise exception 'SESSION_CLOSED';
  end if;

  select count(*) into v_paid
    from public.payment_orders o
   where o.session_id = p_session_id
     and o.status in ('paid_held','released','partially_refunded');

  /**
   * ⚠️  MONEY COMMITTED MEANS THE TERMS ARE SETTLED.
   *
   *     Once a learner has paid, the price and the subject are what they
   *     agreed to buy. Editing either would silently change the deal after
   *     the fact — and for the subject it is worse than the price, because
   *     somebody chose this class over another on exactly that basis.
   *
   *     There IS a correct remedy and it already exists: cancel, which
   *     refunds through the frozen policy, and let them choose again. So
   *     this refuses rather than offering a way to force it.
   */
  if v_paid > 0 then
    raise exception 'CONFLICT: % seat(s) are already paid; cancel and refund instead of changing the terms', v_paid;
  end if;

  if p_vertical is not null then
    if not exists (select 1 from public.verticals where key = p_vertical and enabled) then
      raise exception 'UNKNOWN_VERTICAL: %', p_vertical;
    end if;
  end if;
  if p_price_paise is not null and p_price_paise < 0 then
    raise exception 'VALIDATION_FAILED: price cannot be negative';
  end if;

  -- Unpaid held seats still reference the old price through their order, so
  -- report how many people are about to see a different number.
  select count(*) into v_seats
    from public.session_participants
   where session_id = p_session_id and seat_status <> 'released';

  update public.sessions
     set vertical_key = coalesce(p_vertical, vertical_key),
         price_paise  = coalesce(p_price_paise, price_paise),
         updated_at   = now()
   where id = p_session_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'session.terms_updated', 'session', p_session_id::text,
     trim(p_reason),
     jsonb_build_object('vertical_before', v_session.vertical_key,
                        'vertical_after', coalesce(p_vertical, v_session.vertical_key),
                        'price_before', v_session.price_paise,
                        'price_after', coalesce(p_price_paise, v_session.price_paise),
                        'unpaid_seats_affected', v_seats));

  return json_build_object('session_id', p_session_id, 'seats_affected', v_seats);
end;
$$;

-- ── The same two tiers for a learner-formed group ─────────────────────
create or replace function public.update_campaign_details(
  p_campaign_id uuid,
  p_title       text,
  p_description text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_admin    boolean := public.is_admin();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such campaign';
  end if;

  if v_campaign.originator_id <> v_uid and not v_admin then
    raise exception 'FORBIDDEN: only the learner who started this group may edit it';
  end if;

  -- Once a partner has claimed the pot, the group's description is part of
  -- what they agreed to teach.
  if v_campaign.status in ('mentor_accepted','expired','cancelled') then
    raise exception 'CAMPAIGN_CLOSED: this group can no longer be edited';
  end if;

  if p_title is null or length(trim(p_title)) < 3 or length(trim(p_title)) > 160 then
    raise exception 'VALIDATION_FAILED: a title needs 3 to 160 characters';
  end if;

  update public.campaigns
     set title = trim(p_title),
         description = nullif(trim(coalesce(p_description, '')), ''),
         updated_at = now()
   where id = p_campaign_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid,
     case when v_admin and v_campaign.originator_id <> v_uid then 'admin' else 'learner' end,
     'campaign.details_updated', 'campaign', p_campaign_id::text, null,
     jsonb_build_object('title_before', v_campaign.title, 'title_after', trim(p_title)));

  return json_build_object('campaign_id', p_campaign_id, 'title', trim(p_title));
end;
$$;

create or replace function public.admin_update_campaign_terms(
  p_campaign_id       uuid,
  p_vertical          text,
  p_per_learner_paise integer,
  p_reason            text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_members  integer;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if not public.has_scope('platform') then
    raise exception 'SCOPE_REQUIRED: platform';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED: say why, in at least 10 characters';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such campaign';
  end if;
  if v_campaign.status in ('mentor_accepted','expired','cancelled') then
    raise exception 'CAMPAIGN_CLOSED';
  end if;

  if p_vertical is not null
     and not exists (select 1 from public.verticals where key = p_vertical and enabled) then
    raise exception 'UNKNOWN_VERTICAL: %', p_vertical;
  end if;
  if p_per_learner_paise is not null and p_per_learner_paise < 0 then
    raise exception 'VALIDATION_FAILED: price cannot be negative';
  end if;

  select count(*) into v_members
    from public.campaign_members
   where campaign_id = p_campaign_id;

  update public.campaigns
     set vertical_key      = coalesce(p_vertical, vertical_key),
         per_learner_paise = coalesce(p_per_learner_paise, per_learner_paise),
         updated_at        = now()
   where id = p_campaign_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'campaign.terms_updated', 'campaign', p_campaign_id::text,
     trim(p_reason),
     jsonb_build_object('vertical_before', v_campaign.vertical_key,
                        'vertical_after', coalesce(p_vertical, v_campaign.vertical_key),
                        'price_before', v_campaign.per_learner_paise,
                        'price_after', coalesce(p_per_learner_paise, v_campaign.per_learner_paise),
                        'members_affected', v_members));

  return json_build_object('campaign_id', p_campaign_id, 'members_affected', v_members);
end;
$$;

-- ── Grants: authenticated only, never anon ────────────────────────────
revoke all on function public.update_session_details(uuid,text,text) from public, anon;
revoke all on function public.admin_update_session_terms(uuid,text,integer,text) from public, anon;
revoke all on function public.update_campaign_details(uuid,text,text) from public, anon;
revoke all on function public.admin_update_campaign_terms(uuid,text,integer,text) from public, anon;

grant execute on function public.update_session_details(uuid,text,text) to authenticated;
grant execute on function public.admin_update_session_terms(uuid,text,integer,text) to authenticated;
grant execute on function public.update_campaign_details(uuid,text,text) to authenticated;
grant execute on function public.admin_update_campaign_terms(uuid,text,integer,text) to authenticated;

comment on function public.update_session_details is
  'Owner or admin edits title/description before delivery ends. Presentation only; terms need admin_update_session_terms.';
comment on function public.admin_update_campaign_terms is
  'Staff-only change of subject or per-learner price, refused once a partner has accepted. Requires a written reason.';
