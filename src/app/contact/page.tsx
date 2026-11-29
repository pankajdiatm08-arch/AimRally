import { Mail } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import ContactDetails from "@/components/legal/ContactDetails";
import { brand } from "@/config/brand";
import { store, type ContactSettings } from "@/lib/db";
import { contactLines } from "@/lib/legal/contact";

export const metadata = { title: "Contact us" };
// Admin-editable without a deploy (284): read per request.
export const dynamic = "force-dynamic";

const NOTHING_SET: ContactSettings = { supportEmail: null, supportPhone: null, postalAddress: null };

/**
 * 284. Public, signed out included. Shows only what an admin has set in
 * /admin/contact; with nothing set, the built-in support address and the
 * Help form — never a placeholder.
 */
export default async function ContactPage() {
  let settings = NOTHING_SET;
  try {
    settings = await store().config.contactSettings();
  } catch {
    settings = NOTHING_SET;
  }

  return (
    <div className="mx-auto max-w-2xl py-6">
      <PageHeader
        tone="calm"
        icon={Mail}
        eyebrow="Contact"
        title={`Contact ${brand.name}`}
        description="Questions about a class, a payment or your account."
      />
      <ContactDetails lines={contactLines(settings, brand.supportEmail)} />
    </div>
  );
}
