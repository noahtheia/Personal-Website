export type RobotsRules = {
  disallow: string[];
  crawlDelayMs: number;
};

export function parseRobots(text: string, userAgent = "*"): RobotsRules {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/#.*$/, "").trim());
  let active = false;
  let applies = false;
  const disallow: string[] = [];
  let crawlDelayMs = 1500;
  for (const line of lines) {
    const [rawKey, ...rest] = line.split(":");
    if (!rawKey || rest.length === 0) continue;
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      active = value === "*" || userAgent.toLowerCase().includes(value.toLowerCase());
      applies = active;
      continue;
    }
    if (!applies) continue;
    if (key === "disallow" && value) disallow.push(value);
    if (key === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds > 0) crawlDelayMs = Math.max(crawlDelayMs, seconds * 1000);
    }
  }
  return { disallow, crawlDelayMs };
}

export function allowedByRobots(url: string, rules: RobotsRules): boolean {
  const path = new URL(url).pathname + new URL(url).search;
  return !rules.disallow.some((rule) => {
    if (rule.endsWith("*")) return path.startsWith(rule.slice(0, -1));
    if (rule.includes("*")) {
      const re = new RegExp("^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*"));
      return re.test(path);
    }
    return path.startsWith(rule);
  });
}
