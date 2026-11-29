-- ═══════════════════════════════════════════════════════════════════════
--  065's `list_questions` FAILS ON EVERY CALL: `column reference "id" is ambiguous`
-- ═══════════════════════════════════════════════════════════════════════
--  `list_questions` is what `src/lib/db/repositories/discovery.ts` calls to
--  render the questions panel, and the class page calls it on every view.
--  Two of its statements reference `sessions.id` unqualified:
--
--      if not exists (select 1 from public.sessions where id = p_session_id)
--      select exists(select 1 from public.sessions
--                     where id = p_session_id and mentor_id = v_uid)
--
--  The function is `returns table (id uuid, body text, …)`, so `id` is ALSO
--  an OUTPUT PARAMETER NAME. Inside a plpgsql body, an unqualified `id`
--  therefore matches both the output variable and the column, and Postgres
--  refuses:
--
--      ERROR:  column reference "id" is ambiguous
--      DETAIL: It could refer to either a PL/pgSQL variable or a table column.
--
--  ⚠️  THE CONSEQUENCE IS A 500 ON THE CLASS PAGE, FOR EVERY VISITOR.
--
--      Not a degraded panel — `assertOk` throws, `SessionPage` propagates,
--      and `GET /sessions/<id>` answers 500. Pre-join questions, the whole
--      "ask before you pay" mechanic, are unreachable. Learners cannot see
--      a paid class at all.
--
--  ⚠️  WHY NOTHING CAUGHT IT UNTIL NOW.
--
--      `create function` validates a plpgsql body syntactically and never
--      resolves its identifiers, so all 169 migrations applied clean and
--      `npm run db:pglite` was green — the same blind spot that let
--      migration 164 ship a function that could not run. And
--      `DB_DRIVER=mock` reimplements `list_questions` in TypeScript, where
--      there is no SQL scope to be ambiguous about, so every offline test
--      passed.
--
--      It was found the first time the real UI was pointed at real Postgres
--      (`DB_DRIVER=pglite`), which is precisely what that driver is for.
--      This is the SECOND deploy-blocker of this exact class; the register
--      already carries "An unqualified column name resolves against the
--      INNERMOST scope" from migration 070.
--
--  The fix is an alias on each `sessions` reference. Nothing else changes —
--  the body below is 065's, byte for byte, apart from those two statements.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.list_questions(p_session_id uuid)
returns table (
  id uuid, body text, anonymous boolean, asker_name text, asker_id uuid,
  upvotes int, answer text, answered_at timestamptz, voted boolean,
  question_kind text, mine boolean, can_vote boolean, moderation_status text,
  created_at timestamptz
)
language plpgsql security definer set search_path = public stable as $$
declare
  v_uid uuid:=auth.uid(); v_is_participant boolean:=false; v_is_mentor boolean:=false;
  v_questions_enabled boolean:=false; v_prejoin_enabled boolean:=false;
begin
  -- `s.id`, not `id`: unqualified, it collides with the output column `id`.
  if not exists (select 1 from public.sessions s where s.id=p_session_id) then raise exception 'NOT_FOUND'; end if;
  if v_uid is not null then
    select exists(select 1 from public.session_participants
      where session_id=p_session_id and user_id=v_uid and seat_status <> 'released') into v_is_participant;
    -- Same collision here.
    select exists(select 1 from public.sessions s where s.id=p_session_id and s.mentor_id=v_uid) into v_is_mentor;
  end if;
  v_questions_enabled:=public.question_feature_enabled(
    'enableSessionQuestions',case when v_is_mentor then 'mentor' else 'learner' end
  );
  if not v_questions_enabled then return; end if;
  v_prejoin_enabled:=public.question_feature_enabled(
    'enablePreJoinQuestions',case when v_is_mentor then 'mentor' else 'learner' end
  );

  return query
  select q.id,q.body,
         case when q.question_kind='pre_join' then true else q.anonymous end,
         case
           when q.question_kind='pre_join' then null
           when q.anonymous then null
           when v_is_participant or v_is_mentor then p.full_name
           else null
         end,
         case
           when q.asked_by=v_uid then q.asked_by
           when q.question_kind='participant' and not q.anonymous and (v_is_participant or v_is_mentor) then q.asked_by
           else null
         end,
         q.upvotes,q.answer,q.answered_at,
         exists(select 1 from public.question_votes v where v.question_id=q.id and v.user_id=v_uid),
         q.question_kind,q.asked_by=v_uid,
         v_uid is not null and q.asked_by<>v_uid and (
           (q.question_kind='participant' and v_is_participant)
           or
           (q.question_kind='pre_join' and exists(select 1 from public.role_memberships r
              where r.user_id=v_uid and r.role='learner' and r.status='active'))
         ),
         q.moderation_status,q.created_at
    from public.session_questions q
    join public.profiles p on p.id=q.asked_by
   where q.session_id=p_session_id
     and q.moderation_status='visible'
     and (q.question_kind<>'pre_join' or v_prejoin_enabled)
     and (
       v_is_participant or v_is_mentor
       or q.asked_by=v_uid
       or (q.question_kind='pre_join' and q.answer is not null)
     )
   order by case when q.answer is null then 0 else 1 end,q.upvotes desc,q.created_at;
end;
$$;

comment on function public.list_questions(uuid) is
'Questions visible to the caller for a class. 065 referenced sessions.id unqualified inside a function whose returns-table also declares `id`, so every call raised "column reference id is ambiguous" and the class page answered 500; 170 aliases the two sessions references.';
