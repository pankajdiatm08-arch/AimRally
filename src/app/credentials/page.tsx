import { notFound } from "next/navigation";
import Link from "next/link";
import { Wallet } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { digiLockerReadiness } from "@/lib/credentials/digilocker";
import { store } from "@/lib/db";
import CredentialWallet from "./CredentialWallet";
import LearnerProfileLinksPanel from "./LearnerProfileLinksPanel";

export const metadata = { title: "Credential wallet" };
export const dynamic = "force-dynamic";

export default async function CredentialsPage() {
  const identity = await getIdentity();
  if (!identity) return <div className="card mx-auto max-w-xl p-6 text-center"><h1 className="text-2xl font-bold">Sign in to build your credential wallet</h1><p className="mt-2 text-sm text-muted-foreground">Keep evidence private, publish what you choose, and show how each item was checked.</p><Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link></div>;
  const learner = identity.memberships.some((item) => item.role === "learner" && item.status === "active");
  if (!learner) return <div className="card mx-auto max-w-xl p-6 text-center"><p className="font-bold">An active learner profile is required.</p><p className="mt-2 text-sm text-muted-foreground">Your wallet lives on your learner profile, so it can carry the certificates from classes you attend.</p></div>;
  const config = await getConfig();
  const terms = config.terms;
  if (config.flags.enableLearnerCredentials !== true) notFound();
  const data = store();
  const [profile, credentials, links, certificates, user] = await Promise.all([
    data.learnerCredentials.profile(identity.userId), data.learnerCredentials.listMine(),
    data.learnerCredentials.listLinksMine(), data.discovery.myCertificates(identity.userId),
    data.identity.getProfile(identity.userId),
  ]);
  const dl = digiLockerReadiness();
  /* 9 Oct colour pass: a leaf band — a wallet holds things you have earned. */
  return <div className="mx-auto max-w-5xl py-6"><PageHeader tone="success" icon={Wallet} eyebrow={`${terms.learner} trust`} title="Credential wallet" description="Your results, certificates and work history in one place. Every public item shows how it was checked." /><div className="space-y-8"><CredentialWallet initialProfile={profile} initialCredentials={credentials} certificates={certificates} username={user?.username ?? null} publicProfilesEnabled={config.flags.enablePublicLearnerProfiles === true} endorsementsEnabled={config.flags.enableCredentialEndorsements === true} digiLockerEnabled={config.flags.enableDigiLockerCredentials === true} digiLockerConfigured={dl.configured} /><LearnerProfileLinksPanel initialLinks={links} publicProfilesEnabled={config.flags.enablePublicLearnerProfiles === true} /></div></div>;
}
