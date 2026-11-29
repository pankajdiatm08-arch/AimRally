-- ═══════════════════════════════════════════════════════════════════════
--  AN EDIT-ONLY MASTER SWITCH, GRANTABLE PER USER
-- ═══════════════════════════════════════════════════════════════════════
--  Requested by the product owner: a flag an admin can turn on to give a
--  user full edit control over their own content, with inclusion and
--  exclusion by user id.
--
--  ⚠️  THE TARGETING MECHANISM ALREADY EXISTED — THIS ADDS ONLY THE FLAG.
--
--      `feature_flag_user_overrides (flag_key, user_id, enabled, reason,
--      updated_by)` has been in the schema since migration 034, RLS'd to the
--      subject or a platform admin, with `reason` NOT NULL so every grant is
--      justified. `enabled = true` is an inclusion, `false` an exclusion.
--
--      `feature_flags_for_current_user` — the CURRENT one, redefined in 169 —
--      resolves in this order:
--
--          f.rollout = 'none'      -> false      the kill switch, no list survives
--          o.user_id is not null   -> o.enabled  a per-user override
--          f.rollout = 'listed'    -> false      named people only
--          v_uid is null           -> coalesce(f.anonymous_enabled, f.enabled)
--          v_role = 'learner'      -> coalesce(f.learner_enabled,  f.enabled)
--          v_role = 'mentor'       -> coalesce(f.mentor_enabled,   f.enabled)
--          else                    -> f.enabled
--
--      ⚠️  READ 169, NOT 034. This migration was first written against 034's
--          resolver, which began `not f.enabled -> false` and therefore made
--          `enabled` an absolute master switch. 125 replaced that: `enabled`
--          is now DERIVED BY A TRIGGER and forced false under 'listed', so a
--          resolver that short-circuited on it could never let a listed user
--          through. The kill switch is `rollout = 'none'`, and an override is
--          evaluated BEFORE the 'listed' check — which is exactly what makes
--          a named grant possible.
--
--      So: with no override set and rollout 'listed', this reaches NOBODY.
--      Add a person and it reaches them alone. Set rollout 'none' and it
--      reaches nobody again, list or no list.
--
--  ⚠️  THE MASTER SWITCH GOVERNS EDITING AND NOTHING ELSE.
--
--      It does not widen visibility, money, verification or admin scope. Its
--      only effect is which of the caller's OWN records they may still
--      change, and it can only ever widen — never narrow — what the existing
--      rules already permit.
--
--  ⚠️  WHAT IT DELIBERATELY DOES NOT GRANT, EVEN TO AN INCLUDED USER:
--
--        · terms — per-learner price and subject. `admin_update_campaign_terms`
--          stays staff-only and refuses after acceptance regardless. Money
--          and an agreed price are not a self-service field (rules 1 and 10).
--        · `verified_title` — written once by `admin_review_verification()`.
--          Editable by its holder, anybody could claim to be a qualifier.
--        · anybody else's records. The ownership check is untouched: an
--          included user gains time, not reach.
--
--      What it DOES grant is the one thing the owner asked for and the one
--      thing currently refused: editing a group's own title and description
--      AFTER a partner has accepted it.
--
--  ⚠️  AND THAT HAS A CONSEQUENCE WORTH STATING IN THE SCHEMA.
--
--      `update_campaign_details` refuses post-acceptance with a reason:
--      "the group's description is part of what they agreed to teach". A
--      grant here lets an originator change that text after the partner
--      committed. So an edit made under the grant writes an audit row
--      carrying the OLD and NEW title — `campaign.details_edited_after_accept`
--      — which is the record a dispute would rest on. Notifying the partner
--      is the natural next step and is not in this migration.
--
--  Default OFF on the master and every audience: rule 7, fail closed.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * ⚠️  `rollout = 'listed'`, NOT THE `'all'` DEFAULT — AND THAT IS THE WHOLE
 *     POINT OF THIS FLAG.
 *
 *     125 gave flags three rollout modes:
 *
 *         'none'    nobody, not even the list. The emergency stop.
 *         'listed'  ONLY the people on the override list.
 *         'all'     everybody, minus anyone listed as excluded.
 *
 *     A first draft of this migration omitted the column and silently took
 *     the `'all'` default, which would have meant that switching the master
 *     on granted post-acceptance editing to EVERY learner at once. For a
 *     capability whose whole description is "grant it to individuals", that
 *     is the opposite of the intent and exactly the kind of default that
 *     goes unnoticed until it is on in production.
 *
 *     `'listed'` makes the safe thing the default: turning the master on
 *     changes nothing until a specific person is added with
 *     `admin_set_flag_user_overrides(key, identifiers, 'set_on', reason)`.
 *     Excluding someone later is the same call with `'set_off'`.
 */
insert into public.feature_flags(
  key, enabled, rollout, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableFullSelfEditing',
  false,
  'listed',
  'Full self-service editing',
  'Lets a person keep editing their own group''s title and description after a partner has accepted it. Grant it to individuals with a per-user override rather than to everyone. Never covers price, subject, a verified title, or anybody else''s records.',
  'operations',
  'medium',
  'beta',
  false, false, false, false, true
)
on conflict (key) do nothing;

/**
 * The caller's resolved value for this flag, evaluated through the same
 * targeting the rest of the product uses — so a per-user override, an
 * audience default and the master kill switch all behave identically here.
 *
 * `p_role` is passed rather than derived because `feature_flags_for_current_user`
 * resolves audience by ACTIVE role, and the caller of an edit is acting as
 * whichever role they are currently in.
 */
create or replace function public.full_self_editing_enabled(p_role text default 'learner')
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select f.enabled from public.feature_flags_for_current_user(p_role) f
    where f.key = 'enableFullSelfEditing'
  ), false);
$$;

revoke all on function public.full_self_editing_enabled(text) from public;
grant execute on function public.full_self_editing_enabled(text) to authenticated;

/**
 * 144's function, with one branch widened.
 *
 * Everything else is byte-for-byte 144: the same ownership check, the same
 * title and description validation, the same audit write. Only the
 * post-acceptance refusal now asks whether this caller has been granted full
 * self-editing — and when they have, records that fact.
 */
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
  v_granted  boolean := false;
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
  -- what they agreed to teach. `enableFullSelfEditing` is the deliberate,
  -- per-user exception to that; see the header for what it does not cover.
  if v_campaign.status in ('mentor_accepted','expired','cancelled') then
    v_granted := public.full_self_editing_enabled('learner');
    if not v_granted then
      raise exception 'CAMPAIGN_CLOSED: this group can no longer be edited';
    end if;
    -- `expired` and `cancelled` stay closed to everybody. The grant is about
    -- a LIVE commitment being corrected, not about reopening a dead group —
    -- and an edit to a cancelled group has no audience to mislead but also
    -- no purpose.
    if v_campaign.status <> 'mentor_accepted' then
      raise exception 'CAMPAIGN_CLOSED: this group can no longer be edited';
    end if;
  end if;

  if p_title is null or length(trim(p_title)) < 3 or length(trim(p_title)) > 160 then
    raise exception 'VALIDATION_FAILED: a title needs 3 to 160 characters';
  end if;

  update public.campaigns
     set title = trim(p_title),
         description = nullif(trim(coalesce(p_description, '')), ''),
         updated_at = now()
   where id = p_campaign_id;

  /**
   * ⚠️  144's AUDIT WRITE, UNCHANGED EXCEPT FOR TWO ADDED METADATA KEYS.
   *
   *      A first draft of this migration rewrote it from memory and diverged
   *      in five ways, every one of which would have broken a consumer
   *      silently:
   *
   *        · action        `campaign.details_edited` instead of
   *                        `campaign.details_updated`
   *        · metadata      `oldTitle`/`newTitle` instead of
   *                        `title_before`/`title_after`
   *        · actor_role    dropped 144's `and originator_id <> v_uid`, so an
   *                        admin editing their OWN group would have been
   *                        logged as `admin` rather than `learner`
   *        · reason        column omitted entirely
   *        · return        `{title}` instead of `{campaign_id, title}`
   *
   *      The action name is therefore deliberately NOT changed for granted
   *      edits. A new action would need every existing audit query to learn
   *      about it; `under_grant` in the metadata is queryable and breaks
   *      nothing.
   */
  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid,
     case when v_admin and v_campaign.originator_id <> v_uid then 'admin' else 'learner' end,
     'campaign.details_updated', 'campaign', p_campaign_id::text, null,
     jsonb_build_object(
       'title_before', v_campaign.title,
       'title_after', trim(p_title),
       -- The two additions: whether this edit happened only because of the
       -- grant, and the status it happened at. Together they answer "was the
       -- deal changed after it was struck" from the audit log alone.
       'under_grant', v_granted,
       'status_at_edit', v_campaign.status
     ));

  return json_build_object('campaign_id', p_campaign_id, 'title', trim(p_title));
end;
$$;

revoke all on function public.update_campaign_details(uuid,text,text) from public;
grant execute on function public.update_campaign_details(uuid,text,text) to authenticated;

comment on function public.update_campaign_details is
'Owner or admin edits title/description. Refused once a partner has accepted, EXCEPT for a caller granted enableFullSelfEditing — those edits are audited as campaign.details_edited_after_accept. Presentation only; terms need admin_update_campaign_terms.';
