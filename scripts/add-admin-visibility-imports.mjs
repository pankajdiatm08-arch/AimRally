#!/usr/bin/env node
/**
 * One-shot import insertion, as a file rather than `node -e`: PowerShell
 * mangles escaped quotes inside inline scripts, and this is the second time
 * that has cost a round trip.
 */
import { readFileSync, writeFileSync } from "node:fs";

const ANCHOR = 'import TermsEditor from "@/components/admin/TermsEditor";';
const LINE = 'import AdminVisibilityControl from "@/components/admin/AdminVisibilityControl";';

for (const file of ["src/app/sessions/[id]/page.tsx", "src/app/campaigns/[id]/page.tsx"]) {
  const text = readFileSync(file, "utf8");
  if (text.includes("import AdminVisibilityControl")) { console.log(`already there: ${file}`); continue; }
  if (!text.includes(ANCHOR)) { console.log(`ANCHOR NOT FOUND: ${file}`); continue; }
  writeFileSync(file, text.replace(ANCHOR, `${LINE}\n${ANCHOR}`));
  console.log(`added: ${file}`);
}
