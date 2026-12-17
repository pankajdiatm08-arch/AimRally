import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";

/** Server-only Firebase Admin Auth seam. Never log the credential or token. */
let cached: Auth | null | undefined;

function serviceAccount(): { projectId: string; clientEmail: string; privateKey: string } | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const projectId = typeof value.project_id === "string" ? value.project_id : "";
    const clientEmail = typeof value.client_email === "string" ? value.client_email : "";
    const privateKey = typeof value.private_key === "string" ? value.private_key.replace(/\\n/g, "\n") : "";
    return projectId && clientEmail && privateKey ? { projectId, clientEmail, privateKey } : null;
  } catch {
    return null;
  }
}

export function firebaseAdminAuth(): Auth | null {
  if (cached !== undefined) return cached;
  const account = serviceAccount();
  if (!account) {
    cached = null;
    return cached;
  }
  try {
    const app: App = getApps()[0] ?? initializeApp({ credential: cert(account) });
    cached = getAuth(app);
    return cached;
  } catch {
    cached = null;
    return cached;
  }
}

