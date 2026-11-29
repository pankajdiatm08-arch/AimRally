-- 092 - Webinar audience engagement. Q&A is distinct from chat; polls are bounded and auditable.
create table public.webinar_questions(
 id uuid primary key default gen_random_uuid(),session_id uuid not null references public.sessions(id) on delete cascade,
 asked_by uuid not null references public.profiles(id) on delete cascade,body text not null check(length(trim(body)) between 3 and 500),
 status text not null default 'open' check(status in ('open','answered','hidden')),answer text,answered_by uuid references public.profiles(id),answered_at timestamptz,
 hidden_reason text,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table public.webinar_question_votes(question_id uuid not null references public.webinar_questions(id) on delete cascade,user_id uuid not null references public.profiles(id) on delete cascade,created_at timestamptz not null default now(),primary key(question_id,user_id));
create table public.webinar_polls(
 id uuid primary key default gen_random_uuid(),session_id uuid not null references public.sessions(id) on delete cascade,created_by uuid not null references public.profiles(id),
 question text not null check(length(trim(question)) between 3 and 300),options_json jsonb not null check(jsonb_typeof(options_json)='array' and jsonb_array_length(options_json) between 2 and 8),
 status text not null default 'draft' check(status in ('draft','open','closed')),anonymous_results boolean not null default true,created_at timestamptz not null default now(),opened_at timestamptz,closed_at timestamptz
);
create table public.webinar_poll_responses(poll_id uuid not null references public.webinar_polls(id) on delete cascade,user_id uuid not null references public.profiles(id) on delete cascade,option_index int not null check(option_index between 0 and 7),created_at timestamptz not null default now(),primary key(poll_id,user_id));
create index idx_webinar_questions_session on public.webinar_questions(session_id,status,created_at desc);
create trigger trg_touch_webinar_questions before update on public.webinar_questions for each row execute function public.touch_updated_at();
alter table public.webinar_questions enable row level security; alter table public.webinar_question_votes enable row level security; alter table public.webinar_polls enable row level security; alter table public.webinar_poll_responses enable row level security;
create policy webinar_q_party on public.webinar_questions for select using(public.is_session_party(session_id));
create policy webinar_votes_self on public.webinar_question_votes for select using(user_id=auth.uid());
create policy webinar_poll_party on public.webinar_polls for select using(public.is_session_party(session_id));
create policy webinar_poll_response_self on public.webinar_poll_responses for select using(user_id=auth.uid());
create policy webinar_q_no_direct_write on public.webinar_questions for insert with check(false); create policy webinar_poll_no_direct_write on public.webinar_polls for insert with check(false);

create or replace function public.ask_webinar_question(p_session_id uuid,p_body text) returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid; v_limit json; begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
 if not exists(select 1 from public.feature_flags_for_current_user() where key='enableWebinarQna' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 if not public.is_session_party(p_session_id) then raise exception 'FORBIDDEN'; end if;
 if not exists(select 1 from public.webinar_settings where session_id=p_session_id and qna_enabled) then raise exception 'FEATURE_DISABLED'; end if;
 select public.consume_rate_limit('webinar_question',auth.uid()::text||':'||p_session_id::text,5,60) into v_limit; if coalesce((v_limit->>'allowed')::boolean,false)=false then raise exception 'RATE_LIMITED'; end if;
 if public.offline_text_flagged(p_body) then raise exception 'OFFPLATFORM_CONTACT_NOT_ALLOWED'; end if;
 insert into public.webinar_questions(session_id,asked_by,body) values(p_session_id,auth.uid(),trim(p_body)) returning id into v_id; return v_id; end; $$;

create or replace function public.vote_webinar_question(p_question_id uuid,p_voted boolean) returns void language plpgsql security definer set search_path=public as $$ declare v_session uuid; begin
 select session_id into v_session from public.webinar_questions where id=p_question_id and status<>'hidden'; if v_session is null or not public.is_session_party(v_session) then raise exception 'FORBIDDEN'; end if;
 if p_voted then insert into public.webinar_question_votes(question_id,user_id) values(p_question_id,auth.uid()) on conflict do nothing; else delete from public.webinar_question_votes where question_id=p_question_id and user_id=auth.uid(); end if; end; $$;

create or replace function public.answer_webinar_question(p_question_id uuid,p_answer text) returns void language plpgsql security definer set search_path=public as $$ declare v_session uuid; begin
 if not exists(select 1 from public.feature_flags_for_current_user() where key='enableWebinarQna' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 select session_id into v_session from public.webinar_questions where id=p_question_id; if v_session is null then raise exception 'NOT_FOUND'; end if;
 if not exists(select 1 from public.webinar_presenters where session_id=v_session and user_id=auth.uid() and status='accepted') then raise exception 'FORBIDDEN'; end if;
 if length(trim(coalesce(p_answer,''))) not between 2 and 2000 then raise exception 'VALIDATION_FAILED'; end if;
 update public.webinar_questions set answer=trim(p_answer),status='answered',answered_by=auth.uid(),answered_at=now(),updated_at=now() where id=p_question_id;
 end; $$;

create or replace function public.create_webinar_poll(p_session_id uuid,p_question text,p_options jsonb) returns uuid language plpgsql security definer set search_path=public as $$ declare v_id uuid; begin
 if not exists(select 1 from public.feature_flags_for_current_user() where key='enableWebinarPolls' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 if not exists(select 1 from public.webinar_presenters where session_id=p_session_id and user_id=auth.uid() and status='accepted') then raise exception 'FORBIDDEN'; end if;
 insert into public.webinar_polls(session_id,created_by,question,options_json) values(p_session_id,auth.uid(),trim(p_question),p_options) returning id into v_id; return v_id; end; $$;

create or replace function public.respond_webinar_poll(p_poll_id uuid,p_option_index int) returns void language plpgsql security definer set search_path=public as $$ declare v_session uuid; v_len int; begin
 select session_id,jsonb_array_length(options_json) into v_session,v_len from public.webinar_polls where id=p_poll_id and status='open'; if v_session is null then raise exception 'NOT_FOUND'; end if;
 if not public.is_session_party(v_session) then raise exception 'FORBIDDEN'; end if; if p_option_index<0 or p_option_index>=v_len then raise exception 'VALIDATION_FAILED'; end if;
 insert into public.webinar_poll_responses(poll_id,user_id,option_index) values(p_poll_id,auth.uid(),p_option_index) on conflict(poll_id,user_id) do update set option_index=excluded.option_index,created_at=now(); end; $$;

insert into public.feature_flags(key,enabled,description,label,category,risk_level,lifecycle,learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected)
values
 ('enableWebinarQna',false,'Audience Q&A with voting and presenter answers, separate from fast-moving chat.','Webinar Q&A','delivery','low','active',false,false,false,false,true),
 ('enableWebinarPolls',false,'Bounded presenter-created live polls with one response per attendee.','Webinar polls','delivery','low','active',false,false,false,false,true)
on conflict(key) do update set description=excluded.description,label=excluded.label,is_connected=true;
