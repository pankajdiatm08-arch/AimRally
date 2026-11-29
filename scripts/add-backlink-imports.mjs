#!/usr/bin/env node
/**
 * One-shot: add the BackLink import to the pages that just gained a back
 * link. Written as a file rather than an inline -e because PowerShell mangles
 * escaped quotes inside node -e, and a half-applied edit across five files is
 * worse than a script that is obviously repeatable.
 */
import { readFileSync, writeFileSync } from "node:fs";

const FILES = [
  "src/app/settings/notifications/page.tsx",
  "src/app/orders/page.tsx",
  "src/app/certificates/page.tsx",
  "src/app/institutions/page.tsx",
  "src/app/advisory/page.tsx",
];

for (const file of FILES) {
  const text = readFileSync(file, "utf8");
  if (text.includes("import BackLink")) { console.log(`already there: ${file}`); continue; }

  const first = text.match(/^import .+?;$/m);
  if (!first) { console.log(`NO import line found: ${file}`); continue; }

  const line = `import BackLink from "@/components/common/BackLink";`;
  writeFileSync(file, text.replace(first[0], `${first[0]}\n${line}`));
  console.log(`added: ${file}`);
}
