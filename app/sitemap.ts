import type { MetadataRoute } from "next";
import { allMiners } from "@/lib/gold-miners-data";
import { getAllPosts } from "@/lib/posts";
import { TARGET_IDS } from "@/lib/regime/ids";
import { SIGNALS_ROUTES, assetHref } from "@/lib/regime/labels";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const staticEntries: MetadataRoute.Sitemap = [
    { url: `${base}/`, lastModified: new Date() },
    { url: `${base}/writing`, lastModified: new Date() },
    { url: `${base}/analytics/macro`, lastModified: new Date() },
    { url: `${base}/analytics/macro/inflation`, lastModified: new Date() },
    { url: `${base}/analytics/macro/labor`, lastModified: new Date() },
    { url: `${base}/analytics/macro/housing`, lastModified: new Date() },
    { url: `${base}/analytics/macro/liquidity`, lastModified: new Date() },
    { url: `${base}/analytics/macro/growth`, lastModified: new Date() },
    { url: `${base}/analytics/macro/consumer`, lastModified: new Date() },
    { url: `${base}/analytics/macro/financial-conditions`, lastModified: new Date() },
    { url: `${base}/analytics/macro/fiscal`, lastModified: new Date() },
    { url: `${base}/analytics/macro/recession`, lastModified: new Date() },
    { url: `${base}/analytics/macro/policy`, lastModified: new Date() },
    { url: `${base}/analytics/macro/commodities`, lastModified: new Date() },
    { url: `${base}/analytics/macro/valuation`, lastModified: new Date() },
    { url: `${base}${SIGNALS_ROUTES.takeaways}`, lastModified: new Date() },
    { url: `${base}${SIGNALS_ROUTES.regime}`, lastModified: new Date() },
    { url: `${base}${SIGNALS_ROUTES.pricing}`, lastModified: new Date() },
    { url: `${base}${SIGNALS_ROUTES.assets}`, lastModified: new Date() },
    ...TARGET_IDS.map((id) => ({ url: `${base}${assetHref(id)}`, lastModified: new Date() })),
    { url: `${base}${SIGNALS_ROUTES.method}`, lastModified: new Date() },
    { url: `${base}${SIGNALS_ROUTES.methodTechnical}`, lastModified: new Date() },
    { url: `${base}/analytics/macro/data`, lastModified: new Date() },
    { url: `${base}/analytics/gold`, lastModified: new Date() },
    { url: `${base}/analytics/gold/miners`, lastModified: new Date() },
    { url: `${base}/analytics/gold/drivers`, lastModified: new Date() },
    { url: `${base}/targets`, lastModified: new Date() },
    { url: `${base}/posts`, lastModified: new Date() },
    { url: `${base}/disclosures`, lastModified: new Date() },
  ];
  const postEntries: MetadataRoute.Sitemap = getAllPosts().map((post) => ({
    url: `${base}/posts/${post.slug}`,
    lastModified: new Date(post.frontmatter.date),
  }));
  const minerEntries: MetadataRoute.Sitemap = allMiners().flatMap((c) =>
    ["", "/model", "/management"].map((tab) => ({ url: `${base}/analytics/gold/miners/${c.slug}${tab}`, lastModified: new Date() })),
  );
  return [...staticEntries, ...minerEntries, ...postEntries];
}
