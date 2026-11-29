import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/seo/site";

export default function robots(): MetadataRoute.Robots {
  if (process.env.STAKEHOLDER_DEMO_MODE === "true") {
    return { rules: [{ userAgent: "*", disallow: "/" }] };
  }

  const privatePaths = [
    "/admin/", "/api/", "/assessments/", "/credentials/", "/demo/", "/login",
    "/orders/", "/passport", "/progress", "/recover", "/settings/", "/offline/",
  ];
  const allowTraining = process.env.AI_TRAINING_CRAWLERS_ALLOWED === "true";
  const rules: MetadataRoute.Robots["rules"] = [
    { userAgent: "*", allow: "/", disallow: privatePaths },
    // Search crawlers are useful for discoverability. Training crawlers are a
    // separate product/data-governance choice and default to disallowed.
    { userAgent: "OAI-SearchBot", allow: "/", disallow: privatePaths },
    { userAgent: "Claude-SearchBot", allow: "/", disallow: privatePaths },
    { userAgent: "GPTBot", ...(allowTraining ? { allow: "/" } : { disallow: "/" }) },
    { userAgent: "ClaudeBot", ...(allowTraining ? { allow: "/" } : { disallow: "/" }) },
  ];
  return { rules, sitemap: new URL("/sitemap.xml", siteUrl()).toString(), host: siteUrl().origin };
}
