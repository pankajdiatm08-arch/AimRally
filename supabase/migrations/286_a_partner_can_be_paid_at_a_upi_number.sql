-- ═══════════════════════════════════════════════════════════════════════
--  286 — A PARTNER CAN BE PAID AT A UPI NUMBER, NOT ONLY A UPI ID
-- ═══════════════════════════════════════════════════════════════════════
--
--  283 accepted a UPI ID (name@bank) only. Most people know their mobile
--  number far better than their VPA, and any UPI app can pay a mobile
--  number linked to UPI, so the payout card takes either — as the apps
--  partners already use for their own payouts do.
--
--  What does NOT change:
--    · Rule 9. A bank account number, an IFSC-carrying VPA and a PAN are
--      refused exactly as before: the 283 trigger is untouched, and for a
--      bare number its handle is the number itself, which passes only as a
--      10-digit mobile.
--    · One destination per partner, every change audited, readable only by
--      the partner and finance.
--
--  A UPI number is stored as its 10 digits: "+91 98765-43210", "098765
--  43210" and "9876543210" are one payee, not three. `normalise_payout_upi`
--  is the one definition; `normaliseVpa` in src/lib/payments/payoutMethods.ts
--  mirrors it for Zod and the mock.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.normalise_payout_upi(p_value text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
           when position('@' in s.v) > 0 then s.v
           else coalesce(substring(s.digits from '^(?:\+?91|0)?([0-9]{10})$'), s.digits)
         end
    from (select v, regexp_replace(v, '[-()]', '', 'g') as digits
            from (select lower(regexp_replace(coalesce(p_value, ''), '\s', '', 'g')) as v) raw) s;
$$;

comment on function public.normalise_payout_upi(text) is
  '286. A payout UPI destination as stored: lower case, no spaces; a UPI number loses separators and a +91 / 0 prefix. Mirrored by normaliseVpa().';

-- Only set_my_payout_upi (security definer, so the owner) calls it.
revoke all on function public.normalise_payout_upi(text) from public, anon, authenticated;

alter table public.partner_payout_upi drop constraint partner_payout_upi_vpa_shape;
alter table public.partner_payout_upi add constraint partner_payout_upi_vpa_shape
  check (vpa ~ '^[a-z0-9][a-z0-9._-]{1,99}@[a-z][a-z0-9]{1,49}$' or vpa ~ '^[6-9][0-9]{9}$');

comment on column public.partner_payout_upi.vpa is
  '286. A UPI ID (name@bank) or a 10-digit UPI number. Never a bank account number, IFSC or PAN (rule 9).';

/** A partner adds (or replaces) the UPI ID or UPI number they are paid at. */
create or replace function public.set_my_payout_upi(p_vpa text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_vpa  text := public.normalise_payout_upi(p_vpa);
  v_prev text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (select 1 from public.role_memberships m
                  where m.user_id = v_uid and m.role = 'mentor' and m.status = 'active') then
    raise exception 'FORBIDDEN: only a partner adds a payout UPI ID';
  end if;

  -- 286: a bare number is a UPI number, or it is refused with the reason.
  if position('@' in v_vpa) = 0 then
    if v_vpa ~ '^[6-9][0-9]{9}$' then
      null;
    elsif v_vpa ~ '^[0-9]{10}$' then
      raise exception 'VALIDATION_FAILED: a mobile number starts with 6, 7, 8 or 9';
    elsif v_vpa ~ '^[0-9]{9,18}$' then
      raise exception 'VALIDATION_FAILED: that looks like a bank account number - use the UPI ID from your UPI app';
    else
      raise exception 'VALIDATION_FAILED: enter a UPI ID like name@bank, or the 10-digit mobile number linked to your UPI';
    end if;
  elsif v_vpa !~ '^[a-z0-9][a-z0-9._-]{1,99}@[a-z][a-z0-9]{1,49}$' then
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
          jsonb_build_object('vpa', v_vpa, 'previous_vpa', v_prev,
                             'kind', case when position('@' in v_vpa) > 0 then 'upi_id' else 'upi_number' end));

  return json_build_object('vpa', v_vpa, 'changed', true);
end;
$$;

-- ── proof ───────────────────────────────────────────────────────────────
do $proof$
declare
  v_def text;
begin
  if public.normalise_payout_upi(' Asha.K@OkAxis ') <> 'asha.k@okaxis' then
    raise exception '286 proof: a UPI ID is not normalised as 283 stored it';
  end if;
  if public.normalise_payout_upi('+91 98765-43210') <> '9876543210'
     or public.normalise_payout_upi('09876543210') <> '9876543210'
     or public.normalise_payout_upi('919876543210') <> '9876543210'
     or public.normalise_payout_upi('9876543210') <> '9876543210' then
    raise exception '286 proof: one mobile number normalises to more than one payee';
  end if;
  -- A 12-digit run that is not 91 + a mobile stays itself, so it is refused as an account number.
  if public.normalise_payout_upi('123456789012') <> '123456789012' then
    raise exception '286 proof: an account-number-shaped run was rewritten';
  end if;

  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conrelid = 'public.partner_payout_upi'::regclass and c.conname = 'partner_payout_upi_vpa_shape';
  if v_def is null or v_def not like '%[6-9][0-9]{9}%' or v_def not like '%@[a-z][a-z0-9]{1,49}%' then
    raise exception '286 proof: the shape check does not accept both a UPI ID and a UPI number';
  end if;

  if not exists (select 1 from pg_trigger t
                  where t.tgrelid = 'public.partner_payout_upi'::regclass
                    and t.tgname = 'trg_upi_not_bank_details' and not t.tgisinternal) then
    raise exception '286 proof: the rule 9 trigger is gone';
  end if;
  raise notice '286 proof: UPI numbers normalise to one payee; UPI IDs unchanged; rule 9 trigger in place';
end
$proof$;
