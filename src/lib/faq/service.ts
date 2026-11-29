/**
 * ═══════════════════════════════════════════════════════════════════════
 *  GUARDRAIL 3 — THE EXISTING contentScan, OVER EVERY ANSWER
 * ═══════════════════════════════════════════════════════════════════════
 *  `scanForOffPlatformContact` already guards session titles and
 *  descriptions (`src/lib/sessions/contentScan.ts`, called from
 *  `sessions/service.ts`). It is not re-implemented here, and no second
 *  scanner is invented: an answer on a public page is exactly the surface
 *  its header describes — free text a creator writes, read by somebody
 *  deciding whether to pay.
 *
 *  ⚠️  REFUSED HERE, NOT ROUTED TO REVIEW. THIS IS A DELIBERATE DEPARTURE
 *      FROM `contentScan`'s OWN "WARN, DO NOT BLOCK" RULE, AND IT APPLIES
 *      TO THIS SURFACE ONLY.
 *
 *      That rule is right for a session title: a false positive there
 *      costs a partner their listing, and review costs a reviewer thirty
 *      seconds. An FAQ is different in who reads it. It is written FOR
 *      people who have not joined — no order, no escrow, no dispute route,
 *      no prior relationship with the creator — which makes it the
 *      highest-value place in the product to plant a number, because the
 *      reader has the most reason to trust it and the least protection if
 *      it is not the creator's.
 *
 *      And review does not close that gap from the CREATOR's side.
 *      `pending_review` hides the entry until somebody looks, which
 *      protects the reader while telling the author nothing: they believe
 *      it published. Refusing is the only version where the person who can
 *      fix it finds out, straight away, and is told what to write instead.
 *
 *  ⚠️  THE FAQ SURFACE ADDS ONE RULE: EMAIL ADDRESSES. `contentScan`
 *      exports two entry points and this file calls the FAQ one. A mentor
 *      bio and a session description still allow an address, because
 *      nobody decided to tighten those and both of them also refuse
 *      rather than review. The justification for treating the FAQ
 *      differently is the same one the rest of this header makes: the
 *      reader has not joined, so an address here is a live route off the
 *      platform aimed at somebody with no order and no dispute route.
 *
 *  ⚠️  AND IT IS NO LONGER THE LAST LINE. Migration 216 puts a
 *      conservative version of the same refusal in Postgres, on a trigger
 *      over `faq_entries`, because these RPCs are `security definer` and
 *      anybody with a session can POST straight at PostgREST. This layer
 *      is the one that produces a sentence worth reading; that one is the
 *      one that cannot be skipped.
 *
 *      The two are deliberately NOT the same rule. Postgres catches only
 *      the unambiguous shapes (a 10-digit Indian mobile, an email, a
 *      handle with a digit or a dot in it, a wa.me/t.me/instagram URL),
 *      because a false positive there arrives with no explanation
 *      attached. False negatives in Postgres are covered by this layer.
 *
 *      The outcome-guarantee rule is untouched and still routes to review
 *      — `faq_outcome_guarantee_flagged` decides that in SQL, and the
 *      argument for review there (a phrase list cannot tell a claim from
 *      its honest denial) is unaffected by any of this.
 *
 *  ⚠️  THIS IS THE ONLY WAY IN FROM TYPESCRIPT. `faq_entries` has one
 *      policy and it is `for select`, so no direct table write can skip
 *      the RPCs. The two route handlers run the identical scan a step
 *      earlier so they can answer with a specific sentence; this one is
 *      the authority for anything that is not a route handler.
 *
 *      What it was NOT is the only way in FULL STOP, and saying so here
 *      was wrong until 216. The RPCs are granted to `authenticated`, so a
 *      request that never touches this process reaches them directly —
 *      which is precisely the hole the trigger closes.
 */
import { store, type FaqForParent } from "@/lib/db";
import { DataError, type FaqReviewStatus } from "@/lib/db/types";
import { contactRefusalMessage, scanFaqForOffPlatformContact } from "@/lib/sessions/contentScan";
import type { FaqParent } from "@/lib/db/repositories/faq";

export type FaqWriteResult = {
  id: string;
  reviewStatus: FaqReviewStatus;
  reviewReason: string | null;
};

/**
 * Throws rather than returning a reason. `DataError` carries the same
 * stable code the RPCs raise, so `failFromError` maps it to 422 whichever
 * driver is underneath and whichever caller reached here.
 */
function refuseContactDetails(question: string, answer: string): void {
  const findings = scanFaqForOffPlatformContact(question, answer);
  if (findings.length === 0) return;
  throw new DataError("CONTACT_DETAILS_NOT_ALLOWED", contactRefusalMessage(findings));
}

export async function readFaq(parent: FaqParent): Promise<FaqForParent> {
  return store().faq.forParent(parent);
}

export async function addFaqEntry(input: {
  parent: FaqParent;
  question: string;
  answer: string;
  sortOrder?: number;
}): Promise<FaqWriteResult> {
  refuseContactDetails(input.question, input.answer);
  /*
   * `reviewReason` is still passed, and is now always null. The RPC
   * parameter stays: it is the channel a future non-contact finding would
   * use, it is pinned by `faqEntries.test.ts`, and removing it would be a
   * signature change to a security-definer function for no gain.
   */
  return store().faq.add({
    parent: input.parent,
    question: input.question,
    answer: input.answer,
    sortOrder: input.sortOrder,
    reviewReason: null,
  });
}

export async function updateFaqEntry(input: {
  entryId: string;
  question?: string;
  answer?: string;
  sortOrder?: number;
}): Promise<FaqWriteResult> {
  /*
   * The scan runs over what is actually being written. When only the
   * ordering moves, both text fields are absent and there is nothing new
   * to scan — so a reorder is never refused for text it is not changing,
   * and the RPC keeps the row's existing review state, which is what stops
   * a reorder quietly re-publishing something already under review.
   */
  if (input.question !== undefined || input.answer !== undefined) {
    refuseContactDetails(input.question ?? "", input.answer ?? "");
  }

  return store().faq.update({
    entryId: input.entryId,
    question: input.question ?? null,
    answer: input.answer ?? null,
    sortOrder: input.sortOrder ?? null,
    reviewReason: null,
  });
}

export async function removeFaqEntry(entryId: string): Promise<void> {
  await store().faq.remove(entryId);
}
