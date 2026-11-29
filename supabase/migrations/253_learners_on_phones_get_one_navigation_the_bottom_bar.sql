-- ═══════════════════════════════════════════════════════════════════════
-- 253 · LEARNERS ON PHONES GET ONE NAVIGATION: THE BOTTOM BAR, WITH "MORE"
-- ═══════════════════════════════════════════════════════════════════════
--
-- Owner's decision, 9 Oct 2026: "turn the learner bottom bar on, and put the
-- remaining links into a 5th 'More' tab rather than keeping a separate
-- header hamburger. One navigation system. Keep a short hamburger for
-- signed-out visitors."
--
-- The bar shipped in 232 OFF. This switches it ON — a deliberate product
-- default, not a new feature — and rewords its description for the "More"
-- tab. The audiences are unchanged and they are what keep it learner-only:
-- `learner_enabled` NULL (inherits this master), `mentor_enabled` and
-- `anonymous_enabled` an explicit FALSE. `showMobileBottomNav` also requires
-- a signed-in learner, so staff (who resolve through `else -> enabled`)
-- never get it either.
--
-- ⚠️  `rollout = 'all'` IS THE SWITCH. `enabled` is derived by
--     `sync_flag_rollout` (125); writing it would be discarded.
-- ═══════════════════════════════════════════════════════════════════════

update public.feature_flags
   set rollout = 'all',
       description = 'Signed-in learners on phones get one navigation: a bar fixed to the bottom of the screen with Home, Discover, Search, Your learning and More (every other link, and sign out). The header menu is not shown to them on phones. Hidden from 640px wide up, while a text field has focus, on live classes, checkout and exams, and for partners, staff and signed-out visitors.'
 where key = 'enableMobileBottomNav';

do $$
declare f record;
begin
  select * into f from public.feature_flags where key = 'enableMobileBottomNav';
  if f is null then raise exception '253: enableMobileBottomNav does not exist (232 missing?)'; end if;
  if f.rollout <> 'all' or not f.enabled then raise exception '253: the bar is not on (rollout %, enabled %)', f.rollout, f.enabled; end if;
  if f.mentor_enabled is distinct from false or f.anonymous_enabled is distinct from false then
    raise exception '253: the bar would reach partners or signed-out visitors';
  end if;
  if f.learner_enabled is not null and f.learner_enabled is not true then
    raise exception '253: the learner audience is pinned off';
  end if;
end $$;
