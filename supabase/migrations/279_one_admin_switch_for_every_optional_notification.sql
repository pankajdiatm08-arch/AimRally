-- ═══════════════════════════════════════════════════════════════════════
--  279 — ONE ADMIN SWITCH FOR EVERY OPTIONAL NOTIFICATION
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's control model for optional notifications:
--
--      admin OFF               off for everybody
--      admin ON  + person OFF  off for that person only   (251 optional_paused)
--      admin ON  + person ON   eligible optional notices can arrive
--
--  251 built the person's half. This is the admin's half:
--  `enableOptionalNotifications`, read by `notify()` in
--  src/lib/notifications/service.ts — the one function every notice written
--  from application code passes through — in the same branch that checks
--  251's pause, and BEFORE any `notification_log` row is claimed. Off, no
--  optional notice is created at all: not in the bell, not by email, not by
--  WhatsApp.
--
--  ⚠️  THIS FLAG SHIPS ON (`rollout = 'all'`). A DELIBERATE EXCEPTION TO
--      "NEW FLAGS SHIP OFF".
--
--      That rule exists so that applying a migration changes nothing. Here
--      OFF is the state that would change things: every follow
--      announcement, saved-search match and topic alert would stop for
--      every account the moment this applied. ON reproduces exactly what
--      happens today without the flag; OFF is the restrictive choice, one
--      toggle away in the flag console.
--
--  WHAT IT NEVER TOUCHES. Transactional notices — payments, refunds,
--  payouts, disputes, schedule changes, reminders, seat and waitlist
--  offers (271's `waitlist_offer`), verification and account notices, and
--  anything else `EVENT_CATEGORY` marks 'transactional' — never reach the
--  check. `notify()` reads it only when the category is not transactional.
--
--  HOW IT IS READ. Per recipient, through `feature_flag_for_user` (125),
--  because the sender is almost never the recipient (a partner publishes,
--  a cron tick runs). Sweeps, follows and saved-search matches all reach
--  `notify()`, so this one read gates them whichever path they take. If the
--  flag cannot be read, the optional notice is withheld — fail closed,
--  rule 7.
--
--  THE ROW, column by column:
--    · rollout 'all'. `enabled` is DERIVED from it by `sync_flag_rollout`
--      (125) and is asserted below, because 177 shipped a flag in the
--      opposite state to the one its comment described.
--    · learner / mentor / anonymous NULL — inherit the master. One switch
--      for everyone is the whole point; an anonymous visitor has no
--      notifications to stop.
--    · parent_key NULL. ⚠️  `feature_flag_for_user` (125) does not walk
--      169's parent hierarchy, which is harmless ONLY because this flag has
--      no parent. Giving it one later means fixing that resolver first.
--    · category 'support' — the console's "Support & notifications" group,
--      beside the email and WhatsApp switches. 034's category check has no
--      'notifications' value.
--    · is_connected true — the runtime reader is `notify()` (verify:flags).
--
--  NOT COVERED, AND NOT COVERED BY 251 EITHER: `partner_available`. 142's
--  `heartbeat_partner_live_availability` writes that in-app row directly in
--  SQL, never through `notify()`. It answers a learner's own request to be
--  told when a partner is free ("Notify me when available",
--  `enableAvailabilityQueue`, shipped off), and it is not in
--  `EVENT_CATEGORY` at all. Classing it is an owner decision; this
--  migration leaves it alone.
-- ═══════════════════════════════════════════════════════════════════════

do $$
declare
  v_inserted int;
  v_flag     record;
begin
  insert into public.feature_flags (
    key, enabled, rollout, description, label, category, risk_level, lifecycle,
    learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected, parent_key
  ) values (
    'enableOptionalNotifications', true, 'all',
    'Switching this off stops every optional (non-transactional) notification for everyone: suggestions, offers and updates from people they follow, whatever their own settings say. Transactional notices (payments, refunds, schedule changes, security, and anything the code marks transactional) are never affected. On, each person decides in their own notification settings.',
    'Optional notifications', 'support', 'medium', 'active',
    null, null, null, false, true, null
  )
  on conflict (key) do nothing;
  get diagnostics v_inserted = row_count;

  -- An existing row is an admin's choice and is left exactly as it is.
  if v_inserted > 0 then
    select f.rollout, f.enabled, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled,
           f.is_connected, f.parent_key
      into v_flag
      from public.feature_flags f where f.key = 'enableOptionalNotifications';
    if v_flag.rollout <> 'all' or not v_flag.enabled then
      raise exception '279: enableOptionalNotifications must ship ON, found rollout % enabled %',
        v_flag.rollout, v_flag.enabled;
    end if;
    if v_flag.learner_enabled is not null or v_flag.mentor_enabled is not null
       or v_flag.anonymous_enabled is not null then
      raise exception '279: enableOptionalNotifications audiences must inherit the master (null)';
    end if;
    if not v_flag.is_connected or v_flag.parent_key is not null then
      raise exception '279: enableOptionalNotifications must be connected and have no parent';
    end if;
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF · the resolver notify() calls answers ON for a recipient, and the
--          kill switch turns it OFF. Rolled back; never skipped.
-- ═══════════════════════════════════════════════════════════════════════
do $proof$
declare
  v_recipient uuid := gen_random_uuid();
  v_row       record;
begin
  -- notify() runs as the service role with no session of its own.
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  select r.enabled, r.source into v_row
    from public.feature_flag_for_user('enableOptionalNotifications', v_recipient, null) r;
  if v_row.enabled is distinct from true then
    raise exception '279: feature_flag_for_user reads enableOptionalNotifications as % (%), expected ON',
      v_row.enabled, v_row.source;
  end if;

  begin
    update public.feature_flags set rollout = 'none' where key = 'enableOptionalNotifications';
    select r.enabled, r.source into v_row
      from public.feature_flag_for_user('enableOptionalNotifications', v_recipient, null) r;
    if v_row.enabled is distinct from false or v_row.source <> 'master_off' then
      raise exception '279: rollout none did not switch optional notifications off (% / %)',
        v_row.enabled, v_row.source;
    end if;
    raise exception '279-proof-rollback';
  exception when others then
    if sqlerrm <> '279-proof-rollback' then raise; end if;
  end;

  if (select f.rollout from public.feature_flags f where f.key = 'enableOptionalNotifications') <> 'all' then
    raise exception '279: the kill-switch proof did not roll back';
  end if;

  perform set_config('request.jwt.claims', '', true);
end $proof$;
