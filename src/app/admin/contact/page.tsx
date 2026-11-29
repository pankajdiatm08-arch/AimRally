import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { brand } from "@/config/brand";
import ContactSettingsForm from "./ContactSettingsForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Contact details" };

/**
 * 284. The support email, phone and postal address the public /contact page
 * shows. Platform scope; every save needs a reason and writes an audit row
 * (in `admin_set_contact_settings`). No flag: these are not a feature, they
 * are facts about the business, and an empty value simply is not shown.
 */
export default async function ContactSettingsPage() {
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

  const settings = await store().config.contactSettings();
  return <ContactSettingsForm initial={settings} fallbackEmail={brand.supportEmail} />;
}
