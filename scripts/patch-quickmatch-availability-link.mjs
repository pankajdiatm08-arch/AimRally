#!/usr/bin/env node
/**
 * The FOURTH advisory entry point.
 *
 * The "Taking requests now" strip on quick-match links straight into
 * `/advisory/new?partner=…`, gated only on the feature flag — no field
 * check. The availability row carries no vertical, so there is nothing to
 * check it against here; the link becomes the profile link instead, and the
 * profile page offers the advisory CTA correctly for partners who can take
 * one.
 *
 * That is a small deliberate loss: an eligible partner loses one shortcut in
 * one list. The alternative is offering a request that will be refused.
 */
import { readFileSync, writeFileSync } from "node:fs";

const p = "src/app/quick-match/page.tsx";
let t = readFileSync(p, "utf8");

const FROM = '{advisoryOn?<Link href={`/advisory/new?partner=${a.mentorId}&duration=${a.quickCallMinutes}`} className="btn-primary text-sm">Send a quick request</Link>:<Link href={`/mentors/${a.mentorId}`} className="btn-primary text-sm">V';
const TO = '{/* No advisory shortcut here: an availability row carries no field, and offering a request that the server will refuse is worse than one more click. The profile page knows the field and offers it correctly. */}{<Link href={`/mentors/${a.mentorId}`} className="btn-primary text-sm">V';

if (!t.includes(FROM)) {
  console.log("ANCHOR NOT FOUND — the strip may already be patched");
  process.exit(1);
}

writeFileSync(p, t.replace(FROM, TO));
console.log("patched the availability strip");
