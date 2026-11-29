# V12 low-cost identity and communication channels

## Principle

MentorPool owns account membership, roles, consent, rate limits, audit and notification state. External systems only transport an OAuth assertion or a message. The durable in-product inbox remains the no-message-vendor baseline.

## Authentication choices

| User situation | Path | External requirement | Feature control |
|---|---|---|---|
| Any email, including Outlook/Yahoo/college/company | Supabase magic link or email OTP | Production SMTP or approved email hook | `enableAnyEmailLogin` |
| Google account | Supabase Google OAuth | Google identity configuration | `enableGoogleLogin` |
| Microsoft/Outlook account | Supabase Azure OAuth | Microsoft identity configuration | `enableMicrosoftLogin` |
| Phone but no email | MentorPool OTP rules plus phone delivery | SMS/WhatsApp provider and applicable telecom/template approval | `enablePhoneOtpLogin` |
| No email and no phone | Assisted onboarding | Institution/admin/guardian identity evidence; future passkey/recovery credential | No unsafe public self-service path |

MentorPool can own OTP generation, hashing, expiry, resend/attempt limits, auditing and session rules. It cannot deliver an SMS or WhatsApp message through a telecom network without an external transport.

## Notifications

- Every event is first recorded in the in-product inbox.
- Email and WhatsApp are evaluated for the intended recipient through global, audience and per-user settings.
- A disabled, unavailable or unconfigured channel never rolls back the class/payment/support action.
- Optional transports may be added behind the notification seam without changing business workflows.

## FormSubmit boundary

FormSubmit is useful only as a best-effort anonymous general-contact fallback after the native support request fails.

Allowed payload:

- name;
- reply email;
- category;
- subject;
- general message.

Never send through FormSubmit:

- authentication links or OTPs;
- payment, order or refund facts;
- credentials or verification documents;
- private class/session context;
- support-thread history;
- bank, tax or identity data.

The route enforces HTTPS, an allowlisted endpoint, rate limiting and sensitive-content refusal. If it is not configured, the native support center remains the source of truth.

## Nearby and local discovery

Both sides are optional and independently controlled:

- learners opt into privacy-safe Learning Circles/search-intent sharing;
- verified Learning Partners separately opt into the local-demand radar;
- matching uses coarse city/area, topic, language, availability and delivery mode;
- peer identity appears only through the existing mutual-consent flow;
- the partner radar returns demand bands and public-venue opportunity context, not learner identity, exact count, GPS, address or contact detail.

## Activation pattern

1. Keep the master switch off.
2. Configure the provider and audience states.
3. Prove delivery or login in QA.
4. Force on for named internal user IDs.
5. Expand to the learner/partner/anonymous audience.
6. Enable master/global access after abuse and recovery checks pass.

Master OFF always wins. Per-user targeting begins only after an identity exists; it cannot apply to an unknown anonymous visitor before sign-in.
