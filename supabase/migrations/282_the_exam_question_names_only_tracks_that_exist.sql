-- ═══════════════════════════════════════════════════════════════════════
--  282 — THE EXAM QUESTION NAMES ONLY TRACKS THAT EXIST
-- ═══════════════════════════════════════════════════════════════════════
--
--  102 seeded `target_exam_name` with "For example GATE, SSC CGL, CTET,
--  BPSC or a university entrance." GATE ships dormant (270) and there is no
--  CTET track at all, so two of the four examples named exams a learner can
--  find nothing for (outside review, 13 Oct: "pages ignoring what they
--  know"). Data, not code: the row is updated only while it still carries
--  102's words, so an admin's own edit is never overwritten.
-- ═══════════════════════════════════════════════════════════════════════

update public.onboarding_questions
   set help_text = 'For example BPSC, SSC CGL, IBPS PO or a university entrance.'
 where key = 'target_exam_name'
   and help_text = 'For example GATE, SSC CGL, CTET, BPSC or a university entrance.';

-- The search-box example a track offers is DATA (`config.searchExample`),
-- read by `searchTopicFor`; code keeps only a generic fallback per field.
-- Set only where nobody has set one, so an admin's wording is never replaced.
update public.verticals v
   set config = coalesce(v.config, '{}'::jsonb) || jsonb_build_object('searchExample', x.example)
  from (values
    ('bpsc', 'BPSC answer writing'),
    ('bhu_entrance', 'BHU entrance practice'),
    ('cuet', 'CUET general test'),
    ('ssc', 'SSC CGL quant'),
    ('bank_po', 'Bank PO reasoning')
  ) as x(key, example)
 where v.key = x.key
   and not (coalesce(v.config, '{}'::jsonb) ? 'searchExample');

do $proof$
declare v text;
begin
  select help_text into v from public.onboarding_questions where key = 'target_exam_name';
  if v is not null and (v ~ '\mGATE\M' or v ~ '\mCTET\M') then
    raise exception '282: target_exam_name still names a dormant or missing track: %', v;
  end if;
end $proof$;
