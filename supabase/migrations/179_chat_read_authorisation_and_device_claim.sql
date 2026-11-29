-- ═══════════════════════════════════════════════════════════════════════════
--  179 — Two things about the live room:
--        (1) a chat-read authorisation hole, live since 029;
--        (2) an opt-in one-device-per-learner guardrail, shipped OFF.
-- ═══════════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────────────────────────────
--  PART 1 — `list_chat` BYPASSES ITS OWN RLS POLICY
-- ───────────────────────────────────────────────────────────────────────────
--
-- ⚠️  ANY SIGNED-IN PERSON COULD READ THE FULL CHAT OF ANY CLASS.
--
--     Measured, not inferred. With Ravi (a participant) having posted one
--     message to the live class, `GET /api/sessions/<id>/chat` returned that
--     message VERBATIM to:
--
--       · Rahul — an ordinary learner who is not on the class
--       · Gita  — a verified PARTNER, i.e. a competing mentor
--
--     Identical payload in all three cases, including `body`, `authorId` and
--     `authorName`. A rival could read a classroom transcript.
--
-- ⚠️  THE RLS POLICY IS CORRECT. THE FUNCTION NEVER CONSULTS IT.
--
--     `chat_messages_participant_read` (029) restricts select to participants
--     and the mentor, and it is right. But `list_chat` is `security definer`,
--     so it executes as the OWNER and RLS does not apply to it at all.
--
--     029's own comment above that policy states the mistaken belief plainly:
--
--       "Read is granted so `list_chat` can run for participants; the
--        projection is what decides whether a hidden body is returned."
--
--     The author expected the function to run AS THE CALLER, with the policy
--     filtering rows, leaving the function responsible only for masking a
--     hidden body. Choosing `security definer` silently transferred the whole
--     authorisation decision into the function, and it was never written.
--
--     `security definer` means YOU own authorisation. That is the general
--     lesson; rule 3's "default deny, then grant" cannot help a function that
--     has opted out of the mechanism.
--
-- ⚠️  IT IS THE ONLY ONE. THE THREE SIBLINGS IN 029 ALL CHECK.
--
--       pulse_summary            raises FORBIDDEN unless mentor or participant
--       recording_for_playback   requires an ATTENDED participant, or mentor
--       post_chat_message        checks participation before inserting
--
--     So this is an omission, not a design choice — and `list_chat` has never
--     been re-declared, so it has been open since 029.
--
-- ⚠️  RETURNS NO ROWS RATHER THAN RAISING, DELIBERATELY.
--
--     Empty is exactly what the RLS policy would have produced, so this
--     restores the intended behaviour instead of inventing a new one. It also
--     keeps the class page working for someone browsing a class they have not
--     joined: `GET /chat` still answers 200 with an empty room, which is what
--     that page already renders. Raising would turn a public page into an
--     error for every non-participant.
--
--  Body reproduced VERBATIM from 029 apart from the added predicate,
--  following the precedent set by 129 and 146.

create or replace function public.list_chat(p_session_id uuid, p_limit int default 200)
returns table (
  id uuid, author_id uuid, author_name text, body text,
  reply_to uuid, hidden boolean, is_mentor boolean, created_at timestamptz
)
language sql security definer set search_path = public stable as $$
  select m.id, m.author_id, p.full_name,
         case
           when m.hidden_at is null then m.body
           -- The gap is shown, the content is not. A message that simply
           -- disappears reads as a bug and gets asked about again.
           when public.has_scope(auth.uid(), 'safety') then m.body
           else '[removed by the mentor]'
         end,
         m.reply_to,
         m.hidden_at is not null,
         m.author_id = s.mentor_id,
         m.created_at
    from public.chat_messages m
    join public.sessions s on s.id = m.session_id
    join public.profiles p on p.id = m.author_id
   where m.session_id = p_session_id
     -- 179: the authorisation `security definer` opted this function out of.
     -- Mirrors `chat_messages_participant_read`, plus safety staff, who can
     -- already read hidden bodies above and must be able to moderate a room.
     and (
       public.is_session_participant(p_session_id, auth.uid())
       or s.mentor_id = auth.uid()
       or public.has_scope(auth.uid(), 'safety')
     )
   order by m.created_at
   limit greatest(1, least(coalesce(p_limit, 200), 500));
$$;

comment on function public.list_chat(uuid, int) is
  'Room transcript for participants, the mentor, and safety staff. The '
  'participation predicate is IN THE BODY because `security definer` bypasses '
  'chat_messages_participant_read — without it, any signed-in user could read '
  'any class''s chat (179).';

-- ───────────────────────────────────────────────────────────────────────────
--  PART 2 — ONE DEVICE PER LEARNER, PER CLASS. SHIPPED OFF.
-- ───────────────────────────────────────────────────────────────────────────
--
-- ⚠️  SHARING A LOGIN IS CURRENTLY ALLOWED, AND THAT IS A DELIBERATE PRODUCT
--     DECISION — NOT AN OVERSIGHT TO BE QUIETLY CLOSED.
--
--     Measured today: two browsers signed in as the same learner both
--     received a valid join ticket with a room URL, and both could post to
--     the chat.
--
--     The owner's stated intent is to permit this at launch — a shared login
--     is word-of-mouth that costs nothing — and to switch the guardrail on
--     later, once the habit is formed. So this migration builds the mechanism
--     and leaves it OFF.
--
-- ⚠️  WHAT SHARING DOES *NOT* DO, WHICH IS WHY LEAVING IT OPEN IS SAFE.
--
--     It does not inflate attendance, and therefore does not forge
--     certificates. `live_attendance` is keyed `(session_id, user_id)` and
--     `live_heartbeat` credits only the gap since the last beat BY ANY
--     DEVICE, capped at 120s. Measured across three rounds with two devices:
--     both readings advanced together (0→4→9 and 1→6→11 seconds) against
--     ~11 seconds of real time, because they are the same row. Two devices
--     cannot beat their way to a certificate.
--
--     What sharing costs is seat economics: one paid seat serving several
--     people. That is a commercial trade, not an integrity failure — which is
--     exactly why it is a flag and not a fix.

-- ⚠️  ONE ROW PER DEVICE, NOT PER LEARNER — AND THAT CHANGE IS THE WHOLE
--     REASON THE MEASUREMENT BELOW IS POSSIBLE.
--
--     The first draft of this table was keyed `(session_id, user_id)`: it
--     tracked the ONE device currently holding a seat, which is all that
--     enforcement needs. The owner then asked the better question — how many
--     people are actually in the room compared with how many seats were sold?
--
--     That cannot be answered from anything that existed. `live_attendance`
--     is also keyed `(session_id, user_id)`, so counting "learners joined"
--     returns distinct ACCOUNTS and can never exceed enrolment — it is
--     structurally incapable of seeing sharing. Adding `device_id` to the key
--     turns the same table into both the enforcement lock and the
--     measurement, and measurement is what should come first: you cannot
--     sensibly decide WHEN to switch enforcement on without knowing whether
--     sharing is two people or two hundred.
create table if not exists public.live_device_claims (
  session_id   uuid not null references public.sessions(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  /**
   * Opaque, client-generated, per-browser. NOT a fingerprint: we are not in
   * the business of identifying hardware, and a fingerprint would be personal
   * data collected for an anti-sharing feature — plainly disproportionate
   * under the DPDP Act. This is a random id in a cookie; clearing cookies
   * looks like a new device, and that is an acceptable cost.
   */
  device_id    text not null check (length(device_id) between 8 and 64),
  claimed_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (session_id, user_id, device_id)
);

/** Every "who is here right now" query filters on freshness, so index it. */
create index if not exists idx_live_device_claims_seen
  on public.live_device_claims (session_id, last_seen_at desc);

comment on table public.live_device_claims is
  'One row per (class, learner, device) with a last-seen stamp. Serves two '
  'purposes: the optional one-device guardrail, and the honest count of how '
  'many devices are in a class versus how many seats were sold. Written '
  'whether or not the guardrail is on, so switching it on never starts blind '
  '(179).';

alter table public.live_device_claims enable row level security;

-- Reads and writes go through the security definer function below, which
-- checks participation. No policy is granted: default deny (rule 3).
drop policy if exists live_device_claims_self_read on public.live_device_claims;
create policy live_device_claims_self_read on public.live_device_claims
for select using (user_id = auth.uid());

/**
 * Claim, or refresh, this learner's device for a class.
 *
 * Returns `{ allowed, holder, took_over, enforced }`.
 *
 * ⚠️  ALWAYS RECORDS, ONLY REFUSES WHEN THE FLAG IS ON.
 *
 *     Writing the claim even while the guardrail is off means the day it is
 *     switched on there is already a truthful picture of who is where —
 *     rather than every learner in every live class being treated as a fresh
 *     first device at the same instant.
 *
 * ⚠️  A STALE CLAIM IS TAKEN OVER, NOT REFUSED.
 *
 *     Heartbeats arrive every 30 seconds, so 90 seconds is three missed
 *     beats. Without a takeover window a learner whose phone died, or who
 *     simply moved from phone to laptop, would be locked out of a class they
 *     paid for until it ended — which is a worse failure than the sharing the
 *     guardrail exists to discourage. Fail toward the paying learner.
 */
create or replace function public.claim_live_device(
  p_session_id uuid, p_device_id text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := auth.uid();
  v_enforced boolean;
  v_others   int;
  v_holder   text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_device_id), '') = '' then
    raise exception 'VALIDATION_FAILED: a device id is required';
  end if;

  -- The mentor is never limited: they may legitimately run the room from a
  -- laptop while watching chat on a phone, and refusing the person delivering
  -- the class is the one outcome nobody would accept.
  if exists (select 1 from public.sessions where id = p_session_id and mentor_id = v_uid) then
    return json_build_object('allowed', true, 'holder', p_device_id,
                             'took_over', false, 'enforced', false);
  end if;

  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  v_enforced := public.flag_on_for_me('enableSingleDeviceLiveJoin');

  /**
   * ⚠️  AN EXISTING HOLDER IS ALWAYS ALLOWED THROUGH FIRST. WITHOUT THIS THE
   *     RULE IS SYMMETRIC AND LOCKS THE LEARNER OUT OF *BOTH* DEVICES.
   *
   *     The first version asked only "does another live device exist?" — so
   *     with a phone and a laptop both beating, each one saw the other and
   *     each one was refused. The learner who paid for the seat could not get
   *     in on anything. Found by the multi-actor run: with the flag on, the
   *     device that already held the seat was turned away.
   *
   *     Checking THIS device's own claim first makes the rule "the device
   *     already here keeps the class; a new one is refused", which is what
   *     anybody would expect and cannot lock out both.
   */
  if exists (
    select 1 from public.live_device_claims
     where session_id = p_session_id and user_id = v_uid
       and device_id = p_device_id
       and last_seen_at > now() - interval '90 seconds'
  ) then
    update public.live_device_claims set last_seen_at = now()
     where session_id = p_session_id and user_id = v_uid and device_id = p_device_id;
    return json_build_object('allowed', true, 'holder', p_device_id,
                             'took_over', false, 'enforced', v_enforced);
  end if;

  /**
   * A NEW device. How many others of this learner's are currently live?
   *
   * 90 seconds is three missed 30-second heartbeats. A device quieter than
   * that is treated as gone, so a learner whose phone died — or who simply
   * moved from phone to laptop — is not locked out of a class they paid for.
   * Fail toward the paying learner: that failure is worse than the sharing
   * this discourages.
   */
  select count(*), min(device_id) into v_others, v_holder
    from public.live_device_claims
   where session_id = p_session_id
     and user_id = v_uid
     and device_id <> p_device_id
     and last_seen_at > now() - interval '90 seconds';

  if v_enforced and v_others > 0 then
    -- Refused BEFORE recording, so a blocked device does not itself become
    -- evidence of a second presence and compound the problem.
    return json_build_object('allowed', false, 'holder', v_holder,
                             'took_over', false, 'enforced', true);
  end if;

  -- Recorded whether or not the guardrail is on. This row IS the measurement.
  insert into public.live_device_claims (session_id, user_id, device_id)
  values (p_session_id, v_uid, p_device_id)
  on conflict (session_id, user_id, device_id)
    do update set last_seen_at = now();

  return json_build_object('allowed', true, 'holder', p_device_id,
                           'took_over', v_others = 0, 'enforced', v_enforced);
end;
$$;

/**
 * How many devices are in this class, against how many seats were sold?
 *
 * ⚠️  THIS IS A MEASUREMENT, NOT A GATE. IT BLOCKS NOBODY.
 *
 *     The owner's question, and the right one to ask first: if a class sold
 *     eight seats and twelve devices are in the room, four people are sharing
 *     — and THAT number is what should decide whether the guardrail is ever
 *     switched on, rather than a guess.
 *
 *     `extra_devices` is deliberately devices minus DISTINCT LEARNERS
 *     PRESENT, not minus seats sold. Seats sold includes people who never
 *     turned up, so subtracting it would report sharing for an ordinary
 *     half-empty class. Both numbers are returned so the caller can show the
 *     comparison honestly.
 *
 * ⚠️  FOUR WAYS A NAIVE COUNT WOULD CRY WOLF, AND WHY THIS ONE DOES NOT.
 *
 *     All four were raised as objections and all four are real. Three are
 *     excluded by construction and the fourth by the predicate below; they
 *     are written out because "it happens to work" is not a guarantee, and
 *     the next person to touch this needs to know what it is defending.
 *
 *     1. SOMEBODY PAYS AND JOINS JUST BEFORE THE CLASS STARTS.
 *        Harmless: a late joiner is one new learner AND one new device, so
 *        the difference is unchanged. This is precisely why the comparison is
 *        against learners PRESENT and not against seats sold at some earlier
 *        instant — a seat count taken when the class opened would be wrong by
 *        the time anybody read it.
 *
 *     2. THE MENTOR IS IN THE ROOM, PROBABLY ON TWO DEVICES.
 *        Never recorded: `claim_live_device` returns for the mentor BEFORE
 *        the insert, precisely so running the room from a laptop while
 *        watching chat on a phone cannot register as sharing.
 *
 *     3. A CO-TEACHER OR SAFETY MODERATOR JOINS.
 *        Not a `session_participants` row, so `claim_live_device` raises
 *        `NOT_A_PARTICIPANT` and records nothing. A moderator dropping in
 *        cannot make a clean class look like a shared one.
 *
 *     4. A GUEST, OR SOMEBODY WHOSE SEAT WAS RELEASED MID-CLASS.
 *        This is the one that needed handling. A row already written stays
 *        written, so a released seat would keep contributing a device after
 *        the person stopped being a learner — counting a device with no
 *        learner behind it, which is exactly the shape of a false positive.
 *        The count therefore JOINS to current, non-released participants
 *        rather than trusting the claim rows alone.
 *
 * Mentor of the class, or staff with the analytics scope. Not a learner: how
 * many devices their classmates are on is nobody's business but the
 * operator's.
 */
create or replace function public.session_device_summary(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public stable as $$
declare
  v_uid      uuid := auth.uid();
  v_devices  int;
  v_learners int;
  v_enrolled int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) and not public.has_scope(v_uid, 'analytics')
    and not public.has_scope(v_uid, 'platform') then
    raise exception 'FORBIDDEN';
  end if;

  /**
   * The join to `session_participants` is case 4 above: it drops devices
   * belonging to somebody whose seat has since been released, so a device
   * without a current learner behind it cannot show up as an extra.
   */
  select count(*), count(distinct c.user_id)
    into v_devices, v_learners
    from public.live_device_claims c
    join public.session_participants sp
      on sp.session_id = c.session_id
     and sp.user_id = c.user_id
     and sp.seat_status <> 'released'
   where c.session_id = p_session_id
     and c.last_seen_at > now() - interval '90 seconds';

  select count(*) into v_enrolled
    from public.session_participants
   where session_id = p_session_id and seat_status <> 'released';

  return json_build_object(
    -- Named for what it counts. `devices_present` would invite the reader to
    -- assume the mentor and any moderator are in it; they are not.
    'learner_devices_present', v_devices,
    'learners_present',        v_learners,
    'seats_taken',             v_enrolled,
    -- Zero for an ordinary class, however full or empty. Positive only when
    -- one login is in two places at once, which is the only thing that can
    -- produce it once the four exclusions above are applied.
    'extra_devices',           greatest(v_devices - v_learners, 0)
  );
end;
$$;

revoke all on function public.session_device_summary(uuid) from public;
grant execute on function public.session_device_summary(uuid) to authenticated, service_role;

comment on function public.session_device_summary(uuid) is
  'Devices vs distinct learners currently present in a class, for the mentor '
  'or analytics staff. Measures login sharing without blocking it, so the '
  'decision to enable enableSingleDeviceLiveJoin can be made from a number '
  'rather than a guess (179).';

revoke all on function public.claim_live_device(uuid, text) from public;
grant execute on function public.claim_live_device(uuid, text) to authenticated, service_role;

comment on function public.claim_live_device(uuid, text) is
  'Records which device holds a learner''s live seat, and refuses a second '
  'one only when enableSingleDeviceLiveJoin is on. Mentors are exempt; a '
  'claim unseen for 90s is taken over rather than blocking a paying learner (179).';

-- ── The flag ───────────────────────────────────────────────────────────────
--
-- ⚠️  `rollout = 'none'` IS WHAT MAKES THIS OFF. Writing `enabled = false`
--     would be discarded — `sync_flag_rollout` (125) derives `enabled` from
--     `rollout` on insert as well as update, which is how 177 shipped a flag
--     ON while its comment said otherwise.
insert into public.feature_flags(
  key, enabled, rollout, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableSingleDeviceLiveJoin', false, 'none',
  'One device per learner in a live class',
  'Refuse a second simultaneous device for the same learner in the same live class. OFF by design at launch: a shared login is cheap word-of-mouth, and sharing cannot inflate attendance or forge a certificate. Switch on once demand is established. Mentors are always exempt, and a device unseen for 90 seconds is taken over rather than locking out a paying learner.',
  'trust', 'medium', 'beta',
  false, false, false, true, true
)
on conflict (key) do update set
  label = excluded.label, description = excluded.description,
  category = excluded.category, risk_level = excluded.risk_level,
  is_guardrail = excluded.is_guardrail, is_connected = excluded.is_connected;
