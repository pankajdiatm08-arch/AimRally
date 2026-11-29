-- ═══════════════════════════════════════════════════════════════════════
-- 063 — USER-FACING PARTNER LANGUAGE
--
-- Internal role keys remain `mentor` for backwards compatibility. Public
-- help copy uses Learning Partner / Industry Advisor so the relationship
-- reads as collaborative rather than hierarchical.
-- ═══════════════════════════════════════════════════════════════════════

update public.support_faqs
   set question = 'How does a Learning Partner schedule a class?',
       answer = 'Switch to Learning Partner, open the partner workspace and choose Publish a class. Verification is required even for free classes.',
       keywords = array['learning partner','partner','mentor','schedule','create','publish','class'],
       updated_at = now()
 where key = 'create-class';

update public.support_faqs
   set answer = 'Use Live chat inside the classroom. The Learning Partner may pause new posts or replies without hiding the conversation.',
       keywords = array['chat','question','live','reply','class','learning partner','mentor'],
       updated_at = now()
 where key = 'live-question';

update public.support_faqs
   set question = 'Why must Learning Partners be verified?',
       answer = 'Verification protects learners from misleading titles and applies even to free classes.',
       keywords = array['verify','verification','learning partner','partner','mentor','title','document'],
       updated_at = now()
 where key = 'mentor-verification';
