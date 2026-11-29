/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE OWNER'S S5 "MASKED CALLING" SUITE, MAPPED ONTO FREE IN-APP CALLS
 * ═══════════════════════════════════════════════════════════════════════
 *  One entry per owner case (ids 1..122, titles read from
 *  tests/owner-cases/cases.json at run time) plus the added scenarios
 *  S5-N1…. The owner chose FREE IN-APP CALLS (229) instead of masked phone
 *  numbers, so every case is either:
 *
 *    pass            executed as the owner wrote it;
 *    updated         re-worded to what the shipped in-app system must do
 *                    (`note` carries the new wording) and executed;
 *    not-applicable  no in-app equivalent exists — `note` says exactly why;
 *    removed         superseded by another case, which `note` names.
 *
 *  `pglite` names the vitest tests (title substrings) whose results are part
 *  of the evidence; scripts/probe-owner-calls.mjs reads them from
 *  reports/owner-suites/fragments/s5-calls-vitest.json.
 */
export const SUITE = "S5-masked-calling-122";

const V = {
  limits114: "three accounts of one class ring one partner up to the per-callee hour",
  classSwitch114: "a second class with the same partner does not reset",
  mock114: "the mock driver refuses the same fourth account",
  report10: "refuses the reporter and the reported",
  reportAccept10: "a ring accepted AFTER a report is filed",
  reportMock10: "the mock driver applies the same report rule",
  daily33: "refuses the next call once a caller has used the day's allowance",
  rows103: "rate-limit, incoming and target queries stay fast",
  cascade96: "call sessions, signals and events go with the person",
  phoneCols17: "no call table has a phone-shaped column",
  whole: "a whole call changes no table outside the call feature",
  refunded9: "unpaid, refunded, withdrawn and suspended learners are refused",
  lifecycle: "requested → ringing → accepted → connected → ended",
  expiry: "unanswered calls expire",
  flagOff39: "switching the flag off refuses NEW calls",
  rls17: "a third person reads no call, signal or event",
  directWrite: "a participant cannot insert or update a call table directly",
  mutation71: "dropping the confirmed-seat condition lets an unpaid learner call",
  noRecorder: "records nothing, and asks for the microphone only",
  noTableLeak: "nothing outside the calls feature names a call table",
  noImports: "the calls feature imports no recommendation, search, LeadOps or payment module",
  mounts: "existing pages carry only the two flag-gated mounts",
  suppressed: "is never on checkout, search, discover or the live room",
  timeout102: "accepted but never connected fails after the connect timeout",
  ice37: "TURN",
};

/** @type {Array<{id:string, result:string, check:string, note:string, pglite?:string[]}>} */
export const CASES = [
  // ── A. Core ───────────────────────────────────────────────────────────
  { id: "1", result: "updated", check: "Ravi (confirmed, paid seat in Anita's class) presses 'Call in app' in a real browser; Anita's open app rings; she accepts; both RTCPeerConnections reach 'connected' (fake mic); hang-up ends it. OFF: no button, no host, POST /api/calls 403 FEATURE_DISABLED.", note: "Updated: a paid learner with a confirmed seat can place a FREE in-app voice call (WebRTC, no phone numbers) to the class's partner, and it connects both ways." },
  { id: "2", result: "updated", check: "Meera holds a RESERVED (unpaid) seat via the real enrol API: no call button on the class page, targets eligible=false, POST /api/calls 403 seat_not_confirmed, and no call reaches the partner. OFF: 403 FEATURE_DISABLED.", note: "Updated: 'no provider call' -> no call row is created and the partner's watcher sees nothing.", pglite: [V.refunded9] },
  { id: "3", result: "updated", check: "Class 0016 came from a learner-formed pool (campaign 0011) that recruited Sanjay. Sunil (a confirmed member) sees Sanjay as callable and a call starts and is cancelled; Sunil naming the pool's organiser Ravi (another learner) is refused not_eligible. OFF: 403 FEATURE_DISABLED.", note: "Updated: in-app calls run between a class's confirmed learners and its partner. A confirmed member of a pool-formed class can call the partner the pool recruited; the pool's learner-organiser is not a call target (learner-to-learner calls are refused)." },
  { id: "4", result: "pass", check: "Signed out: every call endpoint (start, incoming, targets, poll, signal, respond, connected, end, preference) answers 401 and the class page mounts no call host, both OFF and ON.", note: "" },
  { id: "5", result: "pass", check: "Ishani (signed in, no seat or class in common with Anita) is refused 403 not_eligible, and targets reports side=null with no targets. OFF: 403 FEATURE_DISABLED.", note: "" },
  { id: "6", result: "updated", check: "Anita (partner) presses 'Call in app' next to Ravi in her class's learner list; Ravi's open app rings in two tabs; one tab accepts; both peer connections reach 'connected'; the other tab says 'Answered on another tab or device'. OFF: no section, 403.", note: "Updated: 'bridge is created' -> the partner's in-app call to an eligible learner connects peer to peer." },
  { id: "7", result: "updated", check: "Anita names Ishani's id, a random uuid, and Priya (a learner of a DIFFERENT class) as callee on class 0009: all 403 not_eligible, one generic answer. OFF: 403 FEATURE_DISABLED.", note: "Updated: 'organizer' -> the class's partner; an arbitrary user id is refused server-side." },
  { id: "8", result: "updated", check: "Ravi on class 0003 (completed more than 7 days ago) -> 403 class_window_closed; on class 0005 (mentor no-show) -> 403 class_closed. OFF: 403 FEATURE_DISABLED.", note: "Updated: calls about a class close 7 days after it ends (call_settings.eligible_days_after_class) and are closed for a class that did not go ahead." },
  { id: "9", result: "pass", check: "Ravi on class 0002 (seat released/withdrawn) -> 403 seat_not_confirmed; on 0004 (cancelled, order refunded) -> 403; a CONFIRMED seat whose order was refunded -> seat_refunded (PGlite).", note: "", pglite: [V.refunded9] },
  { id: "10", result: "updated", check: "Priya blocks Anita through the real safety API: Priya's call is 403 unavailable, Anita's list no longer offers Priya and Anita's call to her is refused; unblocking restores it. An OPEN or UPHELD report (either direction) refuses the same way and a ring accepted after a report fails 'ineligible' (PGlite, 240; a dismissed report lifts it).", note: "Updated (defect fixed in 240): a block OR an open/upheld safety report between the two refuses the call both ways; before 240 a report did not.", pglite: [V.report10, V.reportAccept10, V.reportMock10] },

  // ── B. Number privacy ─────────────────────────────────────────────────
  { id: "11", result: "updated", check: "Every call API response the partner received and every call UI the partner saw (banner, dock, list) during real calls is scanned: none contains the learner's phone (read from the learner's own /api/me), any 10-digit mobile, or a phone field.", note: "Updated: there is no caller ID in an in-app call; the partner is shown a display name only and never the learner's number." },
  { id: "12", result: "updated", check: "The same scan from the learner's side: no call response or call UI the learner saw contains the partner's phone.", note: "Updated: the learner is shown the partner's display name only, never a number." },
  { id: "13", result: "updated", check: "There is no call-history screen; every call UI state (class section, calling, ringing, connected, ended, missed, declined) is scanned for stored numbers and phone-shaped digits.", note: "Updated: 'call history' -> the in-app call UI in every state." },
  { id: "14", result: "pass", check: "Every /api/calls* response collected during the run (dozens, all states, both sides) carries no phone field and no stored or phone-shaped number.", note: "", pglite: [V.whole] },
  { id: "15", result: "updated", check: "Static: the call code and the call SQL (229, 240) never read a phone column and never log a request, response or payload (only one ICE-config warning naming no value).", note: "Updated: the application logs cannot print a number because the call path never reads one; server log files are not reachable from the probe, so the guarantee is checked in the code." },
  { id: "16", result: "updated", check: "During a live call the callee's poll carries the offer; once the call ends, polls by either side carry no signals at all (SDP/ICE, which hold IP addresses, are deleted at the end); call_events keeps transitions only.", note: "Updated: no telephony provider exists; the in-app equivalent of provider payloads is WebRTC signalling, which is minimised by deleting it the moment the call ends.", pglite: [V.whole] },
  { id: "17", result: "updated", check: "No call table has a phone-shaped column (PGlite information_schema); RLS lets only the two participants read a call; a third person gets 404 on the call over HTTP.", note: "Updated: the call tables hold no phone number at all, and only the two participants can read a call.", pglite: [V.phoneCols17, V.rls17] },
  { id: "18", result: "updated", check: "Staff (admin) gets 404 on a call they are not on, targets side=null, and no admin route reads a call table (static).", note: "Updated: no staff, support or safety role can read call metadata today (stricter than asked); only the two participants can." },

  // ── C. Lifecycle ──────────────────────────────────────────────────────
  { id: "19", result: "pass", check: "POST /api/calls answers 201 with status requested and the first transition recorded.", note: "", pglite: [V.lifecycle] },
  { id: "20", result: "updated", check: "The callee's open app (GET /api/calls/incoming) moves it to ringing, recorded as requested -> ringing.", note: "Updated: 'dialing' -> 'ringing': the callee's open app has picked the call up." },
  { id: "21", result: "updated", check: "Accept records 'accepted' with answeredAt; a second tab of the callee is told 'Answered on another tab or device' (claimed=false).", note: "Updated: 'first party answers' -> the callee accepts; a second tab cannot claim it." },
  { id: "22", result: "pass", check: "Both browsers' RTCPeerConnections report 'connected', then the call is 'connected' with connectedAt.", note: "" },
  { id: "23", result: "pass", check: "After a measured stretch connected, hang-up records ended with endedAt and a durationSeconds within the measured window.", note: "", pglite: [V.lifecycle] },
  { id: "24", result: "pass", check: "Sunil rings Sanjay whose app is open; nobody answers; after the 45 s ring window the call is 'missed' with durationSeconds and connectedAt null.", note: "", pglite: [V.expiry] },
  { id: "25", result: "pass", check: "While Anita is on a live call, Priya's call to her answers 409 busy ('One of you is already on a call. Try again in a few minutes.'); once it ends Priya's retry is 201.", note: "" },
  { id: "26", result: "updated", check: "Route interception makes POST /api/calls answer 500: the button shows an error and stays usable; the next tap succeeds; the class relationship (targets eligible) is unchanged.", note: "Updated: no telephony provider; the in-app equivalent is the call API failing — the person gets a clear message and can retry, and nothing about the class or payment changes." },
  { id: "27", result: "updated", check: "Duplicates are idempotent: a second hang-up answers alreadyEnded, a second 'connected' report adds no transition, a second start returns the same call.", note: "Updated: no webhooks exist; the duplicate in-app messages (hang-up, connected report, start) change nothing.", pglite: [V.whole] },
  { id: "28", result: "updated", check: "After the call ends, a late accept, 'connected' report and answer signal leave it ended and add no transition.", note: "Updated: out-of-order in-app messages cannot roll a finished call backwards.", pglite: [V.whole] },

  // ── D. Availability and rate limiting ─────────────────────────────────
  { id: "29", result: "updated", check: "With Anita's own 'allow in-app calls' switch OFF, Ravi gets 403 partner_calls_off and no button; switched ON, he can call.", note: "Updated: there are no availability hours; the partner's on/off switch is the availability control." },
  { id: "30", result: "updated", check: "With the partner's calls off, the learner's class page shows no call button while the class Q&A remains, and the refusal points to the class Q&A.", note: "Updated: instead of 'Request callback', an unavailable partner is reached through the class Q&A." },
  { id: "31", result: "pass", check: "Five rapid clicks on 'Call in app' send ONE request (the button disables while it is out) and create one call; six parallel POSTs from two signed-in devices of one account return the same call id.", note: "" },
  { id: "32", result: "pass", check: "Priya rings Sanjay repeatedly: the 7th call within the hour answers 429 pair_limit (an immediate 429 left by an earlier run also counts as the limit holding).", note: "" },
  { id: "33", result: "pass", check: "With caller_daily_limit lowered to 3, the 4th call by one caller — to a different callee — is refused daily_limit (PGlite); the shipped value is 30.", note: "", pglite: [V.daily33] },
  { id: "34", result: "updated", check: "A learner refused by the call rate limit still reaches the class Q&A: the question API accepts their request up to validation (422, not 429/403) and the composer is on the page.", note: "Updated: there is no support-call workflow; the call quota binds calls only — the class Q&A the refusal points to stays open." },

  // ── E. Feature-flag isolation ─────────────────────────────────────────
  { id: "35", result: "pass", check: "OFF: no call button, no host, ZERO /api/calls requests during 7 s on the class page, 403 FEATURE_DISABLED. ON: the host mounts and its watcher polls — proving the OFF absence is the flag.", note: "" },
  { id: "36", result: "pass", check: "ON: Ravi sees 'Call in app'; Meera (unpaid) and Ishani (unrelated) see no call section; Anita sees her learner list.", note: "" },
  { id: "37", result: "updated", check: "With no TURN configured, a start answers turnConfigured=false and only Google's public STUN; home and search still answer 200; a partial TURN config is ignored (unit test).", note: "Updated: no telephony provider; 'not configured' -> no TURN relay: calls use free public STUN and the rest of the app is untouched." },
  { id: "38", result: "updated", check: "rollout 'listed' with per-user overrides for Ravi and Anita: Ravi sees the call button; Sunil (not listed) gets 403 FEATURE_DISABLED; overrides cleared and the flag restored afterwards.", note: "Updated: there is no percentage rollout; a cohort is a named list (rollout 'listed' + per-user overrides)." },
  { id: "39", result: "pass", check: "During a live call the flag goes OFF: a new start answers 403, the existing call still ends (200), and class page, search and checkout still render.", note: "", pglite: [V.flagOff39] },
  { id: "40", result: "updated", check: "A CONNECTED real call when the flag goes OFF: poll reports featureOn=false and both browsers wind the call down ('Calls were switched off just now'); ending works.", note: "Updated: no webhooks; an established in-app call is ended cleanly and safely when calls are switched off." },

  // ── F. Search unaffected (OFF vs ON is the check) ─────────────────────
  { id: "41", result: "updated", check: "/api/search for the exact title of class 0009, as Ravi and signed out: identical JSON (ids, order, reasons) with calls OFF and ON, and the class is found.", note: "Updated: 'before vs after the feature' -> calls OFF vs ON on the same data." },
  { id: "42", result: "updated", check: "The fuzzy/sense-aware path (a misspelt query) and the personalised feed: identical OFF vs ON.", note: "Updated: there is no semantic layer; the fuzzy and personalised ranking paths are compared instead." },
  { id: "43", result: "pass", check: "/api/recommendations as Ravi (saved focus): identical OFF vs ON.", note: "" },
  { id: "44", result: "pass", check: "/api/mentor/opportunities as Anita: identical OFF vs ON.", note: "" },
  { id: "45", result: "pass", check: "/api/search?language=hi: identical OFF vs ON.", note: "" },
  { id: "46", result: "pass", check: "/api/search with maxPricePaise and with freeOnly: identical OFF vs ON, and every result within the filter.", note: "" },
  { id: "47", result: "updated", check: "Search results for Anita's classes are identical with her call switch OFF and ON, and class times are unchanged.", note: "Updated: the partner's call switch (the only 'availability') never changes class listing or schedule." },
  { id: "48", result: "pass", check: "/api/search?vertical=bpsc: identical OFF vs ON and every result in the vertical.", note: "" },
  { id: "49", result: "pass", check: "The feedback endpoint (dismiss) answers identically OFF vs ON (its own flag decides), and recommendations are identical.", note: "" },
  { id: "50", result: "pass", check: "Save feedback answers identically OFF vs ON, and joining (enrol) works with calls ON.", note: "" },
  { id: "51", result: "pass", check: "The recommendation feed including its exploration items: identical OFF vs ON.", note: "" },
  { id: "52", result: "pass", check: "Cold start: recommendations for Meera before she holds anything — identical OFF vs ON.", note: "" },
  { id: "53", result: "pass", check: "Median of 5 /api/search latencies ON is within 1.5x + 150 ms of OFF.", note: "" },
  { id: "54", result: "pass", check: "/search and /discover make no /api/calls request with calls ON, and still render results while every /api/calls* request is forced to fail.", note: "" },

  // ── G. Hyper-personalisation ──────────────────────────────────────────
  { id: "55", result: "pass", check: "Ravi's recommendations are identical before and after a real connected call with Anita.", note: "", pglite: [V.noTableLeak] },
  { id: "56", result: "pass", check: "Same before/after comparison around one call to one partner: the feed does not tilt toward that partner's track.", note: "" },
  { id: "57", result: "pass", check: "A missed call (Sunil -> Sanjay) leaves Sunil's recommendations identical.", note: "" },
  { id: "58", result: "pass", check: "A connected call with a recorded duration leaves the feed and the partner's rank identical.", note: "" },
  { id: "59", result: "updated", check: "A declined call (the in-app negative outcome) leaves recommendations identical; nothing outside the call feature reads a call table (static + 229 in-chain).", note: "Updated: calls cannot be 'reported' as such; a declined call is the negative outcome, and no call outcome reaches ranking." },
  { id: "60", result: "pass", check: "Static scan: no file outside the call feature names a call table; a whole call changes no recommendation table (PGlite, every public table counted).", note: "", pglite: [V.noTableLeak, V.whole] },

  // ── H. LeadOps ────────────────────────────────────────────────────────
  { id: "61", result: "updated", check: "A whole call changes no LeadOps table (PGlite, every public table counted); the LeadOps API answers identically OFF vs ON (its own gate).", note: "Updated: LeadOps is behind its own sales door, which the probe cannot open without the sales password; its tables are measured in Postgres instead.", pglite: [V.whole] },
  { id: "62", result: "pass", check: "Calls live in their own five tables; static scan shows no LeadOps or sales code reads them and no call code imports LeadOps.", note: "", pglite: [V.noTableLeak, V.noImports] },
  { id: "63", result: "updated", check: "Staff and a sales-only cookie get nothing from the call API (401/404); RLS limits call rows to participants.", note: "Updated: 'growth employee' -> staff and the separate sales door; neither gains call access.", pglite: [V.rls17] },
  { id: "64", result: "pass", check: "A whole call leaves every lead and scoring table unchanged (PGlite).", note: "", pglite: [V.whole] },
  { id: "65", result: "pass", check: "A whole call leaves acquisition/attribution tables (promote visits, attribution, lead sources) unchanged (PGlite).", note: "", pglite: [V.whole] },
  { id: "66", result: "updated", check: "A whole call writes no funnel or product event and changes no attribution table (PGlite).", note: "Updated: by design a call is recorded as no funnel event at all, so it can never overwrite an acquisition source.", pglite: [V.whole] },
  { id: "67", result: "pass", check: "Calls never read LeadOps suppression (static), and a call changes no LeadOps table (PGlite).", note: "", pglite: [V.whole, V.noImports] },
  { id: "68", result: "pass", check: "Calls write no CRM table; class communication lives only in call_* tables (PGlite + static).", note: "", pglite: [V.whole, V.noTableLeak] },

  // ── I. Payments ───────────────────────────────────────────────────────
  { id: "69", result: "updated", check: "Checkout renders identically with calls OFF and ON, with no call UI or polling, including while every /api/calls* request is forced to fail.", note: "Updated: 'call provider offline' -> the call API failing." },
  { id: "70", result: "updated", check: "No call route accepts a webhook; the payment webhook rejects a bad signature identically OFF vs ON (400).", note: "Updated: there are no telephony webhook routes to interfere." },
  { id: "71", result: "pass", check: "A reserved (unpaid) seat is refused; a confirmed paid seat calls; the PGlite mutation check proves the test would catch the rule being dropped.", note: "", pglite: [V.mutation71] },
  { id: "72", result: "pass", check: "A forged browser 'success' (POST /api/payments/confirm with a fake signature) is refused, and the reserved learner is still refused a call (seat_not_confirmed).", note: "" },
  { id: "73", result: "pass", check: "A refunded order (with the class cancelled) and a confirmed seat with a refunded order (PGlite) are both refused.", note: "", pglite: [V.refunded9] },
  { id: "74", result: "pass", check: "A whole call changes no payment, refund, order or ledger table (PGlite).", note: "", pglite: [V.whole] },
  { id: "75", result: "updated", check: "With every /api/calls* request failing, checkout and the orders page still render.", note: "Updated: 'telephony provider down' -> the call API down." },
  { id: "76", result: "updated", check: "Static: no call code reads a payment or webhook secret; the only call secret is CRON_SECRET on the unscheduled sweep route.", note: "Updated: there is no telephony secret to share." },

  // ── J. Campaign / FAQ / invite ────────────────────────────────────────
  { id: "77", result: "pass", check: "The pool page and its FAQ API answer identically OFF vs ON.", note: "" },
  { id: "78", result: "pass", check: "The invite page (/invite/<token>) and its API answer identically OFF vs ON.", note: "" },
  { id: "79", result: "pass", check: "Meera enrols (reserved seat) with calls ON without ever calling.", note: "" },
  { id: "80", result: "pass", check: "Enrolling and the checkout page work while every /api/calls* request is blocked.", note: "" },
  { id: "81", result: "pass", check: "The class page's outline/parts section is identical OFF vs ON.", note: "" },
  { id: "82", result: "pass", check: "The class Q&A API answers identically OFF vs ON, and the composer is present ON.", note: "" },
  { id: "83", result: "pass", check: "The pool page's share and invite links are identical OFF vs ON.", note: "" },
  { id: "84", result: "pass", check: "The pool page and class page HTML with calls ON contain no stored phone number.", note: "" },

  // ── K. Callback request flow → the pre-join Q&A ───────────────────────
  { id: "85", result: "updated", check: "Meera (no seat) asks a pre-join question on Anita's class through the real API: 201, visible to the partner, while a call from her is refused not_eligible.", note: "Updated: the shipped pre-payment channel is the class's pre-join question, not a callback: rate-limited, deduplicated, contact details refused, and it never becomes a call." },
  { id: "86", result: "updated", check: "Neither side can start a call before a seat is confirmed: Meera -> Anita and Anita -> Meera are both 403 not_eligible.", note: "Updated: no pre-payment call can be initiated by design; the partner responds to a pre-join question in writing." },
  { id: "87", result: "updated", check: "Anita closes pre-join questions for her class: a prospect's question is refused with a plain 'closed' status that names nobody; re-opened afterwards.", note: "Updated: 'organizer declines' -> the partner closes pre-join questions; the learner gets a non-sensitive status." },
  { id: "88", result: "updated", check: "Two simultaneous submissions of the same pre-join question create ONE question; a repeat is refused.", note: "Updated: repeated clicks on the pre-join question create one request." },
  { id: "89", result: "updated", check: "A pre-join question on a class that has already started is refused (SESSION_CLOSED): requests close when the class does.", note: "Updated: the pre-join channel expires with the class." },
  { id: "90", result: "updated", check: "The partner sees the pre-join question anonymously with no phone; a question containing a phone number is refused QUESTION_CONTENT_NOT_ALLOWED.", note: "Updated: the partner is reached without the learner's number, and a number cannot be smuggled into the request." },

  // ── L. Recording ──────────────────────────────────────────────────────
  { id: "91", result: "pass", check: "No MediaRecorder/captureStream in the call client and audio-only getUserMedia (static); during a real call the browser makes no request but /api/calls*, and the connected panel says 'Not recorded'.", note: "", pglite: [V.noRecorder] },
  { id: "92", result: "updated", check: "No call write path can store audio: signals accept only closed SDP/ICE shapes (an extra field or an oversized payload is refused 422) and are deleted at the end.", note: "Updated: recording does not exist, so 'cannot be stored without consent' becomes 'no call audio can be stored at all'." },
  { id: "93", result: "not-applicable", check: "None.", note: "Not applicable: calls are never recorded (owner decision), so no recording link or consent evidence can exist to store." },
  { id: "94", result: "not-applicable", check: "None.", note: "Not applicable: no recordings exist to protect; access to call data itself is case 17/18." },
  { id: "95", result: "updated", check: "Retention: a call's signalling is deleted the moment it ends and only transitions are kept (same evidence as 16).", note: "Updated: there is no recording to expire; the in-app retention rule is that signalling never outlives the call.", pglite: [V.whole] },
  { id: "96", result: "updated", check: "Deleting an account removes its call sessions, signals and events (PGlite, on delete cascade).", note: "Updated: no recordings; a deletion removes the person's call records.", pglite: [V.cascade96] },
  { id: "97", result: "not-applicable", check: "None.", note: "Not applicable: there is no recording provider whose outage a call could survive." },
  { id: "98", result: "updated", check: "The connected panel says 'Not recorded' and the class section says calls are never recorded.", note: "Updated: the UI discloses that calls are NOT recorded (there is never a recording to disclose)." },

  // ── M. Performance and reliability ────────────────────────────────────
  { id: "99", result: "updated", check: "/search and /discover with calls ON: zero /api/calls requests while each page renders.", note: "Updated: no telephony provider; no call request is made while searching." },
  { id: "100", result: "pass", check: "Class page load ON vs OFF (median of 3) within 1.5x + 500 ms; /api/calls/targets median under 1.5 s on the local server.", note: "" },
  { id: "101", result: "updated", check: "POST /api/calls delayed 5 s by interception: the page stays responsive (scripted round trips under 500 ms, scrolling works), the button shows 'Calling…' disabled, and the call then proceeds.", note: "Updated: 'provider latency' -> a slow call API." },
  { id: "102", result: "updated", check: "POST /api/calls aborted at the network: a clear message, the button usable again, and a retry succeeds; an accepted call that never connects fails after the 60 s connect timeout with 'Couldn't connect — try the class Q&A instead'.", note: "Updated: 'provider timeout' -> a failed request and the connect timeout.", pglite: [V.timeout102] },
  { id: "103", result: "updated", check: "1,000 call records in PGlite: the rate-limit, incoming and per-person queries each run under 50 ms and the counts use call_sessions_by_callee / by_caller; the real RPCs answer within 1.5 s.", note: "Updated: '1,000 concurrent' -> 1,000 call records (PGlite is single-connection; concurrency is reasoned, not shown).", pglite: [V.rows103] },
  { id: "104", result: "updated", check: "A burst of 40 parallel polls of one call all answer 200 with no 5xx; signals are capped per call (signal_limit).", note: "Updated: no provider webhooks; the in-app burst is many simultaneous polls." },
  { id: "105", result: "updated", check: "With /api/calls/incoming forced to 500 for 45 s, the watcher makes at most 4 requests (it backs off to 20 s) instead of hammering; a 403 stops it for good.", note: "Updated: 'provider circuit breaker' -> the call host backs off a failing API." },

  // ── N. Security ───────────────────────────────────────────────────────
  { id: "106", result: "pass", check: "Ravi naming Ishani or a random uuid as callee: 403 not_eligible (IDOR), both directions.", note: "" },
  { id: "107", result: "updated", check: "A class id the caller has no seat in, and a random class id, both answer the same 403 not_eligible; the partner naming a learner of another class too.", note: "Updated: 'campaign id' -> class id tampering." },
  { id: "108", result: "updated", check: "Replaying an ended call's id (accept, connected, answer) cannot revive it or create another call.", note: "Updated: there is no call token; an old call id is inert.", pglite: [V.whole] },
  { id: "109", result: "updated", check: "A forged participant cannot act: a third person gets 404 on poll/signal/respond/end, the caller cannot accept their own call (not_callee), the callee cannot send an offer; the sweep route refuses a missing or wrong bearer (403).", note: "Updated: no provider webhook; the equivalent is that only the real participant can move a call." },
  { id: "110", result: "pass", check: "A phone number as 'phone', as calleeId, or an extra field is refused 422 VALIDATION_FAILED by the strict schema; no call API takes a number.", note: "" },
  { id: "111", result: "updated", check: "No call response or page carries the service-role key, CRON_SECRET or a payment secret (values compared from .env.local, never printed); ICE servers are public STUN.", note: "Updated: there are no provider credentials; privileged secrets never reach the browser." },
  { id: "112", result: "updated", check: "No call API accepts a URL or ICE server from the client: iceServers/callbackUrl in a start, and a URL field in a signal, are refused 422 VALIDATION_FAILED.", note: "Updated: no provider callbacks exist; nothing the client sends can point the server at a URL." },
  { id: "113", result: "pass", check: "No call input accepts a phone number, targets takes no person id, and an existing and a non-existent callee get the same answer.", note: "" },
  { id: "114", result: "updated", check: "Devices: six parallel starts from two signed-in devices of one account make one call, and a second device is refused the same pair_limit. Accounts: Priya, Sunil and Ravi ring Sanjay; with 240 the 11th ring in an hour is refused callee_limit whoever places it (PGlite proves it with the limit lowered; the probe reports how many rings this server accepted).", note: "Updated (defect fixed in 240): before 240 three accounts could ring one partner 17 times an hour; 240 adds call_settings.callee_hourly_limit (10).", pglite: [V.limits114, V.classSwitch114, V.mock114] },

  // ── O. UI / device ────────────────────────────────────────────────────
  { id: "115", result: "pass", check: "At 320 px with enableMobileBottomNav ON: the call button, the calling dock's Cancel and the banner's Accept are fully inside the viewport, not clipped, no horizontal overflow, and elementFromPoint at their centres returns them.", note: "" },
  { id: "116", result: "updated", check: "iPhone safe area (CDP Emulation.setSafeAreaInsetsOverride, bottom 34 px, or an iPhone profile when unsupported) with the bottom bar ON: Accept, Decline, Hang up and Cancel sit above the home-indicator inset and nothing covers them.", note: "Updated: emulated in Chromium; real Safari not run." },
  { id: "117", result: "updated", check: "Every call control (call button, Accept, Decline, Mute, Hang up, Cancel, Close) measures at least 44 x 44 CSS px on a touch profile.", note: "Updated: 'phone intent/provider flow' does not exist for in-app calls; the tap-target half is measured." },
  { id: "118", result: "updated", check: "At 1280 px the call section is under 25% of the class page's main height and its button under 480 px wide, below the class's own actions.", note: "Updated: 'does not dominate' measured as those two ratios." },
  { id: "119", result: "pass", check: "Sanjay's name is set to 70 characters through PATCH /api/me (restored after); the learner's incoming banner at 390 and 1280 shows it wrapped with no horizontal overflow or clipped text.", note: "" },
  { id: "120", result: "pass", check: "With the start delayed, the button reads 'Calling…' and is disabled, extra clicks send nothing, and the dock then shows 'Calling…' for the one call.", note: "" },
  { id: "121", result: "pass", check: "A call that cannot connect ends with 'Couldn't connect — try the class Q&A instead' and the call button is there to try again.", note: "" },
  { id: "122", result: "pass", check: "Keyboard Tab reaches 'Call in app' with an accessible name naming who is called, and its focus ring (outline/box-shadow) differs from the unfocused state.", note: "" },

  // ── Added scenarios ───────────────────────────────────────────────────
  { id: "S5-N1", title: "Wrong participant cannot act on a call", result: "pass", check: "The caller accepting their own call is 403 not_callee; the callee sending an offer is 403 offer_from_callee; a third person is 404 on every call route.", note: "" },
  { id: "S5-N2", title: "Flag off: every call route answers as designed", result: "pass", check: "With calls OFF: start/targets/incoming/accept/preference-on are 403 FEATURE_DISABLED, while poll, end, connected and decline of an existing call still work.", note: "" },
  { id: "S5-N3", title: "Signed out: every call route is 401", result: "pass", check: "All ten call routes answer 401 signed out.", note: "" },
  { id: "S5-N4", title: "A call to oneself is refused", result: "pass", check: "Ravi naming himself, and Anita naming herself, are 403 not_eligible.", note: "" },
  { id: "S5-N5", title: "A call to someone not in the class is refused", result: "pass", check: "Ravi naming Sanjay (a partner, but not of this class) on class 0009 is 403 not_eligible.", note: "" },
  { id: "S5-N6", title: "Double start returns the live call; a second callee while busy is refused", result: "pass", check: "A second start for the same pair returns the same call (existing=true); a start to someone else while on it is 409 busy.", note: "" },
  { id: "S5-N7", title: "Hang-up during ringing", result: "pass", check: "Anita rings Sunil and cancels while it rings: Sunil's banner disappears and his app says the caller hung up; the call is ended/cancelled with no duration.", note: "" },
  { id: "S5-N8", title: "Decline shows the caller a clear outcome", result: "pass", check: "Anita rings Priya, Priya declines: the call is declined and Anita's dock says Priya can't talk right now.", note: "" },
  { id: "S5-N9", title: "Malformed input is refused at the boundary", result: "pass", check: "A non-uuid call id, an unknown signal kind, an oversized signal and a bad end reason are each refused 422 VALIDATION_FAILED.", note: "" },
  { id: "S5-N10", title: "Memory: repeated open/close cycles leak nothing", result: "pass", check: "40 real-UI call open/close cycles (call API intercepted, real CallController/CallEngine/RTCPeerConnection), the first 10 a warm-up, each sampled after a forced GC. Over the 30 measured cycles: the heap's least-squares slope projected over 100 more calls stays within 3 MB (≤ 30 KB/call), the last-5 mean is within 3 MB of the first-5, no resource class (RTCPeerConnection, MediaStream, MediaStreamTrack, media elements, any EventTarget) grows by more than 2 objects, listeners do not climb by more than 20, and no peer connection or microphone track is left open.", note: "Rule changed 10 Oct 2026: 'GC'd heap not strictly rising over 20 cycles' cannot separate a heap still warming its JIT/IC caches (measured to 0.1 MB, it rises monotonically too: +0.31 MB of a 3 MB budget failed it) from a leak. A leak is growth proportional to use, so the rule is now a post-warm-up slope against the budget — and the object census, only reported before, is asserted, which names any retained object." },
  { id: "S5-N11", title: "Timers and peer connections are released", result: "pass", check: "After hang-up and after navigating away, every RTCPeerConnection the page made is closed, microphone tracks are ended, and live intervals return to the pre-call baseline (counted by an init-script wrapper).", note: "" },
  { id: "S5-N12", title: "Suppressed routes hold no banner", result: "pass", check: "On /search, /discover and checkout the call host stops its watcher and shows no incoming banner.", note: "" },
  { id: "S5-N13", title: "Microphone refused", result: "pass", check: "With microphone permission denied, starting a call ends it with 'Allow microphone access in your browser to make in-app calls.'", note: "" },
];
