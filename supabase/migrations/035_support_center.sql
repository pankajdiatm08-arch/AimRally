-- 035 — Contact centre and deterministic FAQ assistant
create table public.support_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  guest_name text,
  guest_email text,
  category text not null check (category in ('general','account','payments','class','mentor','safety','technical','in_person_request','mentor_replacement','learner_seat_transfer')),
  subject text not null,
  status text not null default 'open' check (status in ('open','waiting_on_user','waiting_on_support','closed')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  context jsonb not null default '{}'::jsonb,
  assigned_to uuid references public.profiles(id) on delete set null,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (user_id is not null or guest_email is not null)
);
create index idx_support_conversations_user on public.support_conversations(user_id,last_message_at desc);
create index idx_support_conversations_queue on public.support_conversations(status,priority,last_message_at);

create table public.support_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.support_conversations(id) on delete cascade,
  sender_kind text not null check (sender_kind in ('user','admin','bot','system')),
  sender_id uuid references public.profiles(id) on delete set null,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index idx_support_messages_conversation on public.support_messages(conversation_id,created_at);

create table public.support_faqs (
  key text primary key,
  category text not null,
  question text not null,
  answer text not null,
  keywords text[] not null default '{}',
  href text,
  enabled boolean not null default true,
  sort_order int not null default 100,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

insert into public.support_faqs(key,category,question,answer,keywords,href,sort_order) values
 ('join-class','class','How do I join a live class?','Open the class page and choose Join or Continue to checkout. Free seats confirm immediately; paid seats confirm after payment succeeds.',array['join','enrol','enroll','seat','class','session'],'/discover',10),
 ('create-class','mentor','How does a mentor schedule a class?','Switch to Mentor, open Mentor workspace and choose Publish a class. Verification is required even for free classes.',array['mentor','schedule','create','publish','class'],'/mentor/sessions/new',20),
 ('live-question','class','How do I ask a question during a class?','Use Live chat inside the classroom. The mentor may pause new posts or replies without hiding the conversation.',array['chat','question','live','reply','class'],'/discover',30),
 ('refund','payments','When do I receive a refund?','A class that is not delivered is always refunded 100%. For learner withdrawal, the exact amount is shown before confirmation.',array['refund','cancel','money','payment','withdraw'],'/orders',40),
 ('recording','class','Who can watch a recording?','Only eligible attendees receive an expiring playback link issued for the signed-in user.',array['recording','video','playback','watch'],'/progress',50),
 ('mentor-verification','mentor','Why must mentors be verified?','Verification protects learners from misleading titles and applies even to free classes.',array['verify','verification','mentor','title','document'],'/mentor/verify',60),
 ('pay-for-someone','payments','Can another person pay?','When third-party payment is enabled, the payer signs in, the learner receives the seat and a refund returns to the payer.',array['parent','pay','payer','child','someone else'],'/orders',70),
 ('account-access','account','I lost access to my email.','Use Account recovery. A previously verified phone can recover the account; otherwise a platform admin can review identity evidence.',array['recover','email','login','sign in','phone','account'],'/recover',80)
on conflict (key) do nothing;

alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
alter table public.support_faqs enable row level security;
create policy support_conversation_owner_or_platform_read on public.support_conversations for select
  using (user_id=auth.uid() or public.has_scope('platform'));
create policy support_message_owner_or_platform_read on public.support_messages for select
  using (exists(select 1 from public.support_conversations c where c.id=conversation_id and (c.user_id=auth.uid() or public.has_scope('platform'))));
create policy support_faq_public_read on public.support_faqs for select
  using (enabled=true or public.has_scope('platform'));
create policy support_faq_platform_write on public.support_faqs for all
  using (public.has_scope('platform')) with check (public.has_scope('platform'));

create or replace function public.create_support_conversation(
  p_name text,p_email text,p_category text,p_subject text,p_message text,p_context jsonb default '{}'::jsonb
) returns json
language plpgsql security definer set search_path=public
as $$
declare
  v_uid uuid:=auth.uid(); v_id uuid; v_name text; v_email text; v_profile public.profiles%rowtype;
begin
  if p_category not in ('general','account','payments','class','mentor','safety','technical','in_person_request','mentor_replacement','learner_seat_transfer') then raise exception 'VALIDATION_FAILED: unknown support category'; end if;
  if p_subject is null or length(trim(p_subject))<3 or length(p_subject)>160 then raise exception 'VALIDATION_FAILED: subject is required'; end if;
  if p_message is null or length(trim(p_message))<5 or length(p_message)>4000 then raise exception 'VALIDATION_FAILED: support message is invalid'; end if;
  if v_uid is not null then
    select * into v_profile from public.profiles where id=v_uid;
    v_name:=coalesce(nullif(trim(p_name),''),v_profile.full_name);
    v_email:=coalesce(nullif(trim(p_email),''),v_profile.email);
  else
    v_name:=nullif(trim(p_name),''); v_email:=lower(nullif(trim(p_email),''));
    if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'VALIDATION_FAILED: a valid email is required'; end if;
  end if;
  insert into public.support_conversations(user_id,guest_name,guest_email,category,subject,status,priority,context)
  values(v_uid,v_name,v_email,p_category,trim(p_subject),'waiting_on_support',
    case when p_category='safety' then 'urgent' when p_category in ('payments','mentor_replacement','learner_seat_transfer') then 'high' else 'normal' end,
    coalesce(p_context,'{}'::jsonb)) returning id into v_id;
  insert into public.support_messages(conversation_id,sender_kind,sender_id,body) values(v_id,'user',v_uid,trim(p_message));
  return json_build_object('conversation_id',v_id,'status','waiting_on_support');
end;
$$;

create or replace function public.add_support_message(p_conversation_id uuid,p_body text)
returns json language plpgsql security definer set search_path=public
as $$
declare
  v_uid uuid:=auth.uid(); v_c public.support_conversations%rowtype; v_kind text; v_status text; v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_body is null or length(trim(p_body))<1 or length(p_body)>4000 then raise exception 'VALIDATION_FAILED: invalid message'; end if;
  select * into v_c from public.support_conversations where id=p_conversation_id for update;
  if not found then raise exception 'NOT_FOUND: no such support conversation'; end if;
  if public.has_scope('platform') then v_kind:='admin'; v_status:='waiting_on_user';
  elsif v_c.user_id=v_uid then v_kind:='user'; v_status:='waiting_on_support';
  else raise exception 'FORBIDDEN'; end if;
  if v_c.status='closed' then raise exception 'CONFLICT: this support conversation is closed'; end if;
  insert into public.support_messages(conversation_id,sender_kind,sender_id,body)
    values(p_conversation_id,v_kind,v_uid,trim(p_body)) returning id into v_id;
  update public.support_conversations set status=v_status,last_message_at=now(),updated_at=now(),assigned_to=case when v_kind='admin' then v_uid else assigned_to end where id=p_conversation_id;
  return json_build_object('message_id',v_id,'status',v_status);
end;
$$;

create or replace function public.close_support_conversation(p_conversation_id uuid,p_reason text)
returns json language plpgsql security definer set search_path=public
as $$
declare v_uid uuid:=auth.uid(); v_c public.support_conversations%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_reason is null or length(trim(p_reason))<3 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_c from public.support_conversations where id=p_conversation_id for update;
  if not found then raise exception 'NOT_FOUND: no such support conversation'; end if;
  if v_c.user_id<>v_uid and not public.has_scope('platform') then raise exception 'FORBIDDEN'; end if;
  update public.support_conversations set status='closed',updated_at=now(),last_message_at=now() where id=p_conversation_id;
  insert into public.support_messages(conversation_id,sender_kind,sender_id,body)
    values(p_conversation_id,case when public.has_scope('platform') then 'admin' else 'system' end,v_uid,'Conversation closed: '||trim(p_reason));
  return json_build_object('conversation_id',p_conversation_id,'status','closed');
end;
$$;

insert into public.feature_flags
  (key,enabled,description,label,category,risk_level,lifecycle,learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail)
values
 ('enableContactSupport',true,'Contact form, conversation history and admin support inbox.','Contact support','support','low','active',true,true,true,false),
 ('enableSupportBot',true,'Deterministic FAQ assistant using only admin-managed answers.','Help assistant','support','low','active',true,true,true,false)
on conflict (key) do nothing;
