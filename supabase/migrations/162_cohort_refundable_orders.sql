-- ═══════════════════════════════════════════════════════════════════════
--  162. What an institution can actually return.
--
--  157 gave institution staff `institution_request_refund`. Nothing could
--  call it, because there was no way for them to LIST the orders it would
--  accept — and the obvious way is wrong:
--
--  ⚠️  `payment_orders_party_read` (019) grants select to the learner, the
--      class's mentor and admins. NOBODY ELSE. A cohort administrator who
--      is not the mentor reads zero rows. Reusing the learner-scoped
--      `order_for_session` lookup on the cohort page would have compiled,
--      passed on the mock driver — which cannot enforce RLS — and rendered
--      nothing at all against real Postgres. A control that is invisible
--      exactly where it matters is worse than one that was never built,
--      because it looks done.
--
--      So: a security-definer projection, and the projection repeats the
--      three predicates `institution_request_refund` enforces. Not because
--      repeating them is tidy, but because a list and an action that
--      disagree produce a button that refuses — and the refusal would land
--      on staff who did nothing wrong.
--
--  ⚠️  IT IS ALSO A PROJECTION, NOT `select *`. Institution staff get the
--      learner's name, what is held and what has already gone back. They do
--      NOT get the gateway ids, the payer, the fee split or the payment
--      instrument. Rule 9's reasoning: staff need enough to decide, and
--      nothing that would make this screen a place worth breaking into.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.cohort_refundable_orders(p_cohort_id uuid)
returns table (
  order_id       uuid,
  session_id     uuid,
  session_title  text,
  learner_id     uuid,
  learner_name   text,
  amount_paise   int,
  refunded_paise int,
  status         text,
  paid_at        timestamptz
)
language sql stable security definer set search_path = public as $$
  select o.id, o.session_id, s.title, o.learner_id, p.full_name,
         o.amount_paise, o.refunded_paise, o.status, o.paid_at
    from public.payment_orders o
    join public.sessions s on s.id = o.session_id
    join public.profiles p on p.id = o.learner_id
   where
     -- Predicate 1: the caller runs this cohort. `can_admin_cohort` is the
     -- one authority (154 — owners blanket, per-cohort staff scoped), so a
     -- staff member scoped to another cohort sees nothing here.
     public.can_admin_cohort(p_cohort_id)
     -- Predicate 2: the class is attached to THIS cohort. Without it, one
     -- cohort's staff could see orders for a class their institution never
     -- put in front of anybody.
     and exists (
       select 1 from public.cohort_sessions cs
        where cs.cohort_id = p_cohort_id and cs.session_id = o.session_id
     )
     -- Predicate 3: the learner is actively on this roster. An invited or
     -- removed member's payment is not the institution's business.
     and exists (
       select 1 from public.cohort_members cm
        where cm.cohort_id = p_cohort_id and cm.user_id = o.learner_id
          and cm.status = 'active'
     )
     -- Predicate 4: there is money to return. Matches the CONFLICT branch
     -- in `institution_request_refund` exactly.
     and o.status in ('paid_held', 'partially_refunded')
   order by s.title, p.full_name;
$$;

comment on function public.cohort_refundable_orders(uuid) is
  'Held orders an institution may return, for classes attached to this cohort and learners active on its roster. Security definer BECAUSE payment_orders RLS grants read only to the learner, the mentor and admins - cohort staff are none of those. Repeats the predicates of institution_request_refund so the list and the action cannot disagree.';

revoke all on function public.cohort_refundable_orders(uuid) from public;
grant execute on function public.cohort_refundable_orders(uuid) to authenticated;
