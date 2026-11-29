# Learner credentials, public proof and DigiLocker

## Goal

A learner can build credibility across any field—academic, vocational, professional, creative or technical—without the platform claiming more than the evidence proves.

Examples:

- exam result or scorecard
- school/college/university study
- professional certification
- apprenticeship or employment evidence
- Credly badge
- LinkedIn/company/institution profile
- six-month course completed under a named instructor
- MentorPool attendance-backed certificate

## Trust labels

| Label | Meaning |
|---|---|
| Self-declared | entered by the learner; no external check |
| External evidence | HTTPS link is available; URL itself is not verification |
| Link reviewed | platform checked destination/relevance at a point in time |
| Learning Partner endorsed | the named verified partner confirmed a course they delivered |
| MentorPool issued | derived from platform attendance/completion data |
| DigiLocker reference reviewed | a human reviewed the consented reference/document information |
| DigiLocker API verified | produced only by the approved server-side Requester integration |

Public cards and badges must always display one of these meanings.

## Data and privacy

- Credential profile publication is opt-in.
- Each credential/link is separately opt-in.
- Contact details, private documents, reviewer notes and provider metadata are not public.
- Only HTTPS external links are accepted.
- Private/localhost destinations and URL credentials are rejected.
- Learners can delete or make proof private.
- A Learning Partner can endorse only a course credential that identifies them; they cannot verify an exam result, degree or employment claim.

## Current product paths

- Learner wallet: `/credentials`
- Public profile: `/learners/[username]`
- Learning Partner endorsements: `/mentor/endorsements`
- Admin review: `/admin/learner-credentials`

Feature flags:

- `enableLearnerCredentials`
- `enableLearnerProfileLinks`
- `enablePublicLearnerProfiles`
- `enableCredentialEndorsements`
- `enableDigiLockerCredentials`

## DigiLocker modes

### 1. Reviewed reference mode

Works without Requester credentials:

1. learner creates a credential and provides consented DigiLocker document reference fields;
2. platform verification staff review the evidence;
3. result is labelled `DigiLocker reference reviewed`;
4. it is never presented as API verified.

### 2. Approved Requester/API mode

Requires external onboarding and signed terms through API Setu/DigiLocker:

1. register MentorPool as a Requester;
2. register production domain and exact callback URL;
3. receive sandbox/production client credentials and approved document scopes;
4. implement/test the provider authorisation, token exchange and document-fetch contract against the issued API specification;
5. validate state/nonce, consent, issuer/document type, document hash/reference and provider response server-side;
6. call the service-role-only `record_digilocker_provider_verification` RPC;
7. retain the minimum provider metadata needed for audit and never expose it publicly;
8. enable `enableDigiLockerCredentials` for a small test audience before broad rollout.

Environment readiness fields:

```dotenv
DIGILOCKER_REQUIRED=false
DIGILOCKER_REQUESTER_CLIENT_ID=
DIGILOCKER_REQUESTER_CLIENT_SECRET=
DIGILOCKER_REDIRECT_URI=https://learn.example.com/api/credentials/digilocker/callback
```

The repository intentionally does not invent provider endpoints or claim a working OAuth flow before approved Requester credentials and the current specification are available.

## Credly, LinkedIn, company and institution links

These are evidence links, not API integrations. The learner can add them through the profile-links panel. Administrators can approve/reject the destination; approval means the link was reviewed, not that MentorPool guarantees every statement on the remote page.

## Long-term course proof

A course credential supports:

- title
- issuer/training organisation
- field/domain
- start/completion dates
- duration in months
- instructor name
- optional matched Learning Partner account
- external evidence URL or MentorPool course record
- optional Learning Partner endorsement

This model is domain-neutral and works for software, finance, language, solar installation, fitter training, design, exam preparation and other study areas.
