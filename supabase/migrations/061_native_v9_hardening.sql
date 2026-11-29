-- ═══════════════════════════════════════════════════════════════════════
-- 061 — NATIVE V9 HARDENING
--
-- Closes three trust-boundary gaps found while reviewing the native-first
-- learning ecosystem:
--   1. internal connector enqueue helpers are trigger/service-only;
--   2. advisory confidentiality has a database backstop as well as UI/API;
--   3. cohort moderation is written to the immutable audit trail.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Institution connector execution boundary ──────────────────────────
-- queue_institution_event() is deliberately callable only by owner-run
-- trigger/service code. Granting it to PUBLIC would let an authenticated
-- client manufacture outbound institution events.
revoke all on function public.queue_institution_event(uuid,text,text,text,text,jsonb) from public;
revoke all on function public.enqueue_cohort_integration_event() from public;
revoke all on function public.validate_institution_integration_endpoint() from public;
revoke all on function public.audit_institution_integration_change() from public;

-- ── Advisory confidentiality backstop ─────────────────────────────────
create or replace function public.advisory_text_contains_sensitive_context(p_text text)
returns boolean
language sql immutable parallel safe set search_path = public as $$
  select coalesce(p_text, '') ~* (
    '(-----BEGIN[[:space:]]+(RSA[[:space:]]+|EC[[:space:]]+|OPENSSH[[:space:]]+)?PRIVATE[[:space:]]+KEY-----)'
    || '|((password|passwd|api[_ -]?key|access[_ -]?token|client[_ -]?secret)[[:space:]]*[:=][[:space:]]*[^[:space:]]+)'
    || '|(AKIA[0-9A-Z]{16})'
    || '|(gh[pousr]_[A-Za-z0-9_]{30,})'
    || '|((postgres|mysql|mongodb([+]srv)?)://[^[:space:]]+)'
    || '|(https?://[^[:space:]]+([?&](token|secret|signature|sig|key)=[^&[:space:]]+))'
    || '|(^|[^[:alnum:]_])(confidential|proprietary|client[[:space:]]+secret|customer[[:space:]]+data|production[[:space:]]+credential|internal[[:space:]]+source[[:space:]]+code|non-public[[:space:]]+roadmap|unreleased[[:space:]]+product|private[[:space:]]+roadmap)([^[:alnum:]_]|$)'
  );
$$;

create or replace function public.validate_advisory_safe_text()
returns trigger
language plpgsql set search_path = public as $$
begin
  if public.advisory_text_contains_sensitive_context(
       concat_ws(E'\n', new.title, new.goal, new.context_summary, new.partner_note)
     ) then
    raise exception 'SENSITIVE_CONTEXT';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_advisory_safe_text on public.advisory_requests;
create trigger trg_validate_advisory_safe_text
  before insert or update of title, goal, context_summary, partner_note
  on public.advisory_requests
  for each row execute function public.validate_advisory_safe_text();

revoke all on function public.advisory_text_contains_sensitive_context(text) from public;
revoke all on function public.validate_advisory_safe_text() from public;

-- ── Auditable cohort moderation ───────────────────────────────────────
create or replace function public.moderate_cohort_content(
  p_kind text,p_id uuid,p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_cohort uuid;
  v_action text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'REASON_REQUIRED'; end if;

  if p_kind='post' then
    select cohort_id into v_cohort from public.cohort_posts where id=p_id for update;
    if v_cohort is null then raise exception 'NOT_FOUND'; end if;
    if not public.can_admin_cohort(v_cohort) then raise exception 'FORBIDDEN'; end if;
    update public.cohort_posts
       set hidden_at=coalesce(hidden_at,now()), hidden_by=v_uid,
           hidden_reason=trim(p_reason), updated_at=now()
     where id=p_id;
    v_action := 'cohort.post_hidden';
  elsif p_kind='reply' then
    select p.cohort_id into v_cohort
      from public.cohort_post_replies r
      join public.cohort_posts p on p.id=r.post_id
     where r.id=p_id for update of r;
    if v_cohort is null then raise exception 'NOT_FOUND'; end if;
    if not public.can_admin_cohort(v_cohort) then raise exception 'FORBIDDEN'; end if;
    update public.cohort_post_replies
       set hidden_at=coalesce(hidden_at,now()), hidden_by=v_uid,
           hidden_reason=trim(p_reason)
     where id=p_id;
    v_action := 'cohort.reply_hidden';
  else
    raise exception 'VALIDATION_FAILED';
  end if;

  insert into public.audit_log(
    actor_id, actor_role, action, entity_type, entity_id, reason, metadata
  ) values (
    v_uid, 'institution_admin', v_action, 'cohort_content', p_id::text,
    trim(p_reason), jsonb_build_object('cohort_id',v_cohort,'kind',p_kind)
  );
end;
$$;

revoke all on function public.moderate_cohort_content(text,uuid,text) from public;
grant execute on function public.moderate_cohort_content(text,uuid,text) to authenticated;
