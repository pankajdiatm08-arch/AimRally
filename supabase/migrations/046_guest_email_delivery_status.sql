-- ═══════════════════════════════════════════════════════════════════════
--  GUEST SUPPORT EMAIL DELIVERY STATUS  (external review)
-- ═══════════════════════════════════════════════════════════════════════
--  sendGuestReplyEmail() never throws — the admin's reply is already
--  recorded as a support_messages row before it is called, and losing that
--  row over a failed outbound email would be worse than a guest who has to
--  check back. But that design meant the failure had no visible signal
--  anywhere: an admin could reply, see it succeed, and never learn the
--  guest's copy never arrived. This attaches delivery status to the
--  message row that already exists for that reply — no new table needed.
--
--  `not_applicable` is the default and covers the vast majority of rows:
--  every message that is not a staff reply on a guest (no-account)
--  conversation never goes near an email provider at all.

alter table public.support_messages
  add column email_delivery_status text not null default 'not_applicable'
    check (email_delivery_status in ('not_applicable','pending','delivered','failed')),
  add column email_delivery_error text,
  add column email_delivery_attempted_at timestamptz;

-- No existing policy lets anyone touch a message row after it is written
-- (035 only ever inserts through security-definer RPCs). Delivery status is
-- bookkeeping the API layer writes directly after sendGuestReplyEmail()
-- resolves, so it needs its own narrow grant — platform staff only, same
-- gate as the rest of the support inbox.
create policy support_message_platform_update on public.support_messages for update
  using (public.has_scope('platform')) with check (public.has_scope('platform'));
