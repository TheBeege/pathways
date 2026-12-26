import type { MetadataRoute } from "next";
import { cachedQuery } from "@/lib/db";
import { siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const now = new Date();
  const pages = ["", "/map", "/pathways", "/gaps", "/gaps?good=1", "/predictions", "/predictions/methods", "/forecasts", "/overlay", "/landscape", "/landscape/brief", "/guide", "/contribute/paper", "/downloads", "/cite", "/about", "/api-docs", "/leaderboard"];
  const [pathways, reactions, molecules, genes] = await Promise.all([
    cachedQuery(`SELECT id FROM pathway ORDER BY id`),
    cachedQuery(`SELECT id FROM reaction ORDER BY id`),
    cachedQuery(`SELECT id FROM molecule ORDER BY id`),
    cachedQuery(`SELECT id FROM gene ORDER BY id`),
  ]);
  return [
    ...pages.map((p) => ({ url: `${base}${p}`, lastModified: now, changeFrequency: "daily" as const, priority: p ? 0.8 : 1 })),
    ...pathways.map((r) => ({ url: `${base}/pathways/${r.id}`, changeFrequency: "weekly" as const, priority: 0.7 })),
    ...genes.map((r) => ({ url: `${base}/genes/${r.id}`, changeFrequency: "weekly" as const, priority: 0.5 })),
    ...molecules.map((r) => ({ url: `${base}/molecules/${r.id}`, changeFrequency: "weekly" as const, priority: 0.5 })),
    ...reactions.map((r) => ({ url: `${base}/reactions/${r.id}`, changeFrequency: "weekly" as const, priority: 0.4 })),
  ];
}
