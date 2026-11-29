import fs from "node:fs";
const source=fs.readFileSync("src/lib/db/mock/store.ts","utf8");
const terms=[...source.matchAll(/\{term:"([^"]+)",domain_key:"([^"]+)",level:(\d+),active:true/g)].map(m=>({term:m[1],domain:m[2],level:Number(m[3])}));
const transitions=[...source.matchAll(/\{source_domain:"([^"]+)",target_domain:"([^"]+)",min_source_level:(\d+),max_target_level:(\d+),reason:"([^"]+)",active:true/g)].map(m=>({source:m[1],target:m[2],min:Number(m[3]),max:Number(m[4]),reason:m[5]}));
if(!terms.length) throw new Error("No V15 taxonomy parsed from mock seed");
function normalize(v){return String(v).toLowerCase().replace(/[_-]+/g," ").replace(/[^a-z0-9+#. ]+/g," ").replace(/\s+/g," ").trim();}
function classify(text){const n=` ${normalize(text)} `;return [...terms].sort((a,b)=>b.term.length-a.term.length).find(t=>n.includes(` ${normalize(t.term)} `))??null;}
function allowed(sourceTerm,targetText){const s=classify(sourceTerm),t=classify(targetText);if(!s||!t)return false;if(s.domain===t.domain)return t.level>=s.level&&t.level<=Math.min(5,s.level+1);return t.level>=s.level&&t.level<=Math.min(5,s.level+1)&&transitions.some(e=>e.source===s.domain&&e.target===t.domain&&s.level>=e.min&&t.level<=e.max);}
const cases=[
 ["QA","Automation testing clinic",true],
 ["QA","API testing fundamentals",true],
 ["QA","SDET advanced",false],
 ["QA","Java developer bootcamp",false],
 ["QA","Bank PO preparation",false],
 ["QA","Digital marketing masterclass",false],
 ["Java developer","Spring Boot production patterns",true],
 ["Java developer","Full stack development",true],
 ["Java developer","QA automation",false],
 ["Java developer","Bank PO preparation",false],
 ["GATE","GATE CSE problem solving",true],
 ["GATE","SSC CGL preparation",true],
 ["GATE CSE","SSC preparation",false],
 ["GATE","Bank PO preparation",false],
 ["GATE","Java developer bootcamp",false],
 ["Fitter","Solar technician readiness",true],
 ["Fitter","Digital marketing",false],
 ["SDET","Manual testing basics",false],
];
let failed=0;for(const [sourceTerm,target,expected] of cases){const actual=allowed(sourceTerm,target);const ok=actual===expected;console.log(`${ok?"PASS":"FAIL"} ${sourceTerm} -> ${target}: ${actual}`);if(!ok)failed++;}
console.log(`\n${cases.length-failed}/${cases.length} V15 relevance examples passed using the seeded taxonomy.`);
if(failed)process.exit(1);
