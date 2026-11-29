-- ═══════════════════════════════════════════════════════════════════════
--  109 — THE PARTNER FEED LEAKED A PERMANENT LEARNER ID, AND SHOWED
--        NOTHING WHEN NOBODY HAD OPTED IN
--
--  TWO FIXES, ONE FUNCTION.
--
--  ⚠️  (a) PRIVACY. `mentor_opportunity_feed` returned
--
--            select 'learner'::text kind, s.user_id::text entity_id, ...
--
--      `entity_id` carried the learner's PERMANENT profiles.id. The opaque
--      identifier existed and was used correctly two columns away —
--      `jsonb_build_object('searchSignalId', s.id, ...)` — so the design was
--      present and this one column bypassed it.
--
--      Why it matters: a search signal EXPIRES IN 30 DAYS. A user id never
--      does. A partner recording entity_id can correlate that learner across
--      topics, across sessions, and after they revoke discovery entirely.
--
--      And nothing needed it. `send_partner_learning_invite(p_search_signal_id,
--      ...)` takes the SIGNAL id — the only action this feed leads to never
--      touches entity_id.
--
--      The surrounding code shows the intent was the opposite: the name is
--      withheld ('Opted-in learner'), href points at /mentor/demand rather
--      than a learner page. Real care was taken to keep the learner
--      pseudonymous while the primary key shipped in the adjacent column.
--
--  ⚠️  (b) LIQUIDITY. The feed is gated on SIX conjunctive conditions
--      (partner home flag, discovery flag, learner opt-in, unexpired signal,
--      domain match, no block either way). On a young platform that returns
--      ZERO ROWS — and an empty feed is indistinguishable from no demand.
--      A mentor who opens an empty dashboard twice stops opening it, and
--      mentor supply is the scarce side of this marketplace.
--
--      Anonymity was never the liquidity problem; it is the least
--      restrictive of the six. The fix is to show demand that needs no
--      identity at all.
-- ═══════════════════════════════════════════════════════════════════════

-- ── (a) entity_id becomes the expiring signal id ──────────────────────
--  Recreated in full rather than patched: the union in the middle makes a
--  partial replacement unreadable, and a money/privacy function is a bad
--  place to be clever.
create or replace function public.mentor_opportunity_feed(p_limit int default 20, p_offset int default 0)
returns table(kind text,entity_id text,title text,subtitle text,href text,match_score smallint,rank_reasons text[],metadata jsonb,total_count bigint)
language sql stable security definer set search_path=public as $$
 with me as (
   select auth.uid() uid,
    coalesce((select enabled from public.feature_flags_for_current_user('mentor') where key='enablePersonalizedPartnerHome'),false) home_on,
    coalesce((select enabled from public.feature_flags_for_current_user('mentor') where key='enablePartnerLearnerDiscovery'),false) learner_on,
    coalesce((select enabled from public.feature_flags_for_current_user('mentor') where key='enableProfileMatchScores'),false) score_on
 ), domains as (select * from public.mentor_domain_evidence((select uid from me))),
 campaigns as (
  select 'campaign'::text kind,c.id::text entity_id,c.title,(select count(*)::text from public.campaign_members cm where cm.campaign_id=c.id)||' learners gathering' subtitle,
    '/campaigns/'||c.id::text href,
    least(100,55+least(25,(select count(*)::int*5 from public.campaign_members cm where cm.campaign_id=c.id))+case when c.status='open_to_mentors' then 15 else 5 end)::smallint score,
    array_remove(array['matches your verified field',case when c.status='open_to_mentors' then 'the group is ready for a Learning Partner' end],null) reasons,
    jsonb_build_object('verticalKey',c.vertical_key,'status',c.status,'learnerCount',(select count(*) from public.campaign_members cm where cm.campaign_id=c.id)) metadata
  from public.campaigns c cross join me
  cross join lateral public.learning_domain_from_text(c.vertical_key||' '||c.title||' '||coalesce(c.description,'')) d
  where me.home_on and c.status in('gathering_learners','open_to_mentors') and c.expires_at>now()
    and exists(select 1 from domains md where md.domain_key=d.domain_key)
 ), learners as (
  -- ⚠️  entity_id is s.id — the EXPIRING SIGNAL id, not s.user_id.
  --     This is the whole point of the migration. It is also what
  --     send_partner_learning_invite() consumes, so the feed and the action
  --     now speak the same identifier.
  select 'learner'::text kind,s.id::text entity_id,
    coalesce(case when cp.public_enabled and p.username is not null then p.full_name end,'Opted-in learner') title,
    left(s.query_text,120) subtitle,
    case when cp.public_enabled and p.username is not null then '/learners/'||p.username else '/mentor/demand' end href,
    least(100,60 + case when s.last_searched_at>now()-interval '7 days' then 20 else 8 end + case when pref.allow_session_invites then 10 else 0 end)::smallint score,
    array_remove(array['their current need matches your verified field',case when s.last_searched_at>now()-interval '7 days' then 'recent learning intent' end,case when pref.allow_session_invites then 'open to relevant class invitations' end],null) reasons,
    jsonb_build_object('searchSignalId',s.id,'activityBand',case when pref.show_activity_band then public.learner_activity_band(s.user_id) else null end,'allowInvites',pref.allow_session_invites,'query',s.query_text,'verticalKey',s.vertical_key,'publicUsername',case when cp.public_enabled then p.username else null end) metadata
  from public.learner_search_signals s
  join public.learner_partner_discovery_preferences pref on pref.user_id=s.user_id and pref.discoverable_to_partners
  join public.profiles p on p.id=s.user_id
  left join public.learner_credential_profiles cp on cp.user_id=s.user_id
  cross join me
  cross join lateral public.learning_domain_from_text(coalesce(s.vertical_key,'')||' '||s.query_text) d
  where me.home_on and me.learner_on and s.expires_at>now() and s.user_id<>me.uid
    and exists(select 1 from domains md where md.domain_key=d.domain_key)
    and not exists(select 1 from public.user_blocks b where (b.blocker_id=me.uid and b.blocked_id=s.user_id) or (b.blocker_id=s.user_id and b.blocked_id=me.uid))
 ), all_rows as (select * from campaigns union all select * from learners), ranked as (
  select a.*,count(*) over() total_count from all_rows a order by a.score desc,a.title
 -- Same missing aliases as 103: the CTEs emit score and easons; the
 -- return type calls them match_score and ank_reasons. Copied forward
 -- twice, so the same defect appears in three migrations.
 ) select kind,entity_id,title,subtitle,href,
     score as match_score, reasons as rank_reasons,
     metadata,total_count from ranked
 limit greatest(1,least(coalesce(p_limit,20),50)) offset greatest(0,coalesce(p_offset,0));
$$;

-- ── (b) Aggregate demand: no identity required ────────────────────────
/**
 * What learners in this partner's verified domains are searching for, as
 * counts.
 *
 * ⚠️  DELIBERATELY NEEDS NO OPT-IN, because it identifies nobody. A partner
 *     sees "14 learners searched answer writing this week; 3 are open to
 *     invitations" — which is a stronger recruitment signal than three
 *     anonymous cards, and is available on day one when the opt-in rate is
 *     still zero.
 *
 *     `min_learners` is the disclosure floor: a bucket of one is a person.
 *     Below the floor the row is not returned at all rather than returned
 *     with a masked count, because a visible "fewer than 3" is still a
 *     signal about a small group.
 *
 *  It also answers the question an empty feed cannot: whether there is no
 *  demand, or demand that has not opted in. Those need different responses
 *  from the operator and looked identical in V16.
 */
create or replace function public.partner_demand_summary(p_days int default 30, p_min_learners int default 3)
returns table(
  query_term text,
  vertical_key text,
  learner_count int,
  open_to_invites int,
  most_recent timestamptz
)
language sql stable security definer set search_path=public as $$
  with me as (select auth.uid() uid),
  domains as (select * from public.mentor_domain_evidence((select uid from me)))
  select
    lower(left(trim(s.query_text),80)) as query_term,
    s.vertical_key,
    count(distinct s.user_id)::int as learner_count,
    count(distinct s.user_id) filter (where pref.allow_session_invites)::int as open_to_invites,
    max(s.last_searched_at) as most_recent
  from public.learner_search_signals s
  left join public.learner_partner_discovery_preferences pref on pref.user_id = s.user_id
  cross join me
  cross join lateral public.learning_domain_from_text(coalesce(s.vertical_key,'')||' '||s.query_text) d
  where s.last_searched_at > now() - make_interval(days => greatest(1, least(coalesce(p_days,30), 180)))
    and s.user_id <> me.uid
    and exists (select 1 from domains md where md.domain_key = d.domain_key)
  group by 1, 2
  having count(distinct s.user_id) >= greatest(3, coalesce(p_min_learners,3))
  order by learner_count desc, most_recent desc
  limit 40;
$$;

comment on function public.partner_demand_summary(int,int) is
  'Aggregate, identity-free demand for a partner''s verified domains. Needs no learner opt-in because it names nobody, and has a hard floor of 3 distinct learners per row so a bucket can never be a person.';
