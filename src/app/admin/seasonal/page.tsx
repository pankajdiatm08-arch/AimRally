import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import SeasonalAdmin from "./SeasonalAdmin";
export const dynamic="force-dynamic";export const metadata={title:"Seasonal spotlights"};
export default async function Page(){const g=await requireScope("platform");if(!g.ok)return <div className="mx-auto max-w-md py-16 text-center"><h1 className="text-xl font-bold">Platform-admin access required</h1><p className="mt-2 text-sm text-muted-foreground">{g.message}</p><Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link></div>;return <SeasonalAdmin/>;}
