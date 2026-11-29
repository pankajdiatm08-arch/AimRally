import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import SearchSynonymsConsole from "./SearchSynonymsConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Search synonyms" };

export default async function SearchSynonymsPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Admin access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }
  return <SearchSynonymsConsole />;
}
