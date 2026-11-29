import { MOCK_DB } from "@/lib/db";
import TestLoginForm from "./TestLoginForm";

export const metadata = { title: "Test Lab login" };
export const dynamic = "force-dynamic";

/**
 * Deliberately NOT behind `requireScope("platform")` — that guard is for
 * pages reachable only by someone who ALREADY has a session, and the whole
 * point of a password login is reaching one who does not. The credential
 * itself (`TEST_LOGIN_PASSWORD_SCRYPT`) is the gate; this page just tells the
 * operator honestly whether that gate exists before they try it.
 */
export default async function TestLabLoginPage() {
  if (!MOCK_DB) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Mock mode only</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This is a lower-environment login and has no meaning against a real
          database with real people in it. It only exists when
          <code className="mx-1 rounded bg-muted px-1">DB_DRIVER=mock</code>.
        </p>
      </div>
    );
  }

  const configured = Boolean(
    process.env.TEST_LOGIN_USERNAME && process.env.TEST_LOGIN_PASSWORD_SCRYPT
  );

  return (
    <div className="mx-auto max-w-sm py-16">
      <h1 className="text-xl font-bold">Test Lab login</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Username and password, for a lower environment with no session and no
        access to the persona picker — a CI run, say. Separate from and no
        more privileged than the mock persona sign-in.
      </p>

      {!configured ? (
        <div className="card mt-6 p-5">
          <p className="text-sm font-semibold">Not configured — off by default.</p>
          <p className="mt-2 text-sm text-muted-foreground">
            An operator must set <code className="rounded bg-muted px-1">TEST_LOGIN_USERNAME</code> and{" "}
            <code className="rounded bg-muted px-1">TEST_LOGIN_PASSWORD_SCRYPT</code> for
            this login to accept anything. Unset means it refuses everyone, on purpose.
          </p>
        </div>
      ) : (
        <TestLoginForm />
      )}
    </div>
  );
}
