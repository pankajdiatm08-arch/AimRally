-- 101 — Install/share surface and first-party referral deep-link controls.
--
-- No third-party deep-link vendor is required. Public HTTPS URLs remain the
-- canonical links. Native Android/iOS applications can later claim the same
-- domain through Digital Asset Links / Apple Associated Domains, while the
-- web app remains the fallback when no native app is installed.

insert into public.feature_flags(
  key,enabled,label,description,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableInstallHub',true,'Install and share hub','Show the install/share surface with PWA installation guidance and configured native-store links.','growth','low','active',null,null,true,false,true),
  ('enableQrSharing',true,'First-party QR sharing','Generate same-origin QR codes for public MentorPool links without a QR SaaS.','growth','low','active',null,null,true,false,true),
  ('enableReferralDeepLinks',false,'Referral deep links','Allow a referral code in a first-party shared URL to survive browse → sign-in → learner onboarding. Existing referral rewards still qualify only after attendance.','growth','medium','beta',null,null,true,true,true),
  ('enableNativeStoreLinks',false,'Native store links','Show Google Play / Apple App Store buttons only when real store URLs are configured. The PWA remains available without native binaries.','growth','low','beta',null,null,true,false,true)
on conflict(key) do update set
  label=excluded.label,description=excluded.description,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,
  is_connected=excluded.is_connected;
