import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import ResearchReviewList from "./ResearchReviewList";
export const dynamic="force-dynamic";export const metadata={title:"Research review"};
export default async function Page(){const g=await requireScope("verification");if(!g.ok)return <div className="mx-auto max-w-xl py-16 text-center"><h1 className="text-2xl font-bold">Verification-admin access required</h1><Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link></div>;const studies=await store().v13.researchForReview();return <div className="mx-auto max-w-5xl space-y-5 py-6"><header><p className="eyebrow">Admin · research</p><h1 className="text-3xl font-bold">Research ethics and recruitment review</h1><p className="mt-2 text-sm text-muted-foreground">The platform checks safety, consent clarity and recruitment boundaries. It does not replace the institution&apos;s ethics/IRB process where one is required.</p></header><ResearchReviewList initial={studies}/></div>}
