import type { MetadataRoute } from "next";
import { DB_CONFIGURED, store } from "@/lib/db";
import { siteUrl } from "@/lib/seo/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (process.env.STAKEHOLDER_DEMO_MODE === "true") return [];
  const root = siteUrl();
  const staticPaths = [
    "/", "/discover", "/institutions", "/research", "/trust", "/vocational",
    "/advisory", "/support",
  ];
  const entries: MetadataRoute.Sitemap = staticPaths.map((path, index) => ({
    url: new URL(path, root).toString(),
    lastModified: new Date(),
    changeFrequency: index === 0 ? "daily" : "weekly",
    priority: index === 0 ? 1 : path === "/discover" ? 0.9 : 0.7,
  }));

  if (!DB_CONFIGURED) return entries;
  try {
    const sessions = await store().sessions.listUpcoming(200);
    for (const session of sessions) {
      entries.push({
        url: new URL(`/sessions/${session.id}`, root).toString(),
        lastModified: new Date(session.createdAt),
        changeFrequency: "daily",
        priority: 0.8,
      });
    }
  } catch {
    // Public static pages remain discoverable even during a data outage.
  }
  return entries;
}
