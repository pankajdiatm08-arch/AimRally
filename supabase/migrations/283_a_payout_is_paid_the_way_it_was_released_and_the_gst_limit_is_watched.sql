-- ═══════════════════════════════════════════════════════════════════════
--  283 · A PAYOUT IS PAID THE WAY IT WAS RELEASED, AND THE GST LIMIT IS
--        WATCHED
-- ═══════════════════════════════════════════════════════════════════════
--
--  OWNER DECISION, 16 Oct 2026. Paid classes may run under the SELLER model
--  (the platform sells and pays partners after the class) or today's
--  MARKETPLACE model (Razorpay Route splits to partners' linked accounts).
--  Route is not available to a new business (RBI PA Directions 2025), so the
--  owner must be able to switch HOW a released payout reaches the partner,
--  in admin, back and forth, in production.
--
--  ── A. THE PAYOUT METHOD (payout_method_settings, one row) ─────────────
--
--     route      today's behaviour, the default. A release writes a payout
--                row and the app sends a Route transfer. Unchanged.
--     manual     a release writes the same payout row, which then waits:
--                finance pays the partner's UPI ID by hand and records the
--                reference (record_manual_payout). Nothing is sent.
--     automatic  a release writes the same payout row; a payout-API adapter
--                sends it on a schedule, held while a refund request, a
--                dispute or a recovery case is open. THE ADAPTER IS NOT REAL
--                YET (it needs a registered business and a current account),
--                so the app refuses a release under `automatic` and nothing
--                is ever claimed. The schedule and hold rules are real.
--
--     Changed only by admin_set_payout_method (finance scope, reason,
--     audited). Read by payout_method_in_force(), which RAISES when the row
--     is missing: unreadable means no money moves (rule 7).
--
--  ── B. A PAYOUT KEEPS THE METHOD IT WAS RELEASED UNDER ─────────────────
--
--     payouts.payout_method, NOT NULL, every existing row 'route' (the only
--     method there was). release_payout and release_split_payout read the
--     method ONCE and write it on every row they insert; a trigger fills it
--     for any other insert and refuses to change it afterwards. So an
--     in-flight payout never changes method when the setting does — the
--     same rule as live_rooms.provider.
--
--  ── C. WHAT CHANGES IN THE MONEY FUNCTIONS — AND WHAT DOES NOT ─────────
--
--     Edited in place (anchored, `-- 283` markers), each edit inert under
--     `route`:
--       release_payout        KYC_REQUIRED only under route (a linked
--                             account is what Route pays; by hand or by a
--                             payout API the destination is the partner's
--                             UPI ID); off route a recovery case is checked
--                             directly, because payouts_held lives on the
--                             linked-account row a non-route partner may not
--                             have; the row carries the method.
--       release_split_payout  the same, for a co-mentor's skip and the lead.
--       claim_payouts_for_retry   claims route payouts only. Its retry sends
--                             a Route transfer, which must never pay a payout
--                             released by hand or for the payout API.
--       record_payout_gateway_success  refuses a manual payout: one paid by
--                             hand is recorded by hand.
--     Eligibility, amounts, the tranche plan, refusals, idempotency, the
--     release audit rows and the return shapes are NOT changed. Under route
--     the only difference anywhere is a column that says 'route'.
--
--  ── D. MANUAL: THE PARTNER'S UPI ID AND THE RECORDED PAYMENT ───────────
--
--     partner_payout_upi    one UPI ID (VPA) per partner, set by the partner
--                           (set_my_payout_upi), readable by them and by
--                           finance. Rule 9: a VPA only — a VPA that carries
--                           an account number and IFSC (…@ifsc.npci) or
--                           looks like an account number or a PAN is refused.
--     manual_payout_payments one row per payout paid by hand, append-only:
--                           the reference (UTR), amount, date and the UPI ID
--                           it was paid to. UNIQUE(payout_id), UNIQUE(reference).
--     record_manual_payout  finance scope; never the partner themselves;
--                           the amount must be what the ledger owes; a
--                           reference used elsewhere is refused; the same
--                           payout + reference again returns the record
--                           (idempotent, rule 2); audited (rule 6); moves the
--                           payout to `paid` with paid_at on the day paid —
--                           the state earnings_statement and the partner's
--                           screens already read.
--
--  ── E. AUTOMATIC: THE SCHEDULE AND THE HOLD ────────────────────────────
--
--     payout_schedule_due_at    weekly on a weekday (Asia/Kolkata), or N days
--                               after the class.
--     payout_hold_reasons       a pending refund on the order, an open
--                               dispute on the class, an open recovery case,
--                               or a payouts hold.
--     automatic_payout_queue    finance or the service role: what is due.
--     claim_due_automatic_payouts  service role: claims due, unheld payouts
--                               that have a UPI ID (for update skip locked,
--                               like 207). Not called while the adapter is a
--                               placeholder.
--
--  ── F. THE GST LIMIT TRACKER ───────────────────────────────────────────
--
--     admin_gst_turnover    finance scope. Captured payments minus processed
--                           refunds in the Indian financial year (1 April to
--                           31 March, Asia/Kolkata), integer paise, against
--                           gst_limit_settings.threshold_paise (₹20,00,000;
--                           finance may set ₹10,00,000 for special-category
--                           states — admin_set_gst_threshold, audited).
--                           Read-only: no tax is computed or charged.
--
--  Every function that is not called from a client is revoked from public,
--  anon AND authenticated. The proofs below RAISE if a behaviour is missing
--  and end in a sentinel, so their fixtures roll back.
-- ═══════════════════════════════════════════════════════════════════════

-- The 276 helper, tolerant of CRLF: a body applied from a CRLF checkout
-- stores CRLF, and a multi-line anchor written here is LF.
create or replace function pg_temp.anchored_edit(p_fn text, p_old text, p_new text)
returns void
language plpgsql
as $f$
declare
  v_oid   oid;
  v_src   text;
  v_count int;
begin
  select p.oid into strict v_oid from pg_proc p
   where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  select p.prosrc into v_src from pg_proc p where p.oid = v_oid;
  if position(chr(13) || chr(10) in v_src) > 0 then
    p_old := replace(replace(p_old, chr(13) || chr(10), chr(10)), chr(10), chr(13) || chr(10));
    p_new := replace(replace(p_new, chr(13) || chr(10), chr(10)), chr(10), chr(13) || chr(10));
  end if;
  v_count := (length(v_src) - length(replace(v_src, p_old, ''))) / length(p_old);
  if v_count <> 1 then
    raise exception '283: the anchor "%" occurs % times in %, not once', left(p_old, 70), v_count, p_fn;
  end if;
  execute replace(pg_get_functiondef(v_oid), p_old, p_new);
  if (select p.prosrc from pg_proc p where p.oid = v_oid) is distinct from replace(v_src, p_old, p_new) then
    raise exception '283: % is not exactly its old body plus the edit', p_fn;
  end if;
end;
$f$;

-- What a statement ends in: SUCCEEDED, or the refusal's message.
create or replace function pg_temp.outcome283(p_sql text)
returns text
language plpgsql
as $f$
begin
  execute p_sql;
  return 'SUCCEEDED';
exception when others then
  return sqlerrm;
end;
$f$;

-- $$-quoted: verify:migrations reads the '--' in the literal as a comment otherwise.
create or replace function pg_temp.has_marker283(p_fn text)
returns boolean
language sql
as $$
  select position('-- 283' in (select p.prosrc from pg_proc p
                                where p.proname = p_fn and p.pronamespace = 'public'::regnamespace)) > 0;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  A. THE PAYOUT METHOD
-- ═══════════════════════════════════════════════════════════════════════
create table public.payout_method_settings (
  id                         boolean primary key default true check (id),
  method                     text not null default 'route'
                             check (method in ('route', 'manual', 'automatic')),
  -- Automatic only. ISO weekday: 1 = Monday … 7 = Sunday, in Asia/Kolkata.
  automatic_schedule         text not null default 'weekly'
                             check (automatic_schedule in ('weekly', 'after_class')),
  automatic_weekday          int not null default 1 check (automatic_weekday between 1 and 7),
  automatic_days_after_class int not null default 7 check (automatic_days_after_class between 0 and 60),
  updated_by                 uuid references public.profiles(id),
  updated_at                 timestamptz not null default now()
);

insert into public.payout_method_settings (id) values (true) on conflict (id) do nothing;

alter table public.payout_method_settings enable row level security;

create policy payout_method_settings_finance_read on public.payout_method_settings
  for select using (public.has_scope('finance'));

comment on table public.payout_method_settings is
  '283. How a released payout reaches the partner: route (Razorpay Route, the default), manual (finance pays the partner''s UPI ID and records the reference) or automatic (a payout API on a schedule). One row; written only by admin_set_payout_method / admin_set_automatic_payout_schedule (finance, audited). A payout keeps the method it was released under.';

-- The row is what makes the read fail closed rather than fall back: it is
-- never deleted.
create or replace function public.refuse_settings_row_delete()
returns trigger
language plpgsql
as $$
begin
  raise exception 'FORBIDDEN: this settings row is never deleted - change its value instead';
end;
$$;

create trigger trg_payout_method_settings_kept
  before delete on public.payout_method_settings
  for each row execute function public.refuse_settings_row_delete();

/**
 * The method a release made NOW uses. Raises when it cannot be read, so a
 * release with no readable method moves nothing (rule 7).
 */
create or replace function public.payout_method_in_force()
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  v_method text;
begin
  select s.method into v_method from public.payout_method_settings s where s.id;
  if v_method is null or v_method not in ('route', 'manual', 'automatic') then
    raise exception 'CONFIGURATION_REQUIRED: the payout method cannot be read, so no money moves';
  end if;
  return v_method;
end;
$$;

comment on function public.payout_method_in_force() is
  '283. The payout method in force, or CONFIGURATION_REQUIRED when it cannot be read. Private: called by the release functions and the stamp trigger.';

-- ═══════════════════════════════════════════════════════════════════════
--  B. A PAYOUT KEEPS THE METHOD IT WAS RELEASED UNDER
-- ═══════════════════════════════════════════════════════════════════════
alter table public.payouts add column if not exists payout_method text;

-- Every payout written before 283 was sent through Route: there was no other way.
update public.payouts set payout_method = 'route' where payout_method is null;

alter table public.payouts alter column payout_method set not null;
alter table public.payouts
  add constraint payouts_payout_method_check check (payout_method in ('route', 'manual', 'automatic'));

create index if not exists idx_payouts_method_status on public.payouts (payout_method, status);

comment on column public.payouts.payout_method is
  '283. How this payout reaches the partner, fixed when it was released: route, manual or automatic. Never changes afterwards (trg_payout_method_sticky).';

create or replace function public.stamp_payout_method()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.payout_method is null then
      new.payout_method := public.payout_method_in_force();
    end if;
  elsif new.payout_method is distinct from old.payout_method then
    raise exception 'CONFLICT: a payout keeps the method it was released under';
  end if;
  return new;
end;
$$;

create trigger trg_payout_method_sticky
  before insert or update of payout_method on public.payouts
  for each row execute function public.stamp_payout_method();

-- ═══════════════════════════════════════════════════════════════════════
--  C. THE MONEY FUNCTIONS, IN PLACE
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if not pg_temp.has_marker283('release_payout') then
    perform pg_temp.anchored_edit('release_payout',
$a$v_payee   uuid;$a$,
$a$v_payee   uuid;
  v_method  text; -- 283: the payout method in force at this release, written on the row$a$);

    perform pg_temp.anchored_edit('release_payout',
$a$perform public.require_scope('finance');$a$,
$a$perform public.require_scope('finance');
  -- 283: read once; unreadable raises, so nothing is released (rule 7).
  v_method := public.payout_method_in_force();$a$);

    perform pg_temp.anchored_edit('release_payout',
$a$raise exception 'KYC_REQUIRED';$a$,
$a$-- 283: a linked account is what Route pays. By hand or by a payout API the
    -- destination is the partner's UPI ID, so its KYC does not gate the release.
    if v_method = 'route' then raise exception 'KYC_REQUIRED'; end if;$a$);

    perform pg_temp.anchored_edit('release_payout',
$a$if coalesce(v_held, false) then$a$,
$a$if coalesce(v_held, false) or (v_method <> 'route' and exists (select 1 from public.recovery_cases rc where rc.mentor_id = v_payee and rc.status = 'open')) then -- 283: off Route there may be no linked-account row to carry the hold$a$);

    perform pg_temp.anchored_edit('release_payout',
$a$insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)$a$,
$a$insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche, payout_method) -- 283$a$);

    perform pg_temp.anchored_edit('release_payout',
$a$values (v_payee, v_order.session_id, v_order.id, v_share, p_tranche)$a$,
$a$values (v_payee, v_order.session_id, v_order.id, v_share, p_tranche, v_method)$a$);
  end if;

  if not pg_temp.has_marker283('release_split_payout') then
    perform pg_temp.anchored_edit('release_split_payout',
$a$v_lead uuid;$a$,
$a$v_lead uuid;
  v_method text; -- 283: the payout method in force at this release, written on every row$a$);

    perform pg_temp.anchored_edit('release_split_payout',
$a$perform public.require_scope('finance');$a$,
$a$perform public.require_scope('finance');
  -- 283: read once; unreadable raises, so nothing is released (rule 7).
  v_method := public.payout_method_in_force();$a$);

    perform pg_temp.anchored_edit('release_split_payout',
$a$if not exists (
        select 1 from public.payout_accounts
         where user_id = r.mentor_id and kyc_status = 'verified'$a$,
$a$if v_method = 'route' and not exists ( -- 283: only Route pays through the co-mentor's linked account
        select 1 from public.payout_accounts
         where user_id = r.mentor_id and kyc_status = 'verified'$a$);

    perform pg_temp.anchored_edit('release_split_payout',
$a$raise exception 'KYC_REQUIRED';$a$,
$a$if v_method = 'route' then raise exception 'KYC_REQUIRED'; end if; -- 283: the lead's linked account, for Route only$a$);

    perform pg_temp.anchored_edit('release_split_payout',
$a$insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
      values (r.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche)$a$,
$a$insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche, payout_method) -- 283
      values (r.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche, v_method)$a$);

    perform pg_temp.anchored_edit('release_split_payout',
$a$insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
    values (v_lead, v_order.session_id, v_order.id, v_share, p_tranche)$a$,
$a$insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche, payout_method) -- 283
    values (v_lead, v_order.session_id, v_order.id, v_share, p_tranche, v_method)$a$);
  end if;

  if not pg_temp.has_marker283('claim_payouts_for_retry') then
    perform pg_temp.anchored_edit('claim_payouts_for_retry',
$a$and p.attempts < p.max_attempts$a$,
$a$and p.attempts < p.max_attempts
       and p.payout_method = 'route' -- 283: this retry sends a Route transfer; nothing else is retried here$a$);

    perform pg_temp.anchored_edit('claim_payouts_for_retry',
$a$and p.attempts >= p.max_attempts$a$,
$a$and p.attempts >= p.max_attempts
       and p.payout_method = 'route' -- 283$a$);
  end if;

  if not pg_temp.has_marker283('record_payout_gateway_success') then
    perform pg_temp.anchored_edit('record_payout_gateway_success',
$a$where id=p_payout_id and status in ('pending','processing','failed');$a$,
$a$where id=p_payout_id and status in ('pending','processing','failed') and payout_method <> 'manual'; -- 283: a payout paid by hand is recorded by hand$a$);
  end if;
end $$;

-- Every door edited above carries its marker (and so its rule).
do $$
declare
  v_fn text;
  v_missing text[] := '{}';
begin
  foreach v_fn in array array['release_payout', 'release_split_payout', 'claim_payouts_for_retry',
                              'record_payout_gateway_success'] loop
    if not pg_temp.has_marker283(v_fn) then v_missing := v_missing || v_fn; end if;
  end loop;
  if cardinality(v_missing) > 0 then
    raise exception '283: these money functions do not carry the 283 rule: %', v_missing;
  end if;
  -- 273's partial-refund rule and 267's payee rule are not this migration's to touch: still there.
  foreach v_fn in array array['release_payout', 'release_split_payout'] loop
    if position('-- 273' in (select p.prosrc from pg_proc p
                              where p.proname = v_fn and p.pronamespace = 'public'::regnamespace)) = 0
       or position('order_release_payee' in (select p.prosrc from pg_proc p
                              where p.proname = v_fn and p.pronamespace = 'public'::regnamespace)) = 0 then
      raise exception '283: % lost its 273 or 267 rule', v_fn;
    end if;
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  D. MANUAL: THE PARTNER'S UPI ID, AND THE RECORDED PAYMENT
-- ═══════════════════════════════════════════════════════════════════════
create table public.partner_payout_upi (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  -- Stored lower-case, no spaces: name@bank.
  vpa        text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint partner_payout_upi_vpa_shape
    check (vpa ~ '^[a-z0-9][a-z0-9._-]{1,99}@[a-z][a-z0-9]{1,49}$')
);

create trigger trg_touch_partner_payout_upi before update on public.partner_payout_upi
  for each row execute function public.touch_updated_at();

comment on table public.partner_payout_upi is
  '283. The UPI ID (VPA) a partner is paid at when payouts are made by hand or by a payout API. A VPA only: never a bank account number, IFSC or PAN (rule 9). Set by the partner (set_my_payout_upi); readable by them and by finance.';

-- Rule 9, belt and braces: whatever a future caller intends.
create or replace function public.enforce_upi_is_not_bank_details()
returns trigger
language plpgsql
as $$
declare
  v_handle text := split_part(new.vpa, '@', 1);
begin
  -- `<account>@<ifsc>.ifsc.npci` carries an account number and an IFSC.
  if new.vpa ~* 'ifsc|npci' then
    raise exception 'VALIDATION_FAILED: that UPI ID carries a bank account number - use the UPI ID from your UPI app';
  end if;
  -- A mobile number (10 digits, or 91 + 10) is an ordinary UPI handle; any
  -- other run of 9 to 18 digits is an account number.
  if v_handle ~ '^[0-9]{9,18}$' and not (v_handle ~ '^[0-9]{10}$' or v_handle ~ '^91[0-9]{10}$') then
    raise exception 'VALIDATION_FAILED: that looks like a bank account number - use the UPI ID from your UPI app';
  end if;
  if v_handle ~* '^[a-z]{5}[0-9]{4}[a-z]$' then
    raise exception 'VALIDATION_FAILED: that looks like a PAN - never enter it here';
  end if;
  return new;
end;
$$;

create trigger trg_upi_not_bank_details
  before insert or update on public.partner_payout_upi
  for each row execute function public.enforce_upi_is_not_bank_details();

alter table public.partner_payout_upi enable row level security;

create policy partner_payout_upi_self_or_finance_read on public.partner_payout_upi
  for select using (user_id = auth.uid() or public.has_scope('finance'));

create table public.manual_payout_payments (
  id           uuid primary key default gen_random_uuid(),
  payout_id    uuid not null unique references public.payouts(id) on delete restrict,
  -- The UPI or bank reference (UTR), upper-case with no spaces. A reference
  -- names one transfer, so it can settle one payout.
  reference    text not null unique check (reference ~ '^[A-Z0-9][A-Z0-9/-]{5,39}$'),
  amount_paise integer not null check (amount_paise > 0),
  paid_on      date not null,
  paid_to_vpa  text not null,
  note         text check (note is null or length(note) <= 500),
  recorded_by  uuid not null references public.profiles(id),
  recorded_at  timestamptz not null default now()
);

comment on table public.manual_payout_payments is
  '283. A payout paid by hand: the reference, amount, day and the UPI ID it was paid to. Append-only. Written only by record_manual_payout (finance, audited).';

create or replace function public.refuse_manual_payment_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'FORBIDDEN: a recorded payment is never edited or deleted';
end;
$$;

create trigger trg_manual_payout_payments_append_only
  before update or delete on public.manual_payout_payments
  for each row execute function public.refuse_manual_payment_mutation();

alter table public.manual_payout_payments enable row level security;

create policy manual_payout_payments_finance_or_payee_read on public.manual_payout_payments
  for select using (
    public.has_scope('finance')
    or exists (select 1 from public.payouts p
                where p.id = manual_payout_payments.payout_id and p.mentor_id = auth.uid())
  );

/** A partner adds (or replaces) the UPI ID they are paid at. */
create or replace function public.set_my_payout_upi(p_vpa text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_vpa  text := lower(regexp_replace(coalesce(p_vpa, ''), '\s', '', 'g'));
  v_prev text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (select 1 from public.role_memberships m
                  where m.user_id = v_uid and m.role = 'mentor' and m.status = 'active') then
    raise exception 'FORBIDDEN: only a partner adds a payout UPI ID';
  end if;
  if v_vpa !~ '^[a-z0-9][a-z0-9._-]{1,99}@[a-z][a-z0-9]{1,49}$' then
    raise exception 'VALIDATION_FAILED: a UPI ID looks like name@bank';
  end if;

  select u.vpa into v_prev from public.partner_payout_upi u where u.user_id = v_uid;
  if v_prev is not distinct from v_vpa then
    return json_build_object('vpa', v_vpa, 'changed', false);
  end if;

  insert into public.partner_payout_upi (user_id, vpa) values (v_uid, v_vpa)
  on conflict (user_id) do update set vpa = excluded.vpa;

  -- Rule 6: where money is sent is the change most worth a record.
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'payout_upi.set', 'profile', v_uid::text,
          jsonb_build_object('vpa', v_vpa, 'previous_vpa', v_prev));

  return json_build_object('vpa', v_vpa, 'changed', true);
end;
$$;

/** The partner's own payout setup: their UPI ID, and whether payouts use one now. */
create or replace function public.my_payout_setup()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_method text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select s.method into v_method from public.payout_method_settings s where s.id;
  return json_build_object(
    'vpa', (select u.vpa from public.partner_payout_upi u where u.user_id = v_uid),
    'uses_upi', coalesce(v_method in ('manual', 'automatic'), false),
    'method_known', v_method is not null);
end;
$$;

/** The partner's own paid-by-hand payouts: the day, and the reference's last four. */
create or replace function public.my_payout_receipts()
returns table (payout_id uuid, payout_method text, paid_on date, reference_last4 text)
language sql stable security definer set search_path = public
as $$
  select p.id, p.payout_method, m.paid_on, right(m.reference, 4)
    from public.payouts p
    join public.manual_payout_payments m on m.payout_id = p.id
   where p.mentor_id = auth.uid()
   order by m.paid_on desc, m.recorded_at desc;
$$;

/**
 * Finance records a payout it paid by hand. The ledger decides the amount;
 * this only states that it was paid, when, and with which reference.
 */
create or replace function public.record_manual_payout(
  p_payout_id    uuid,
  p_reference    text,
  p_amount_paise integer,
  p_paid_on      date,
  p_note         text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_ref      text := upper(regexp_replace(coalesce(p_reference, ''), '\s', '', 'g'));
  v_payout   public.payouts%rowtype;
  v_existing public.manual_payout_payments%rowtype;
  v_owed     integer;
  v_vpa      text;
  v_today    date := (now() at time zone 'Asia/Kolkata')::date;
  v_paid_at  timestamptz;
  v_id       uuid;
begin
  perform public.require_scope('finance');

  if v_ref !~ '^[A-Z0-9][A-Z0-9/-]{5,39}$' then
    raise exception 'VALIDATION_FAILED: the reference is the UTR or UPI reference number of the transfer';
  end if;
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'VALIDATION_FAILED: the amount is in paise and above zero';
  end if;
  if p_paid_on is null then
    raise exception 'VALIDATION_FAILED: the day it was paid is required';
  end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'VALIDATION_FAILED: the note is at most 500 characters';
  end if;

  select * into v_payout from public.payouts where id = p_payout_id for update;
  if not found then raise exception 'NOT_FOUND: no such payout'; end if;

  -- Paying yourself is the one payment no single person may record.
  if v_payout.mentor_id = v_uid then
    raise exception 'FORBIDDEN: you cannot record a payment made to yourself';
  end if;

  -- Idempotent (rule 2): the same payout and reference is the same record.
  select * into v_existing from public.manual_payout_payments m
   where m.payout_id = p_payout_id and m.reference = v_ref;
  if found then
    if v_existing.amount_paise <> p_amount_paise then
      raise exception 'AMOUNT_MISMATCH: this payment was recorded for % paise', v_existing.amount_paise;
    end if;
    return json_build_object('record_id', v_existing.id, 'payout_id', p_payout_id,
      'reference', v_existing.reference, 'amount_paise', v_existing.amount_paise,
      'paid_on', v_existing.paid_on, 'created', false);
  end if;

  if exists (select 1 from public.manual_payout_payments m where m.payout_id = p_payout_id) then
    raise exception 'CONFLICT: this payout is already recorded as paid under another reference';
  end if;
  if exists (select 1 from public.manual_payout_payments m where m.reference = v_ref) then
    raise exception 'CONFLICT: that reference is already recorded against another payout';
  end if;
  if v_payout.payout_method <> 'manual' then
    raise exception 'CONFLICT: this payout was released to be paid by %, not by hand', v_payout.payout_method;
  end if;
  if v_payout.status <> 'pending' then
    raise exception 'CONFLICT: only a payout waiting to be paid can be recorded as paid';
  end if;

  v_owed := coalesce(v_payout.net_paise, v_payout.amount_paise);
  if p_amount_paise <> v_owed then
    raise exception 'AMOUNT_MISMATCH: the ledger owes % paise for this payout', v_owed;
  end if;

  if p_paid_on > v_today then
    raise exception 'VALIDATION_FAILED: the day it was paid cannot be in the future';
  end if;
  if p_paid_on < (v_payout.created_at at time zone 'Asia/Kolkata')::date then
    raise exception 'VALIDATION_FAILED: the day it was paid cannot be before the payout was released';
  end if;

  select u.vpa into v_vpa from public.partner_payout_upi u where u.user_id = v_payout.mentor_id;
  if v_vpa is null then
    raise exception 'CONFLICT: the partner has not added a UPI ID, so there is nowhere on record to have paid';
  end if;

  begin
    insert into public.manual_payout_payments
      (payout_id, reference, amount_paise, paid_on, paid_to_vpa, note, recorded_by)
    values
      (p_payout_id, v_ref, p_amount_paise, p_paid_on, v_vpa, nullif(trim(p_note), ''), v_uid)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'CONFLICT: that payment was recorded at the same moment by someone else - reload';
  end;

  -- Noon in India on the day paid, never later than now: the day a partner
  -- sees and the financial year the statement files it under are both that day.
  v_paid_at := least(now(), (p_paid_on + time '12:00') at time zone 'Asia/Kolkata');

  update public.payouts
     set status = 'paid', paid_at = v_paid_at, failure_reason = null, next_retry_at = null
   where id = p_payout_id and status = 'pending';

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'payout.manual_payment_recorded', 'payout', p_payout_id::text, nullif(trim(p_note), ''),
          jsonb_build_object('record_id', v_id, 'reference', v_ref, 'amount_paise', p_amount_paise,
                             'paid_on', p_paid_on, 'paid_to_vpa', v_vpa, 'mentor_id', v_payout.mentor_id,
                             'order_id', v_payout.order_id, 'payout_method', 'manual'));

  return json_build_object('record_id', v_id, 'payout_id', p_payout_id, 'reference', v_ref,
    'amount_paise', p_amount_paise, 'paid_on', p_paid_on, 'created', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  E. THE HOLD AND THE SCHEDULE
-- ═══════════════════════════════════════════════════════════════════════

/** Why a released payout must not be sent yet. Empty: nothing holds it. */
create or replace function public.payout_hold_reasons(p_payout_id uuid)
returns text[]
language plpgsql stable security definer set search_path = public
as $$
declare
  v_p public.payouts%rowtype;
  v_r text[] := '{}';
begin
  select * into v_p from public.payouts where id = p_payout_id;
  if not found then return array['no such payout'::text]; end if;

  -- array_append with ::text, never `text[] || 'literal'` (273).
  if v_p.order_id is not null and exists (
       select 1 from public.refunds r where r.order_id = v_p.order_id and r.status = 'pending') then
    v_r := array_append(v_r, 'a refund request is open on this order'::text);
  end if;
  if v_p.session_id is not null and exists (
       select 1 from public.session_disputes d
        where d.session_id = v_p.session_id and d.status in ('gathering', 'open')) then
    v_r := array_append(v_r, 'a dispute is open on this class'::text);
  end if;
  if exists (select 1 from public.recovery_cases rc where rc.mentor_id = v_p.mentor_id and rc.status = 'open') then
    v_r := array_append(v_r, 'a recovery case is open against this partner'::text);
  end if;
  if exists (select 1 from public.payout_accounts a where a.user_id = v_p.mentor_id and a.payouts_held) then
    v_r := array_append(v_r, 'payouts are held for this partner'::text);
  end if;
  return v_r;
end;
$$;

/**
 * When an automatic payout falls due. Pure: the schedule is passed in.
 *   weekly       00:00 Asia/Kolkata on the first `p_weekday` (ISO, 1 = Monday)
 *                on or after the day it was released
 *   after_class  `p_days` days after the class completed (released, if none)
 */
create or replace function public.payout_schedule_due_at(
  p_released_at  timestamptz,
  p_completed_at timestamptz,
  p_schedule     text,
  p_weekday      int,
  p_days         int
)
returns timestamptz
language plpgsql stable set search_path = public
as $$
declare
  v_day date;
begin
  if p_released_at is null then return null; end if;
  if p_schedule = 'after_class' then
    return coalesce(p_completed_at, p_released_at) + make_interval(days => greatest(coalesce(p_days, 0), 0));
  end if;
  if p_schedule = 'weekly' and p_weekday between 1 and 7 then
    v_day := (p_released_at at time zone 'Asia/Kolkata')::date;
    v_day := v_day + ((p_weekday - extract(isodow from v_day)::int + 7) % 7);
    return v_day::timestamp at time zone 'Asia/Kolkata';
  end if;
  raise exception 'CONFIGURATION_REQUIRED: unknown payout schedule %', p_schedule;
end;
$$;

/** The due time of one automatic payout, under the schedule in force. */
create or replace function public.automatic_payout_due_at(p_payout_id uuid)
returns timestamptz
language plpgsql stable security definer set search_path = public
as $$
declare
  v_p public.payouts%rowtype;
  v_s public.payout_method_settings%rowtype;
begin
  select * into v_p from public.payouts where id = p_payout_id;
  if not found then return null; end if;
  select * into v_s from public.payout_method_settings where id;
  if not found then
    raise exception 'CONFIGURATION_REQUIRED: the payout schedule cannot be read, so no money moves';
  end if;
  return public.payout_schedule_due_at(
    v_p.created_at,
    (select s.completed_at from public.sessions s where s.id = v_p.session_id),
    v_s.automatic_schedule, v_s.automatic_weekday, v_s.automatic_days_after_class);
end;
$$;

/** Automatic payouts not yet paid: when each is due and what holds it. Finance or the service role. */
create or replace function public.automatic_payout_queue(p_limit int default 200)
returns table (
  payout_id uuid, mentor_id uuid, mentor_name text, session_id uuid, session_title text,
  tranche int, owed_paise int, status text, attempts int, due_at timestamptz, is_due boolean,
  hold_reasons text[], has_upi boolean
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    perform public.require_scope('finance');
  end if;

  return query
  select p.id, p.mentor_id, pr.full_name, p.session_id, s.title, p.tranche,
         coalesce(p.net_paise, p.amount_paise), p.status, p.attempts,
         d.due_at, coalesce(d.due_at <= now(), false), h.reasons,
         exists (select 1 from public.partner_payout_upi u where u.user_id = p.mentor_id)
    from public.payouts p
    left join public.profiles pr on pr.id = p.mentor_id
    left join public.sessions s on s.id = p.session_id
    cross join lateral (select public.automatic_payout_due_at(p.id) as due_at) d
    cross join lateral (select public.payout_hold_reasons(p.id) as reasons) h
   where p.payout_method = 'automatic'
     and p.status in ('pending', 'processing', 'failed')
   order by d.due_at nulls last, p.created_at
   limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;

/**
 * Claim automatic payouts that are due, unheld and have a UPI ID, for the
 * payout-API adapter. Service role only. `for update skip locked` makes two
 * sweeps disjoint (207); a stale claim is reclaimed after `p_stale_after`.
 * Not called while the adapter is a placeholder.
 */
create or replace function public.claim_due_automatic_payouts(
  p_limit       int      default 50,
  p_stale_after interval default interval '15 minutes'
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_rows json;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  -- Unreadable settings move nothing, whichever method a payout carries.
  perform public.payout_method_in_force();

  with claimable as (
    select p.id
      from public.payouts p
     where p.payout_method = 'automatic'
       and p.attempts < p.max_attempts
       and (    p.status = 'pending'
            or (p.status = 'failed' and (p.next_retry_at is null or p.next_retry_at <= now()))
            or (p.status = 'processing' and p.last_attempt_at is not null
                and p.last_attempt_at <= now() - p_stale_after))
       and public.automatic_payout_due_at(p.id) <= now()
       and cardinality(public.payout_hold_reasons(p.id)) = 0
       and exists (select 1 from public.partner_payout_upi u where u.user_id = p.mentor_id)
     order by p.created_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update skip locked
  ),
  claimed as (
    update public.payouts p
       set status = 'processing', last_attempt_at = now()
      from claimable c
     where p.id = c.id
    returning p.id, p.mentor_id, p.order_id, coalesce(p.net_paise, p.amount_paise) as owed_paise, p.attempts
  )
  select coalesce(json_agg(json_build_object(
           'payout_id', c.id, 'mentor_id', c.mentor_id, 'order_id', c.order_id,
           'owed_paise', c.owed_paise, 'attempts', c.attempts, 'vpa', u.vpa)), '[]'::json)
    into v_rows
    from claimed c
    left join public.partner_payout_upi u on u.user_id = c.mentor_id;

  return v_rows;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE FINANCE CONSOLE: SETTINGS, TUTORS TO PAY, HISTORY
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.admin_payout_settings()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_s public.payout_method_settings%rowtype;
begin
  perform public.require_scope('finance');
  select * into v_s from public.payout_method_settings where id;
  if not found then
    raise exception 'CONFIGURATION_REQUIRED: the payout method cannot be read, so no money moves';
  end if;
  return json_build_object(
    'method', v_s.method,
    'automatic_schedule', v_s.automatic_schedule,
    'automatic_weekday', v_s.automatic_weekday,
    'automatic_days_after_class', v_s.automatic_days_after_class,
    'updated_at', v_s.updated_at,
    'updated_by_name', (select pr.full_name from public.profiles pr where pr.id = v_s.updated_by));
end;
$$;

create or replace function public.admin_set_payout_method(p_method text, p_reason text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_prev text;
begin
  perform public.require_scope('finance');
  if p_method is null or p_method not in ('route', 'manual', 'automatic') then
    raise exception 'VALIDATION_FAILED: the payout method is route, manual or automatic';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'REASON_REQUIRED: say why the payout method is changing';
  end if;

  select s.method into v_prev from public.payout_method_settings s where s.id for update;
  if v_prev is null then
    raise exception 'CONFIGURATION_REQUIRED: the payout method cannot be read, so no money moves';
  end if;
  if v_prev = p_method then
    return json_build_object('method', p_method, 'previous', v_prev, 'changed', false);
  end if;

  update public.payout_method_settings
     set method = p_method, updated_by = v_uid, updated_at = now()
   where id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'payout.method_changed', 'payout_method_settings', 'payout_method', trim(p_reason),
          jsonb_build_object('from', v_prev, 'to', p_method));

  return json_build_object('method', p_method, 'previous', v_prev, 'changed', true);
end;
$$;

create or replace function public.admin_set_automatic_payout_schedule(
  p_schedule text, p_weekday int, p_days_after_class int, p_reason text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_prev public.payout_method_settings%rowtype;
begin
  perform public.require_scope('finance');
  if p_schedule is null or p_schedule not in ('weekly', 'after_class') then
    raise exception 'VALIDATION_FAILED: the schedule is weekly or after_class';
  end if;
  if p_weekday is null or p_weekday not between 1 and 7 then
    raise exception 'VALIDATION_FAILED: the weekday is 1 (Monday) to 7 (Sunday)';
  end if;
  if p_days_after_class is null or p_days_after_class not between 0 and 60 then
    raise exception 'VALIDATION_FAILED: days after the class is 0 to 60';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'REASON_REQUIRED: say why the payout schedule is changing';
  end if;

  select * into v_prev from public.payout_method_settings where id for update;
  if not found then
    raise exception 'CONFIGURATION_REQUIRED: the payout schedule cannot be read, so no money moves';
  end if;

  update public.payout_method_settings
     set automatic_schedule = p_schedule, automatic_weekday = p_weekday,
         automatic_days_after_class = p_days_after_class, updated_by = v_uid, updated_at = now()
   where id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'payout.schedule_changed', 'payout_method_settings', 'automatic_schedule', trim(p_reason),
          jsonb_build_object('from', jsonb_build_object('schedule', v_prev.automatic_schedule,
                                                        'weekday', v_prev.automatic_weekday,
                                                        'days_after_class', v_prev.automatic_days_after_class),
                             'to', jsonb_build_object('schedule', p_schedule, 'weekday', p_weekday,
                                                      'days_after_class', p_days_after_class)));

  return json_build_object('schedule', p_schedule, 'weekday', p_weekday, 'days_after_class', p_days_after_class);
end;
$$;

/** Payouts released to be paid by hand and not yet paid: "Tutors to pay". */
create or replace function public.admin_payouts_to_pay(p_limit int default 200)
returns table (
  payout_id uuid, order_id uuid, mentor_id uuid, mentor_name text, mentor_username text,
  session_id uuid, session_title text, tranche int, gross_paise int, owed_paise int,
  released_at timestamptz, vpa text, hold_reasons text[]
)
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.require_scope('finance');
  return query
  select p.id, p.order_id, p.mentor_id, pr.full_name, pr.username, p.session_id, s.title, p.tranche,
         p.amount_paise, coalesce(p.net_paise, p.amount_paise), p.created_at, u.vpa,
         public.payout_hold_reasons(p.id)
    from public.payouts p
    left join public.profiles pr on pr.id = p.mentor_id
    left join public.sessions s on s.id = p.session_id
    left join public.partner_payout_upi u on u.user_id = p.mentor_id
   where p.payout_method = 'manual' and p.status = 'pending'
   order by p.created_at
   limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;

/** Payments finance recorded by hand, newest first. */
create or replace function public.admin_manual_payout_history(p_limit int default 100)
returns table (
  record_id uuid, payout_id uuid, mentor_id uuid, mentor_name text, session_title text,
  amount_paise int, reference text, paid_on date, paid_to_vpa text,
  recorded_by_name text, recorded_at timestamptz
)
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.require_scope('finance');
  return query
  select m.id, m.payout_id, p.mentor_id, pr.full_name, s.title, m.amount_paise, m.reference,
         m.paid_on, m.paid_to_vpa, rb.full_name, m.recorded_at
    from public.manual_payout_payments m
    join public.payouts p on p.id = m.payout_id
    left join public.profiles pr on pr.id = p.mentor_id
    left join public.sessions s on s.id = p.session_id
    left join public.profiles rb on rb.id = m.recorded_by
   order by m.recorded_at desc
   limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  F. THE GST LIMIT TRACKER
-- ═══════════════════════════════════════════════════════════════════════
create table public.gst_limit_settings (
  id              boolean primary key default true check (id),
  -- ₹20,00,000 of services a year; ₹10,00,000 in special-category states.
  threshold_paise bigint not null default 200000000
                  check (threshold_paise between 10000000 and 1000000000),
  updated_by      uuid references public.profiles(id),
  updated_at      timestamptz not null default now()
);

insert into public.gst_limit_settings (id) values (true) on conflict (id) do nothing;

alter table public.gst_limit_settings enable row level security;

create policy gst_limit_settings_finance_read on public.gst_limit_settings
  for select using (public.has_scope('finance'));

create trigger trg_gst_limit_settings_kept
  before delete on public.gst_limit_settings
  for each row execute function public.refuse_settings_row_delete();

comment on table public.gst_limit_settings is
  '283. The yearly sales figure the GST tracker measures against. Informational: no tax is computed or charged from it.';

/**
 * Sales this Indian financial year: captured payments minus processed
 * refunds, in paise, measured against the threshold. Finance scope.
 * A refund of a second capture (267) is left out, as its capture is.
 */
create or replace function public.admin_gst_turnover(p_on date default null)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_on        date := coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date);
  v_start     date;
  v_end       date;
  v_from      timestamptz;
  v_to        timestamptz;
  v_captured  bigint;
  v_refunded  bigint;
  v_net       bigint;
  v_threshold bigint;
  v_bps       bigint;
begin
  perform public.require_scope('finance');

  select g.threshold_paise into v_threshold from public.gst_limit_settings g where g.id;
  if v_threshold is null or v_threshold <= 0 then
    raise exception 'CONFIGURATION_REQUIRED: the GST threshold cannot be read';
  end if;

  v_start := make_date(extract(year from v_on)::int - case when extract(month from v_on) >= 4 then 0 else 1 end, 4, 1);
  v_end   := (v_start + interval '1 year')::date;
  v_from  := v_start::timestamp at time zone 'Asia/Kolkata';
  v_to    := v_end::timestamp at time zone 'Asia/Kolkata';

  select coalesce(sum(o.amount_paise), 0)::bigint into v_captured
    from public.payment_orders o
   where o.paid_at >= v_from and o.paid_at < v_to
     and o.status in ('paid_held', 'released', 'partially_refunded', 'refunded');

  select coalesce(sum(r.amount_paise), 0)::bigint into v_refunded
    from public.refunds r
   where r.status = 'processed'
     and r.gateway_payment_id is null
     and coalesce(r.processed_at, r.created_at) >= v_from
     and coalesce(r.processed_at, r.created_at) < v_to;

  v_net := v_captured - v_refunded;
  v_bps := (greatest(v_net, 0) * 10000) / v_threshold;

  return json_build_object(
    'financial_year', public.financial_year_of(v_on),
    'from_date', v_start,
    'to_date', v_end - 1,
    'captured_paise', v_captured,
    'refunded_paise', v_refunded,
    'net_paise', v_net,
    'threshold_paise', v_threshold,
    'used_bps', v_bps,
    'level', case when v_bps >= 10000 then 'over'
                  when v_bps >= 9000 then 'urgent'
                  when v_bps >= 7500 then 'warning'
                  else 'ok' end);
end;
$$;

create or replace function public.admin_set_gst_threshold(p_threshold_paise bigint, p_reason text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_prev bigint;
begin
  perform public.require_scope('finance');
  if p_threshold_paise is null or p_threshold_paise not between 10000000 and 1000000000 then
    raise exception 'VALIDATION_FAILED: the threshold is between 1 lakh and 1 crore rupees, in paise';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'REASON_REQUIRED: say why the GST threshold is changing';
  end if;

  select g.threshold_paise into v_prev from public.gst_limit_settings g where g.id for update;
  if v_prev is null then
    raise exception 'CONFIGURATION_REQUIRED: the GST threshold cannot be read';
  end if;

  update public.gst_limit_settings
     set threshold_paise = p_threshold_paise, updated_by = v_uid, updated_at = now()
   where id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'gst.threshold_changed', 'gst_limit_settings', 'threshold', trim(p_reason),
          jsonb_build_object('from_paise', v_prev, 'to_paise', p_threshold_paise));

  return json_build_object('threshold_paise', p_threshold_paise, 'previous_paise', v_prev);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS. Supabase grants new functions to anon and authenticated by
--  default, and `revoke … from public` does not remove that (225).
-- ═══════════════════════════════════════════════════════════════════════
-- Not called from a client: private helpers, triggers and the service-role claim.
revoke all on function public.payout_method_in_force() from public, anon, authenticated;
revoke all on function public.stamp_payout_method() from public, anon, authenticated;
revoke all on function public.refuse_settings_row_delete() from public, anon, authenticated;
revoke all on function public.enforce_upi_is_not_bank_details() from public, anon, authenticated;
revoke all on function public.refuse_manual_payment_mutation() from public, anon, authenticated;
revoke all on function public.payout_hold_reasons(uuid) from public, anon, authenticated;
revoke all on function public.payout_schedule_due_at(timestamptz, timestamptz, text, int, int) from public, anon, authenticated;
revoke all on function public.automatic_payout_due_at(uuid) from public, anon, authenticated;
revoke all on function public.claim_due_automatic_payouts(int, interval) from public, anon, authenticated;
grant execute on function public.claim_due_automatic_payouts(int, interval) to service_role;

-- Signed-in callers; each checks the finance scope, or the caller's own identity, inside.
revoke all on function public.set_my_payout_upi(text) from public, anon;
revoke all on function public.my_payout_setup() from public, anon;
revoke all on function public.my_payout_receipts() from public, anon;
revoke all on function public.record_manual_payout(uuid, text, integer, date, text) from public, anon;
revoke all on function public.automatic_payout_queue(int) from public, anon;
revoke all on function public.admin_payout_settings() from public, anon;
revoke all on function public.admin_set_payout_method(text, text) from public, anon;
revoke all on function public.admin_set_automatic_payout_schedule(text, int, int, text) from public, anon;
revoke all on function public.admin_payouts_to_pay(int) from public, anon;
revoke all on function public.admin_manual_payout_history(int) from public, anon;
revoke all on function public.admin_gst_turnover(date) from public, anon;
revoke all on function public.admin_set_gst_threshold(bigint, text) from public, anon;
grant execute on function public.set_my_payout_upi(text) to authenticated, service_role;
grant execute on function public.my_payout_setup() to authenticated, service_role;
grant execute on function public.my_payout_receipts() to authenticated, service_role;
grant execute on function public.record_manual_payout(uuid, text, integer, date, text) to authenticated, service_role;
grant execute on function public.automatic_payout_queue(int) to authenticated, service_role;
grant execute on function public.admin_payout_settings() to authenticated, service_role;
grant execute on function public.admin_set_payout_method(text, text) to authenticated, service_role;
grant execute on function public.admin_set_automatic_payout_schedule(text, int, int, text) to authenticated, service_role;
grant execute on function public.admin_payouts_to_pay(int) to authenticated, service_role;
grant execute on function public.admin_manual_payout_history(int) to authenticated, service_role;
grant execute on function public.admin_gst_turnover(date) to authenticated, service_role;
grant execute on function public.admin_set_gst_threshold(bigint, text) to authenticated, service_role;

-- ── PROOF 1 · the grants are as decided, and the row reads 'route' ──────
do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'public.payout_method_in_force()', 'public.payout_hold_reasons(uuid)',
    'public.payout_schedule_due_at(timestamptz,timestamptz,text,integer,integer)',
    'public.automatic_payout_due_at(uuid)', 'public.claim_due_automatic_payouts(integer,interval)'] loop
    if has_function_privilege('anon', v_fn, 'execute') or has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception '283: % is callable by a client role', v_fn;
    end if;
  end loop;
  foreach v_fn in array array[
    'public.set_my_payout_upi(text)', 'public.record_manual_payout(uuid,text,integer,date,text)',
    'public.admin_set_payout_method(text,text)', 'public.admin_gst_turnover(date)',
    'public.admin_set_gst_threshold(bigint,text)', 'public.admin_payouts_to_pay(integer)'] loop
    if has_function_privilege('anon', v_fn, 'execute') then
      raise exception '283: % is callable signed out', v_fn;
    end if;
  end loop;
  if public.payout_method_in_force() is distinct from 'route' then
    raise exception '283: the payout method does not ship as route';
  end if;
  if exists (select 1 from public.payouts where payout_method is distinct from 'route') then
    raise exception '283: a payout written before 283 is not marked route';
  end if;
end $$;

-- ── PROOF 2 · route unchanged; manual waits and is recorded once; sticky ─
--  A finance admin; partner A with a verified linked account, partner B
--  with none; two completed one-stage classes, one paid order each.
--  Under route: A's release is a route payout, B's is KYC_REQUIRED exactly
--  as before. Under manual: B's release waits, is refused without a UPI ID,
--  at the wrong amount, to the partner themselves, then recorded once, and
--  the same reference again returns the same record. Switching back leaves
--  B's payout manual. Rolled back.
do $$
declare
  v_stage text := 'arrange';
  v_track text;
  v_tag   text := substr(md5(random()::text), 1, 10);
  v_g  uuid := gen_random_uuid();
  v_f  uuid := gen_random_uuid();
  v_a  uuid := gen_random_uuid();
  v_b  uuid := gen_random_uuid();
  v_l  uuid := gen_random_uuid();
  v_ka uuid := gen_random_uuid();
  v_kb uuid := gen_random_uuid();
  v_oa uuid := gen_random_uuid();
  v_ob uuid := gen_random_uuid();
  v_pa uuid;
  v_pb uuid;
  v_got text;
  v_res json;
  v_ref text := 'UTR283' || upper(substr(md5(random()::text), 1, 10));
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then raise exception 'payouts283-probe-skip: no enabled track to hold a class'; end if;

    insert into auth.users (id) values (v_g), (v_f), (v_a), (v_b), (v_l);
    insert into public.admin_email_domains (domain, note)
      values ('payouts283-probe.invalid', '283 proof, rolled back') on conflict (domain) do nothing;
    insert into public.profiles (id, full_name, email, is_internal) values
      (v_g, '283 granter', 'granter@payouts283-probe.invalid', true),
      (v_f, '283 finance', 'finance@payouts283-probe.invalid', true),
      (v_a, '283 partner A', null, false),
      (v_b, '283 partner B', null, false),
      (v_l, '283 learner', null, false)
      on conflict (id) do update set full_name = excluded.full_name, email = excluded.email, is_internal = excluded.is_internal;
    insert into public.role_memberships (user_id, role, status, granted_by)
      values (v_f, 'admin', 'active', v_g)
      on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
    insert into public.admin_profiles (user_id, granted_by, scopes)
      values (v_f, v_g, array['finance']::text[])
      on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by;
    insert into public.role_memberships (user_id, role, status) values
      (v_a, 'mentor', 'active'), (v_b, 'mentor', 'active'), (v_l, 'learner', 'active')
      on conflict (user_id, role) do update set status = 'active';
    insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status)
      values (v_a, 'acc_283a' || v_tag, 'verified');

    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_ka, v_a, '283 probe class A', v_track, 50000, 'video', 'en', now() + interval '1 day', 60, 'Asia/Kolkata', 1, 5, 'scheduled'),
      (v_kb, v_b, '283 probe class B', v_track, 40000, 'video', 'en', now() + interval '1 day', 60, 'Asia/Kolkata', 1, 5, 'scheduled');
    insert into public.session_participants (session_id, user_id, seat_status) values
      (v_ka, v_l, 'confirmed'), (v_kb, v_l, 'confirmed');
    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_oa, v_ka, v_l, v_l, v_a, 'order_283a' || v_tag, 'pay_283a' || v_tag, 'razorpay', 50000, 0, 50000, 'paid_held', now()),
      (v_ob, v_kb, v_l, v_l, v_b, 'order_283b' || v_tag, 'pay_283b' || v_tag, 'razorpay', 40000, 0, 40000, 'paid_held', now());
    update public.sessions set scheduled_at = now() - interval '3 hours' where id in (v_ka, v_kb);
    update public.sessions set status = 'live' where id in (v_ka, v_kb);
    update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id in (v_ka, v_kb);

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_f::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_f, 'role', 'authenticated')::text, true);
    if not public.has_scope('finance') then
      raise exception 'payouts283-probe-skip: the admin fixture did not become finance staff';
    end if;

    -- ROUTE (the default): exactly as before.
    v_res := public.release_split_payout(v_oa, 1);
    v_pa := (v_res->>'payout_id')::uuid;
    if (select p.payout_method || '/' || p.status from public.payouts p where p.id = v_pa) is distinct from 'route/pending' then
      raise exception '283: a release under route is not a pending route payout';
    end if;
    v_got := pg_temp.outcome283(format('select public.release_split_payout(%L, 1)', v_ob));
    if v_got is distinct from 'KYC_REQUIRED' then
      raise exception '283: under route a partner with no linked account was answered "%", not KYC_REQUIRED', v_got;
    end if;
    v_got := pg_temp.outcome283(format('select public.record_manual_payout(%L, %L, 50000, %L)', v_pa, v_ref || 'R', v_today));
    if v_got not like 'CONFLICT: this payout was released to be paid by route%' then
      raise exception '283: a route payout could be recorded as paid by hand (%)', v_got;
    end if;

    -- MANUAL.
    v_res := public.admin_set_payout_method('manual', '283 proof: the seller model');
    if not exists (select 1 from public.audit_log where actor_id = v_f and action = 'payout.method_changed'
                    and metadata->>'from' = 'route' and metadata->>'to' = 'manual') then
      raise exception '283: switching the payout method wrote no audit row';
    end if;
    v_res := public.release_split_payout(v_ob, 1);
    v_pb := (v_res->>'payout_id')::uuid;
    if (select p.payout_method || '/' || p.status || '/' || p.amount_paise from public.payouts p where p.id = v_pb)
       is distinct from 'manual/pending/40000' then
      raise exception '283: a release under manual does not wait as a manual payout of the full share';
    end if;
    -- A payout waiting to be paid by hand cannot be completed as a gateway transfer.
    v_got := pg_temp.outcome283(format('select public.record_payout_gateway_success(%L, %L)', v_pb, 'trf_283' || v_tag));
    if v_got not like 'CONFLICT%' then
      raise exception '283: a gateway completion was accepted on a payout paid by hand (%)', v_got;
    end if;

    v_got := pg_temp.outcome283(format('select public.record_manual_payout(%L, %L, 40000, %L)', v_pb, v_ref, v_today));
    if v_got not like 'CONFLICT: the partner has not added a UPI ID%' then
      raise exception '283: a payment with no UPI ID on record was answered "%"', v_got;
    end if;

    perform set_config('request.jwt.claim.sub', v_b::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
    perform public.set_my_payout_upi('  Partner.B283@okaxis ');
    v_got := pg_temp.outcome283(format('select public.record_manual_payout(%L, %L, 40000, %L)', v_pb, v_ref, v_today));
    if v_got not like 'FORBIDDEN%' then
      raise exception '283: the partner could record their own payment (%)', v_got;
    end if;

    perform set_config('request.jwt.claim.sub', v_f::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_f, 'role', 'authenticated')::text, true);
    v_got := pg_temp.outcome283(format('select public.record_manual_payout(%L, %L, 39999, %L)', v_pb, v_ref, v_today));
    if v_got not like 'AMOUNT_MISMATCH: the ledger owes 40000 paise%' then
      raise exception '283: a payment of the wrong amount was answered "%"', v_got;
    end if;

    v_res := public.record_manual_payout(v_pb, lower(v_ref), 40000, v_today, '283 proof');
    if (v_res->>'created')::boolean is not true then
      raise exception '283: the first record of a payment did not create it (%)', v_res;
    end if;
    if (select p.status from public.payouts p where p.id = v_pb) <> 'paid'
       or (select p.paid_at from public.payouts p where p.id = v_pb) is null then
      raise exception '283: a recorded payment did not move the payout to paid';
    end if;
    if (select m.paid_to_vpa from public.manual_payout_payments m where m.payout_id = v_pb) <> 'partner.b283@okaxis' then
      raise exception '283: the payment does not name the UPI ID it was paid to';
    end if;
    v_res := public.record_manual_payout(v_pb, v_ref, 40000, v_today);
    if (v_res->>'created')::boolean is not false
       or (select count(*) from public.manual_payout_payments m where m.payout_id = v_pb) <> 1 then
      raise exception '283: the same payout and reference again was not idempotent (%)', v_res;
    end if;
    if (select count(*) from public.audit_log where actor_id = v_f and action = 'payout.manual_payment_recorded'
          and entity_id = v_pb::text) <> 1 then
      raise exception '283: the recorded payment wrote % audit rows, not 1',
        (select count(*) from public.audit_log where actor_id = v_f and action = 'payout.manual_payment_recorded');
    end if;
    v_got := pg_temp.outcome283(format('select public.record_manual_payout(%L, %L, 50000, %L)', v_pa, v_ref, v_today));
    if v_got not like 'CONFLICT: that reference is already recorded against another payout%' then
      raise exception '283: a reference already used was answered "%"', v_got;
    end if;

    -- STICKY.
    perform public.admin_set_payout_method('route', '283 proof: back to Route');
    if (select p.payout_method from public.payouts p where p.id = v_pb) <> 'manual'
       or (select p.payout_method from public.payouts p where p.id = v_pa) <> 'route' then
      raise exception '283: switching the method changed a payout already released';
    end if;
    v_got := pg_temp.outcome283(format('update public.payouts set payout_method = %L where id = %L', 'route', v_pb));
    if v_got not like 'CONFLICT: a payout keeps the method%' then
      raise exception '283: a payout''s method could be rewritten (%)', v_got;
    end if;

    -- THE GST TRACKER counts both captures, and only finance may read it.
    v_res := public.admin_gst_turnover();
    if (v_res->>'captured_paise')::bigint < 90000 or (v_res->>'threshold_paise')::bigint <> 200000000 then
      raise exception '283: the GST tracker did not count this year''s captures against 20 lakh (%)', v_res;
    end if;
    perform set_config('request.jwt.claim.sub', v_l::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_l, 'role', 'authenticated')::text, true);
    v_got := pg_temp.outcome283('select public.admin_gst_turnover()');
    if v_got <> 'FORBIDDEN' then
      raise exception '283: a learner read the GST tracker (%)', v_got;
    end if;

    raise exception 'payouts283-probe-rollback';
  exception when others then
    if sqlerrm like 'payouts283-probe-rollback%' then
      raise notice '283: route releases and KYC unchanged; manual waits, refuses no UPI ID, the wrong amount, the partner and a used reference, records once and idempotently, is audited, and keeps its method - rolled back';
    elsif sqlerrm like 'payouts283-probe-skip%' then
      raise notice '283: payout probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '283:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '283: payout probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '283: the payout probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  if exists (select 1 from public.payment_orders o where o.id in (v_oa, v_ob)) then
    raise exception '283: the probe left rows behind - the rollback did not take';
  end if;
  if public.payout_method_in_force() <> 'route' then
    raise exception '283: the probe left the payout method changed';
  end if;
end $$;

-- ── PROOF 3 · the schedule ──────────────────────────────────────────────
do $$
declare
  -- Wednesday 14 Oct 2026, 15:00 IST.
  v_wed timestamptz := timestamptz '2026-10-14 15:00:00+05:30';
begin
  if public.payout_schedule_due_at(v_wed, null, 'weekly', 1, 7) <> timestamptz '2026-10-19 00:00:00+05:30' then
    raise exception '283: a Wednesday release on a Monday schedule is not due the next Monday';
  end if;
  if public.payout_schedule_due_at(v_wed, null, 'weekly', 3, 7) <> timestamptz '2026-10-14 00:00:00+05:30' then
    raise exception '283: a release on the schedule''s own weekday is not due that day';
  end if;
  -- 23:30 IST on Sunday is still Sunday in India (18:00 UTC).
  if public.payout_schedule_due_at(timestamptz '2026-10-18 23:30:00+05:30', null, 'weekly', 1, 7)
     <> timestamptz '2026-10-19 00:00:00+05:30' then
    raise exception '283: the weekly schedule did not read the day in Asia/Kolkata';
  end if;
  if public.payout_schedule_due_at(v_wed, v_wed - interval '1 day', 'after_class', 1, 3)
     <> v_wed + interval '2 days' then
    raise exception '283: an after-class schedule does not count from the class';
  end if;
end $$;
