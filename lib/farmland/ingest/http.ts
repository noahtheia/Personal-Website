import { allowedByRobots, parseRobots, type RobotsRules } from "./robots.ts";

const UA = "TradernoahFarmland/1.0 (+https://www.tradernoah.com; private research; respects robots.txt)";

const robotsCache = new Map<string, { rules: RobotsRules; fetchedAt: number }>();
const lastFetch = new Map<string, number>();

async function robotsFor(origin: string): Promise<RobotsRules> {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < 6 * 60 * 60 * 1000) return cached.rules;
  try {
    const res = await fetch(`${origin}/robots.txt`, { headers: { "User-Agent": UA }, cache: "no-store" });
    const text = res.ok ? await res.text() : "";
    const rules = parseRobots(text, UA);
    robotsCache.set(origin, { rules, fetchedAt: Date.now() });
    return rules;
  } catch {
    const rules = { disallow: [], crawlDelayMs: 3000 };
    robotsCache.set(origin, { rules, fetchedAt: Date.now() });
    return rules;
  }
}

export async function politeFetch(url: string): Promise<{ status: number; html: string }> {
  const parsed = new URL(url);
  const rules = await robotsFor(parsed.origin);
  if (!allowedByRobots(url, rules)) {
    throw new Error(`robots.txt disallows ${url}`);
  }
  const wait = rules.crawlDelayMs - (Date.now() - (lastFetch.get(parsed.origin) ?? 0));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, cache: "no-store" });
  lastFetch.set(parsed.origin, Date.now());
  return { status: res.status, html: await res.text() };
}

export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
