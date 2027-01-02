import { allowedByRobots, parseRobots, type RobotsRules } from "./robots.ts";

const UA = "TradernoahFarmland/1.0 (+https://www.tradernoah.com; private research; respects robots.txt)";

/** One stalled site must not use up a whole run. */
const FETCH_TIMEOUT_MS = 8_000;

const robotsCache = new Map<string, { rules: RobotsRules; fetchedAt: number }>();
const lastFetch = new Map<string, number>();

async function robotsFor(origin: string): Promise<RobotsRules> {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < 6 * 60 * 60 * 1000) return cached.rules;
  try {
    const res = await fetch(`${origin}/robots.txt`, { headers: { "User-Agent": UA }, cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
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
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  lastFetch.set(parsed.origin, Date.now());
  return { status: res.status, html: await res.text() };
}

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", plusmn: "±", middot: "·", bull: "•",
  ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", frac12: "½", frac14: "¼",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z0-9]+));/gi, (whole, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
    if (code != null) return code === 160 ? " " : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    return ENTITIES[String(name).toLowerCase()] ?? whole;
  });
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

/** Page text without menus, headers, footers, or forms, which repeat on every page and say nothing about the farm. */
export function listingText(html: string): string {
  return htmlToText(
    html
      .replace(/<(nav|footer|form|select|noscript)\b[\s\S]*?<\/\1>/gi, " ")
      // Some sites put the sale date and acres in the page's own <header>.
      .replace(/<header\b[\s\S]*?<\/header>/gi, (block) => (/\bacres?\b|auction date/i.test(block) ? block : " ")),
  );
}
