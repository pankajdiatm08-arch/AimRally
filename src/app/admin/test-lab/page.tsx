import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { MOCK_DB } from "@/lib/db";
import TestLabConsole from "./TestLabConsole";
import { listTestPersonas } from "@/lib/db/mock/testLab";

export const metadata = { title: "Test Lab" };
export const dynamic = "force-dynamic";

/**
 * Gated the same way as /admin/flags — server-side, before any console
 * markup renders, not just by the API refusing underneath it.
 */
export default async function TestLabPage() {
  const guard = await requireScope("platform");

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : "Admin access needed"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  if (!MOCK_DB) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Mock mode only</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The Test Lab creates synthetic identities, which has no meaning against a
          real database with real people in it. It only exists when
          <code className="mx-1 rounded bg-muted px-1">DB_DRIVER=mock</code>.
        </p>
      </div>
    );
  }

  const enabled = await isEnabled("enableLowerEnvTestLab");

  return <TestLabConsole enabled={enabled} initialPersonas={listTestPersonas()} />;
}
