-- ═══════════════════════════════════════════════════════════════════════
--  163. The credit expiry sweep was taking money twice.
--
--  Found by running it. 159 shipped `expire_lapsed_credit` with nothing
--  calling it, so neither of these had ever executed:
--
--  ── BUG 1: THE BALANCE WAS DOUBLE-PENALISED ────────────────────────────
--
--  `credit_balance` excludes a lapsed positive entry:
--
--      and (expires_at is null or expires_at > now() or delta_paise < 0)
--
--  A lapsed +30000 is therefore already unspendable. The sweep then posted
--  a matching -30000 with `expires_at = null` — which that predicate lets
--  through, because it is negative. So the learner lost the lapsed credit
--  once by lapsing and AGAIN out of their live balance:
--
--      before the sweep:  50000  (correct)
--      after the sweep:   20000  (30000 taken from unrelated live credit)
--
--  ── BUG 2: IT RE-EXPIRED THE SAME ENTRY ON EVERY RUN ───────────────────
--
--  The "already expired?" guard compared `e.source_refund_id =
--  l.source_refund_id`, while the insert wrote `source_refund_id => null`.
--  Where the source entry HAD a refund id, that comparison is `null = uuid`
--  → NULL → never true. So the guard never matched its own output and every
--  sweep posted another -30000. The endpoint is documented as "safe to run
--  as often as you like", and this was an unbounded drain on a real
--  learner's balance.
--
--  ⚠️  THE LESSON, RECORDED BECAUSE IT KEEPS COSTING: IDEMPOTENCY BY
--      RECONSTRUCTED MATCH IS NOT IDEMPOTENCY. Both bugs come from the same
--      shortcut — inferring "have I done this already?" by looking for a row
--      that resembles what I would have written. Rule 2 says every money
--      mutation is keyed by an id, and this one keyed on a resemblance.
--
--      So the fix is a column and a unique index, not a smarter predicate.
--      An expiry entry now NAMES the entry it expires, and the database
--      refuses a second one.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.learner_credit_ledger
  add column if not exists expires_entry_id uuid
    references public.learner_credit_ledger(id) on delete restrict;

comment on column public.learner_credit_ledger.expires_entry_id is
  'For an expiry entry: the credit entry it cancels. The unique index below makes a second expiry for the same entry impossible - 159 tried to infer this by matching amount and refund id, and the inference was wrong in both directions.';

-- One expiry per credit entry, enforced rather than intended.
create unique index if not exists idx_credit_ledger_one_expiry_per_entry
  on public.learner_credit_ledger (expires_entry_id)
  where expires_entry_id is not null;

/**
 * An expiry entry must name a target, and a non-expiry entry must not.
 *
 * ⚠️  NOT VALIDATED AGAINST EXISTING ROWS. 159's sweep has never run
 *     anywhere (no CRON_SECRET was ever set, so the endpoint failed closed),
 *     which is why this is being fixed before first use rather than after.
 *     Should a stray expiry row exist in some environment, the constraint
 *     below would block writes to a money ledger — so it is added NOT VALID
 *     and validated separately, and the validate will name the offender
 *     instead of the deploy failing on a table lock.
 */
alter table public.learner_credit_ledger
  drop constraint if exists credit_ledger_expiry_names_its_target;

alter table public.learner_credit_ledger
  add constraint credit_ledger_expiry_names_its_target check (
    (kind = 'expiry' and expires_entry_id is not null)
    or (kind <> 'expiry' and expires_entry_id is null)
  ) not valid;

alter table public.learner_credit_ledger
  validate constraint credit_ledger_expiry_names_its_target;

-- ── The balance ────────────────────────────────────────────────────────

/**
 * ⚠️  AN EXPIRY ENTRY IS A NOTE IN THE HISTORY, NOT A DEDUCTION.
 *
 *     The lapsed credit is already excluded by having lapsed. Counting the
 *     expiry entry as well is exactly bug 1. So expiry rows are out of the
 *     sum — and the ledger still reads consistently, because the entry they
 *     cancel is out of it too:
 *
 *         +30000 lapsed      excluded (lapsed)
 *         -30000 expiry      excluded (cancels the above)
 *         +50000 live        counted
 *         ───────────────────────────
 *          50000             what the learner can spend
 *
 *     The alternative — counting both and dropping the lapse predicate —
 *     would mean the balance is wrong for however long it takes cron to run.
 *     A balance that is correct only after a sweep is a balance that is
 *     wrong at 3am, and it fails in the direction of letting somebody spend
 *     credit that has expired.
 */
create or replace function public.credit_balance(p_user_id uuid)
returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(delta_paise), 0)::integer
    from public.learner_credit_ledger
   where user_id = p_user_id
     and kind <> 'expiry'
     and (expires_at is null or expires_at > now() or delta_paise < 0);
$$;

comment on function public.credit_balance(uuid) is
  'Spendable credit in paise, derived - never stored. Excludes lapsed positive entries AND the expiry entries that cancel them; counting both took the money twice (163).';

-- ── The sweep ──────────────────────────────────────────────────────────

create or replace function public.expire_lapsed_credit()
returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_count integer := 0;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  for r in
    select l.id, l.user_id, l.delta_paise, l.source_refund_id, l.source_order_id
      from public.learner_credit_ledger l
     where l.delta_paise > 0
       and l.kind <> 'expiry'
       and l.expires_at is not null and l.expires_at <= now()
       -- Keyed on the entry's own id. The 159 version compared a
       -- reconstructed shape and never matched its own output.
       and not exists (
         select 1 from public.learner_credit_ledger e
          where e.expires_entry_id = l.id
       )
     order by l.created_at
  loop
    insert into public.learner_credit_ledger
      (user_id, delta_paise, kind, expires_entry_id,
       source_refund_id, source_order_id, reason, created_by)
    values (r.user_id, -r.delta_paise, 'expiry', r.id,
            r.source_refund_id, r.source_order_id, 'Credit expired', null);
    v_count := v_count + 1;
  end loop;

  return v_count;
end; $$;

comment on function public.expire_lapsed_credit() is
  'Posts the negative entry for each lapsed credit. Changes NOBODY balance - credit_balance already ignores a lapsed entry - it exists so the history explains where the credit went. Idempotent by unique index on expires_entry_id, not by matching (163).';

revoke all on function public.expire_lapsed_credit() from public, anon, authenticated;
grant execute on function public.expire_lapsed_credit() to service_role;
