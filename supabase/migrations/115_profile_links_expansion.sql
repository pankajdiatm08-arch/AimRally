-- ═══════════════════════════════════════════════════════════════════════
--  115 — PROFILE LINKS: KAGGLE, CREDLY, RESEARCHGATE, AND A GENERIC
--  "WEBSITE" TIER FOR A PERSONAL SITE, THESIS PDF OR DEGREE CERTIFICATE —
--  FOR BOTH MENTOR AND LEARNER
--
--  Both `mentor_profile_links` (012) and `learner_profile_links` (071)
--  already exist as two DELIBERATELY separate features — a mentor's links
--  sit on a public verified profile and are admin-reviewed before they are
--  visible to anyone; a learner's are self-declared and visible
--  immediately if the learner chooses to publish them. That split reflects
--  a real difference in what the two links mean, so this widens both
--  tables in parallel rather than merging them.
--
--  ⚠️  A "WEBSITE" LINK IS NOT A RELAXED ALLOWLIST. `src/lib/mentors/links.ts`
--      already explains the two-tier model in full — the short version:
--      the actual risks (disintermediation via a payment/messaging link,
--      phishing via a shortener) are still fully blocked for a website
--      link exactly as they are for a named platform. What changes is
--      refusing to ALSO block content that poses neither risk merely for
--      not matching a specific brand's fixed URL shape — a PhD thesis PDF
--      has no "allowlisted host" to belong to.
--
--  ⚠️  THE MENTOR ALLOWLIST ITSELF STAYS TYPESCRIPT-ONLY, DELIBERATELY,
--      MATCHING 012's OWN DESIGN. `mentor_profile_links` has never had a
--      per-platform SQL validator — only a plain `platform in (...)`
--      shape check — because the real validation is unit-tested pure
--      functions in `src/lib/mentors/links.ts`, invoked by the API route
--      before the insert. This migration only widens the SQL-level shape
--      check to match the new platform list; the substantive rules
--      (allowlist, path shape, shortener/payment refusal) live in that
--      file, unchanged in kind, extended in the previous commit.
--
--  ⚠️  ADDS THE FEATURE FLAG MENTOR LINKS NEVER HAD. `enableLearnerProfileLinks`
--      (071) has existed since the learner side shipped; the mentor side
--      (012) has been hard-coded always-on since it was built, with no
--      flag at all. `enableMentorProfileLinks` defaults to the same `true`
--      the feature has always effectively had — this is additive, not a
--      behaviour change — but now an operator can turn it off without a
--      deploy, same as every other feature in this codebase.
--
--  ⚠️  NO PER-AUDIENCE OVERRIDE ON THAT FLAG — MASTER SWITCH ONLY, AND THAT
--      IS DELIBERATE. `learner_enabled=false` looks right for a
--      mentor-facing feature and is actively wrong here. Flags resolve
--      against the caller's ACTIVE role (`feature_flags_for_current_user`),
--      and `active_role` is a hint that defaults to the first membership
--      held — so a dual-role human (learner AND verified mentor, the
--      identity model's whole premise) resolving as `learner` got
--      FEATURE_DISABLED from `/api/mentor/links` and "Not available yet" on
--      `/mentor/links`, while a mentor-only account on the same code path
--      succeeded. Verified live against the mock driver: 403 as `dual`, 201
--      as `mentor3`. The route already requires the mentor role and a
--      `verified_title`, so audience gating adds no protection — only that
--      false negative. The same reasoning applies in reverse to the learner
--      side, which is why 071's RPC resolves its flag for the `learner`
--      audience explicitly rather than for whatever role is active.
--
--  ⚠️  THE LEARNER LINK VALIDATOR GETS THE SAME SHORTENER/PAYMENT/MESSAGING
--      CHECK THE MENTOR ONE HAS ALWAYS HAD. `learner_profile_link_host`
--      only ever checked https-shape and private-IP literals — a learner
--      could add a `bit.ly` or `wa.me` link today with nothing to stop it.
--      Found while extending both validators for the same new link types;
--      fixed here rather than left inconsistent, since building a
--      `website`-category link for learners without this check would be
--      building the exact gap the mentor side was designed to close.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.mentor_profile_links drop constraint if exists mentor_profile_links_platform_check;
alter table public.mentor_profile_links add constraint mentor_profile_links_platform_check
  check (platform in ('linkedin','youtube','github','x','kaggle','credly','researchgate','website'));

-- One slot per named platform (7) plus one spare for a second website link —
-- matches MAX_PROFILE_LINKS in src/lib/mentors/links.ts exactly.
create or replace function public.enforce_profile_link_limit()
returns trigger
language plpgsql
as $$
declare v_count int;
begin
  select count(*) into v_count
  from public.mentor_profile_links
  where user_id = new.user_id
    and status in ('pending_review','approved')
    and id <> new.id;

  if v_count >= 8 then
    raise exception 'LINK_LIMIT_REACHED: a mentor may have at most 8 profile links';
  end if;

  return new;
end;
$$;

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enableMentorProfileLinks',true,
  'A verified mentor may add off-platform profile links (LinkedIn, YouTube, GitHub, X, Kaggle, Credly, ResearchGate, or a generic personal website) to their public profile. Every link is admin-reviewed before it becomes visible.',
  'Mentor profile links','trust','medium','active',
  null,null,true,true,true
) on conflict(key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
-- `enabled` and the audience columns are deliberately absent from the update
-- clause: a re-run must not clobber a toggle an operator set at runtime.

alter table public.learner_profile_links drop constraint if exists learner_profile_links_kind_check;
alter table public.learner_profile_links add constraint learner_profile_links_kind_check
  check (kind in (
    'linkedin','github','portfolio','company','credly','institution','other',
    'kaggle','youtube','researchgate'
  ));

-- Same shortener/payment/messaging refusal `src/lib/mentors/links.ts`'s
-- `checkUnsafeHost` already applies to mentor links — kept as a bounded,
-- representative list here (SQL cannot import that TypeScript module, the
-- same reason `offline_text_flagged` (076) carries its own independent
-- regex list rather than sharing one with anything in src/).
create or replace function public.learner_profile_link_host(p_url text)
returns text language plpgsql immutable as $$
declare v_host text; v_label text;
begin
  if p_url is null or p_url !~ '^https://[^[:space:]]+$' or p_url ~ '^https://[^/@]+:[^/@]+@' then
    raise exception 'VALIDATION_FAILED';
  end if;
  v_host:=lower(split_part(split_part(trim(p_url),'://',2),'/',1));
  -- No local/private literal hosts. These links are never fetched by the
  -- server, but accepting them would still create misleading public proof.
  if v_host in ('localhost','localhost.localdomain')
     or v_host ~ '^(127\\.|0\\.|10\\.|192\\.168\\.|169\\.254\\.)'
     or v_host ~ '^172\\.(1[6-9]|2[0-9]|3[01])\\.'
     or v_host ~ '^\\[?::1\\]?$' then
    raise exception 'VALIDATION_FAILED';
  end if;
  if v_host in (
    'bit.ly','tinyurl.com','t.co','goo.gl','ow.ly','is.gd','buff.ly','rebrand.ly',
    'cutt.ly','shorturl.at','rb.gy','s.id','tiny.cc','lnkd.in','youtu.be','git.io',
    'wa.me','api.whatsapp.com','chat.whatsapp.com','web.whatsapp.com',
    't.me','telegram.me','telegram.dog','m.me','signal.me',
    'paypal.me','paypal.com','razorpay.com','rzp.io','instamojo.com','cashfree.com',
    'phonepe.com','paytm.com','pay.google.com','buymeacoffee.com','patreon.com',
    'ko-fi.com','cash.app','venmo.com','stripe.com','gumroad.com','topmate.io'
  ) then
    raise exception 'VALIDATION_FAILED: shortened, payment or messaging links are not accepted';
  end if;
  foreach v_label in array string_to_array(v_host,'.') loop
    if v_label in ('pay','pays','payment','payments','checkout','billing','invoice','donate','donations','tip','tips','upi','wallet','wa','whatsapp') then
      raise exception 'VALIDATION_FAILED: shortened, payment or messaging links are not accepted';
    end if;
  end loop;
  return v_host;
end;$$;

create or replace function public.save_learner_profile_link(
  p_id uuid,p_kind text,p_label text,p_url text,p_public_enabled boolean
) returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_id uuid; v_host text; v_existing public.learner_profile_links%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.learner_credential_flag_on('enableLearnerProfileLinks','learner') then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if p_kind not in ('linkedin','github','portfolio','company','credly','institution','other','kaggle','youtube','researchgate') then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_label,''))) not between 2 and 100 then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_url,'')))>1000 then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(p_public_enabled,false) and not public.learner_credential_flag_on('enablePublicLearnerProfiles','learner') then raise exception 'FEATURE_DISABLED'; end if;
  v_host:=public.learner_profile_link_host(trim(p_url));

  if p_id is null then
    if (select count(*) from public.learner_profile_links where learner_id=v_uid)>=20 then raise exception 'RATE_LIMITED'; end if;
    insert into public.learner_profile_links(learner_id,kind,label,url,host,public_enabled)
    values(v_uid,p_kind,trim(p_label),trim(p_url),v_host,coalesce(p_public_enabled,false))
    returning id into v_id;
  else
    select * into v_existing from public.learner_profile_links where id=p_id and learner_id=v_uid for update;
    if not found then raise exception 'NOT_FOUND'; end if;
    update public.learner_profile_links set kind=p_kind,label=trim(p_label),url=trim(p_url),host=v_host,
      public_enabled=coalesce(p_public_enabled,false),
      verification_status=case when url is distinct from trim(p_url) then 'pending' else verification_status end,
      verified_by=case when url is distinct from trim(p_url) then null else verified_by end,
      verified_at=case when url is distinct from trim(p_url) then null else verified_at end,
      reviewer_note=case when url is distinct from trim(p_url) then null else reviewer_note end
    where id=p_id returning id into v_id;
  end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'learner',case when p_id is null then 'learner_profile_link.created' else 'learner_profile_link.updated' end,
    'learner_profile_link',v_id::text,jsonb_build_object('kind',p_kind,'host',v_host,'public_enabled',coalesce(p_public_enabled,false)));
  return json_build_object('id',v_id);
end;$$;
