import { brand } from "@/config/brand";

export function siteUrl(): URL {
  const raw = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  try { return new URL(raw); } catch { return new URL("http://localhost:3000"); }
}

export function absoluteUrl(path = "/"): string {
  return new URL(path, siteUrl()).toString();
}

export function organizationJsonLd() {
  const url = siteUrl().toString().replace(/\/$/, "");
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${url}/#organization`,
    name: brand.name,
    url,
    description: brand.description,
    email: brand.supportEmail,
    logo: absoluteUrl("/icon.svg"),
  };
}

export function websiteJsonLd() {
  const url = siteUrl().toString().replace(/\/$/, "");
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${url}/#website`,
    url,
    name: brand.name,
    description: brand.description,
    publisher: { "@id": `${url}/#organization` },
    inLanguage: ["en", "hi", "bn"],
  };
}

export function safeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
