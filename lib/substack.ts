import { site } from "@/lib/site";

export type SubstackPost = {
  id: string;
  title: string;
  url: string;
  publishedAt: string | null;
  excerpt: string;
  imageUrl: string | null;
};

export type SubstackFeed = {
  title: string;
  homeUrl: string;
  posts: SubstackPost[];
};

export type SubstackResult =
  | { ok: true; feed: SubstackFeed }
  | { ok: false };

// Hourly ISR. Substack publishes rarely, and the fetch cache is shared
// by the home page and the writing page because they request the same URL.
const REVALIDATE_SECONDS = 60 * 60;

const IMAGE_HOSTS = new Set([
  "substackcdn.com",
  "substack-post-media.s3.amazonaws.com",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

export async function getSubstackFeed(): Promise<SubstackResult> {
  try {
    const response = await fetch(site.substack.feedUrl, {
      headers: {
        Accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8",
        "User-Agent":
          "Mozilla/5.0 (compatible; NoahGoldbergSite/1.0; +https://tradernoah.substack.com)",
      },
      next: { revalidate: REVALIDATE_SECONDS },
    });
    if (!response.ok) {
      console.error(
        `Substack feed responded ${response.status} from ${site.substack.feedUrl}`,
      );
      return { ok: false };
    }
    const xml = await response.text();
    return { ok: true, feed: parseSubstackFeed(xml) };
  } catch (error) {
    console.error(
      "Substack feed fetch failed",
      error instanceof Error ? error.message : error,
    );
    return { ok: false };
  }
}

export function parseSubstackFeed(xml: string): SubstackFeed {
  const channelInner = xml.match(/<channel>([\s\S]*)<\/channel>/i)?.[1] ?? xml;
  const preamble = channelInner.split(/<item\b/i)[0] ?? "";
  const channelImage = textTag(preamble.match(/<image>([\s\S]*?)<\/image>/i)?.[1] ?? "", "url");
  const channelImageKey = channelImage ? imageKey(channelImage) : null;

  const posts: SubstackPost[] = [];
  const itemPattern = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemPattern.exec(channelInner)) !== null) {
    const block = match[1];
    const title = textTag(block, "title");
    const url = safePostUrl(textTag(block, "link"));
    if (!title || !url) continue;

    const enclosure = enclosureUrl(block);
    const coverKey = enclosure ? imageKey(enclosure) : null;
    const imageUrl =
      enclosure && coverKey && coverKey === channelImageKey
        ? null
        : safeImageUrl(enclosure);

    posts.push({
      id: url,
      title,
      url,
      publishedAt: toIso(textTag(block, "pubDate")),
      excerpt: excerptFrom(textTag(block, "description") ?? ""),
      imageUrl,
    });
  }

  posts.sort((a, b) => {
    const aTime = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const bTime = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return bTime - aTime;
  });

  return {
    title: textTag(preamble, "title") ?? site.substack.publication,
    homeUrl: safePostUrl(textTag(preamble, "link")) ?? site.substack.url,
    posts,
  };
}

export function formatEssayDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

function toIso(pubDate: string | null): string | null {
  if (!pubDate) return null;
  const time = Date.parse(pubDate);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString();
}

function textTag(block: string, tag: string): string | null {
  const match = block.match(
    new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i"),
  );
  if (!match) return null;
  const text = decodeEntities(unwrapCdata(match[1])).replace(/\s+/g, " ").trim();
  return text.length > 0 ? text : null;
}

function unwrapCdata(value: string): string {
  const match = value.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return match ? match[1] : value;
}

function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (entity, body: string) => {
      if (body[0] !== "#") return NAMED_ENTITIES[body] ?? entity;
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return entity;
      return String.fromCodePoint(code);
    },
  );
}

function excerptFrom(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function enclosureUrl(block: string): string | null {
  const tag = block.match(/<enclosure\b[^>]*>/i)?.[0];
  if (!tag) return null;
  const url = tag.match(/\burl\s*=\s*["']([^"']+)["']/i)?.[1];
  return url ? decodeEntities(url) : null;
}

function imageKey(url: string): string | null {
  const match = url.match(
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  return match ? match[1].toLowerCase() : null;
}

function safePostUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (!url.hostname.endsWith(".substack.com") && url.hostname !== "substack.com") {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function safeImageUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (!IMAGE_HOSTS.has(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}
