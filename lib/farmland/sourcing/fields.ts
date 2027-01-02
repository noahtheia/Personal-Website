import { isIllinoisCounty, normalizeCounty } from "../counties.ts";
import { listingText } from "../ingest/http.ts";
import type { LeaseStatus, OpportunityListingStatus, OpportunitySaleType, SellerKind } from "./types.ts";

/** Enough of the page to keep every fact about the farm, without storing whole pages. */
export const NOTES_LIMIT = 8000;

const MONTHS: Record<string, string> = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
  jan: "01", feb: "02", mar: "03", apr: "04", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12",
};

export function pageText(html: string): string {
  return listingText(html);
}

export function parseNumber(raw: string | null | undefined): number | null {
  const cleaned = (raw ?? "").replace(/[,±+\s]/g, "").replace(/\.$/, "");
  if (!/\d/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** A number that starts with a digit, so a stray comma or period is never read as zero. */
const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const ABOUT = String.raw`\s*(?:±|\+\/-)?\s*`;

function numbers(text: string, pattern: string): number[] {
  return [...text.matchAll(new RegExp(pattern, "gi"))].map((m) => parseNumber(m[1])).filter((n): n is number => n != null);
}

export function firstNumber(text: string, re: RegExp): number | null {
  const m = text.match(re);
  return m ? parseNumber(m[1]) : null;
}

const PI_PATTERNS = [
  String.raw`productivity index(?:\s*\(PI\))?(?:\s+rating)?(?:\s*\([^)]{1,30}\))?\s*(?:of|is|:)?\s*${NUM}`,
  String.raw`${NUM}\s+(?:soil\s+)?(?:PI\b|productivity index)`,
  String.raw`\bPI(?:\s+rating)?\s*(?:of|is|:)?\s*${NUM}`,
];

/** PI only when the page states a productivity index. Illinois ratings run from about 50 to 150. */
function onePi(text: string): number | null {
  for (const pattern of PI_PATTERNS) {
    const hit = numbers(text, pattern).find((n) => n >= 50 && n <= 150);
    if (hit != null) return hit;
  }
  return null;
}

const CROP_WORDS = String.raw`(?:tillable|cropland|crop land)`;
const TILLABLE_PATTERNS = [
  String.raw`(?:tillable|FSA (?:farmland|cropland)) acres\s*:\s*${NUM}`,
  String.raw`${NUM}${ABOUT}(?:(?:FSA|USDA|NHEL|HEL|total|estimated|est\.)\s+)*${CROP_WORDS} acres`,
  String.raw`${NUM}${ABOUT}acres?${ABOUT}(?:of\s+)?(?:(?:highly|productive|quality|NHEL|HEL|FSA|USDA)\s+)*${CROP_WORDS}`,
];

function oneTillable(raw: string): number | null {
  // "See Parcel 1 Tillable Acres" is a label, not one acre.
  const text = raw.replace(/\b(?:parcel|tract)\s+#?\d{1,2}(?=\s+[a-z])/gi, " ");
  for (const pattern of TILLABLE_PATTERNS) {
    const hit = numbers(text, pattern).find((n) => n > 0);
    if (hit != null) return hit;
  }
  return null;
}

const ACRE_WORDS = String.raw`(?:(?:total|tax|taxable|surveyed|deeded|gross)\s+)*`;

export function statedAcres(text: string): number | null {
  const hits = [
    ...numbers(text, String.raw`${NUM}\s*(?:±|\+\/-)\s*${ACRE_WORDS}ac(?:res?\b|\.)`),
    ...numbers(text, String.raw`${NUM}\s*-?\s*${ACRE_WORDS}acres?\b`),
    ...numbers(text, String.raw`acres\s*:\s*${NUM}`),
  ];
  return hits.find((n) => n > 0 && n <= 5000) ?? null;
}

type Tract = { acres: number | null; tillable: number | null; pi: number | null };

/** One entry per numbered tract. A later mention of the same tract only fills gaps. */
export function tractFacts(text: string): Tract[] {
  const heads = [...text.matchAll(/\btract\s*(?:#\s*:?\s*(\d{1,2})\b|(\d{1,2})\s*(?:[-–—:·∙•|(]|description\b|(?=(?:surveyed|deeded|gross|total|taxable|real estate tax)\s+acres)|(?<=\s)(?=\d)))/gi)];
  const tracts = new Map<number, Tract>();
  heads.forEach((head, i) => {
    const start = (head.index ?? 0) + head[0].length;
    const block = text.slice(start, heads[i + 1]?.index ?? start + 900);
    const number = Number(head[1] ?? head[2]);
    const seen = tracts.get(number);
    tracts.set(number, {
      acres: seen?.acres ?? statedAcres(block),
      tillable: seen?.tillable ?? oneTillable(block),
      pi: seen?.pi ?? onePi(block),
    });
  });
  return [...tracts.values()];
}

/** Whole-farm PI: the acre-weighted average when every tract states one, otherwise the first PI on the page. */
export function statedPi(text: string): number | null {
  const tracts = tractFacts(text);
  if (tracts.length >= 2 && tracts.every((t) => t.pi != null && (t.tillable ?? t.acres) != null)) {
    const weight = tracts.reduce((sum, t) => sum + (t.tillable ?? t.acres ?? 0), 0);
    if (weight > 0) return Math.round((tracts.reduce((sum, t) => sum + (t.pi ?? 0) * (t.tillable ?? t.acres ?? 0), 0) / weight) * 10) / 10;
  }
  return onePi(text);
}

/** Whole-farm tillable acres, only when stated. Tracts are summed when every tract states a figure. */
export function statedTillable(text: string, totalAcres: number | null = null): number | null {
  const fits = (n: number | null) => n != null && (totalAcres == null || n <= totalAcres * 1.1);
  const summary = numbers(text, TILLABLE_PATTERNS[0]);
  if (summary.length === 1 && fits(summary[0])) return summary[0];
  const tracts = tractFacts(text);
  if (tracts.length >= 2) {
    if (tracts.every((t) => t.tillable != null)) {
      const sum = Math.round(tracts.reduce((total, t) => total + (t.tillable ?? 0), 0) * 100) / 100;
      if (fits(sum)) return sum;
    }
    // One tract's figure is not the farm's.
    const lead = oneTillable(text.slice(0, text.search(/\btract\s*#?:?\s*1\s*[-–—:·∙•|(]/i)));
    return fits(lead) && (totalAcres == null || (lead as number) > totalAcres * 0.5) ? lead : null;
  }
  const single = oneTillable(text);
  const declared = firstNumber(text, /\b(\d{1,2})\s+tracts\b/i) ?? 1;
  if (declared >= 2 && single != null && totalAcres != null && single < totalAcres * 0.5) return null;
  return fits(single) ? single : null;
}

export function statedLease(text: string): LeaseStatus {
  if (
    /\bopen\s+(?:(?:farm|cash|crop)\s+)?(?:tenancy|lease)\b/i.test(text) ||
    /\b(?:lease|tenancy)(?:\s+status)?\s*(?:is|:)?\s*open\b/i.test(text) ||
    /\bno tenant\b|\blease has been terminated\b|\b(?:sells|selling) free (?:&|and) clear\b/i.test(text)
  ) return "open";
  if (/\btenant in place\b|\b(?:is|currently) leased (?:for|through|to)\b|\bsubject to (?:the |an )?(?:existing|current) (?:farm |cash |crop )?lease\b/i.test(text)) return "leased";
  return null;
}

/** "Real estate" and trust companies appear on almost every page, so they are removed before looking for an estate or trust. */
export function statedSeller(text: string): SellerKind {
  const src = text
    .replace(/\breal[- ]estate\b/gi, " ")
    .replace(/\b(?:title|savings|bank)\s*(?:&|and)\s*trust\b/gi, " ")
    .replace(/\btrust (?:company|co\b|account|department|dept|services|bank)/gi, " ")
    .replace(/\bestate (?:planning|settlement|tax(?:es)?)\b/gi, " ");
  if (/\bforeclosure (?:sale|auction)\b|\bbank[- ]owned\b|\bforeclosed\b/i.test(src)) return "lender";
  if (/\bestate\b|\bheirs\b|\bexecutor\b/i.test(src)) return "estate";
  if (/\btrust(?:ee)?\b/i.test(src)) return "trust";
  if (/\b(?:county|government|state) surplus\b/i.test(src)) return "government";
  return null;
}

export function statedSaleType(text: string): OpportunitySaleType | null {
  if (/sealed bid/i.test(text)) return "sealed_bid";
  if (/online auction|virtual|online only|online bidding/i.test(text)) return "auction_online";
  if (/auction/i.test(text)) return "auction_live";
  if (/asking|for sale|private/i.test(text)) return "private_treaty";
  return null;
}

export function statedStatus(text: string): OpportunityListingStatus {
  if (/\bstatus\s*:?\s*sold\b|\bsold!|\bsold for\s+\$|\bsold\s+\$[\d,]+\s*(?:\/|per)/i.test(text)) return "sold";
  if (/\bstatus\s*:?\s*pending\b|\bsale pending\b/i.test(text)) return "pending";
  if (/\bstatus\s*:?\s*(?:expired|withdrawn)\b|\b(?:listing|auction) (?:has )?(?:expired|been withdrawn|cancell?ed)\b/i.test(text)) return "expired";
  if (/\bstatus\s*:?\s*(?:available|active)\b/i.test(text)) return "active";
  if (/auction/i.test(text)) return "upcoming";
  return "active";
}

function single(values: number[]): number | null {
  return new Set(values).size === 1 ? values[0] : null;
}

/** Sale price per acre. Null when tracts sold at different prices, because one tract's price is not the farm's. */
export function statedSoldPrice(text: string): number | null {
  return single(numbers(text, String.raw`sold for\s+\$?\s*${NUM}\s*(?:\/|per)\s*(?:\w+ )?acre`));
}

/** Asking price per acre. Sold prices, rents, and option payments are ignored. */
export function statedAskPerAcre(text: string): number | null {
  const src = text.replace(/sold(?:\s+for)?\s+\$?\s*[\d,.]+\s*(?:\/|per)\s*(?:\w+ )?acre/gi, " ");
  const plausible = (n: number) => n >= 2000 && n <= 50000;
  return (
    single(numbers(src, String.raw`(?:asking(?: price)?(?: is| of|:)?|price\s*:)\s*\$?\s*${NUM}\s*(?:\/|per)\s*acre`).filter(plausible)) ??
    single(numbers(src, String.raw`\$\s*${NUM}\s*(?:\/|per)\s*acres?`).filter(plausible))
  );
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH = String.raw`(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?`;
const WRITTEN_DATE = String.raw`(?:\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+)?\b${MONTH}\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(20\d{2})\b)?`;

/** A date with no year gets the year whose weekday matches, or the nearest one when no weekday is given. */
function yearFor(month: string, day: string, weekday: string | undefined, now: Date): string {
  const base = now.getUTCFullYear();
  const options = [base - 1, base, base + 1].map((year) => ({ year, at: new Date(`${year}-${month}-${day.padStart(2, "0")}T12:00:00Z`) }));
  const matching = weekday ? options.filter((o) => DAYS[o.at.getUTCDay()] === weekday.toLowerCase()) : options;
  const pool = matching.length ? matching : options;
  pool.sort((a, b) => Math.abs(a.at.getTime() - now.getTime()) - Math.abs(b.at.getTime() - now.getTime()));
  return String(pool[0].year);
}

/** The auction date. Closing, possession, trust, and contract dates are skipped. */
export function statedDate(text: string, now = new Date()): string | null {
  const read = (m: RegExpMatchArray) => {
    const month = MONTHS[m[2].toLowerCase()];
    return isoDate(m[4] ?? yearFor(month, m[3], m[1], now), month, m[3]);
  };
  const slashDate = (m: RegExpMatchArray) => isoDate(m[3].length === 2 ? `20${m[3]}` : m[3], m[1].padStart(2, "0"), m[2]);
  for (const label of text.matchAll(/auction (?:date|day)\s*:?\s*/gi)) {
    const rest = text.slice((label.index ?? 0) + label[0].length, (label.index ?? 0) + label[0].length + 60);
    const written = rest.match(new RegExp(`^${WRITTEN_DATE}`, "i"));
    if (written) return read(written);
    const slash = rest.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
    if (slash) return slashDate(slash);
  }
  const oldest = new Date(now.getTime() - 400 * 86400000).toISOString().slice(0, 10);
  const usable = (at: number, date: string | null) =>
    date != null && date >= oldest && !/(?:on or before|closing|possession|dated|expires?|expiring|through|until|terminates?|inspection|open house)[^.]{0,45}$/i.test(text.slice(Math.max(0, at - 60), at));
  for (const m of text.matchAll(new RegExp(WRITTEN_DATE, "gi"))) {
    if (!m[4]) continue;
    const date = read(m);
    if (usable(m.index ?? 0, date)) return date;
  }
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})\b/g)) {
    const date = slashDate(m);
    if (usable(m.index ?? 0, date)) return date;
  }
  return null;
}

/** True when the newest year a page mentions is at least three years back. Some firms never take old listings down. Tax bills run two years behind, so a live page can lag that far. */
export function looksStale(text: string, now = new Date()): boolean {
  const src = text.replace(/(?:©|copyright)\s*(?:20\d{2}\s*[-–]\s*)?20\d{2}/gi, " ");
  const years = [...src.matchAll(/\b(20[12]\d)\b/g)].map((m) => Number(m[1])).filter((y) => y <= now.getUTCFullYear() + 1);
  return years.length > 0 && Math.max(...years) <= now.getUTCFullYear() - 3;
}

function isoDate(year: string, month: string | undefined, day: string): string | null {
  const m = Number(month);
  const d = Number(day);
  if (!month || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
  return `${year}-${month}-${day.padStart(2, "0")}`;
}

export function illinoisCounty(text: string): { county: string; state: "IL" } | null {
  const countyName = String.raw`((?:De Witt|Rock Island|Jo Daviess|La Salle|St\.? Clair)|[A-Z][a-z]+|[A-Z]{2,})`;
  const patterns = [
    new RegExp(String.raw`${countyName}\s+County,\s*(?:IL|Illinois)\b`, "i"),
    new RegExp(String.raw`${countyName}\s+Co\.?,?\s*IL\b`, "i"),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && isIllinoisCounty(m[1])) return { county: normalizeCounty(m[1]), state: "IL" };
  }
  if (/\bIllinois\b|\bIL\b/.test(text)) {
    const bare = text.match(new RegExp(String.raw`${countyName}\s+County\b`, "i"));
    if (bare && isIllinoisCounty(bare[1])) return { county: normalizeCounty(bare[1]), state: "IL" };
  }
  return null;
}

export function looksOutsideIllinois(text: string): boolean {
  if (illinoisCounty(text)) return false;
  return /\b(?:Iowa|Indiana|Missouri|Nebraska|Wisconsin|Minnesota|Kansas|Ohio|IA|IN|MO|NE|WI|MN|KS|OH)\b/.test(text);
}

export function townshipSectionRange(text: string): string | null {
  const m = text.match(/Section\s+(\d+)\s*,?\s*Township\s+(\d+\s*[NS])\s*,?\s*Range\s+(\d+\s*[EW])/i);
  if (m) return `Sec ${m[1]} T${m[2].replace(/\s+/g, "")} R${m[3].replace(/\s+/g, "")}`;
  const township = text.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+Township\b/);
  return township ? `${township[1]} Township` : null;
}

export function statedPins(text: string): string[] {
  return [...text.matchAll(/\b\d{2}-\d{2}-\d{3}-\d{3}\b/g)].map((m) => m[0]);
}

export function restrictedOwnership(state: string | null | undefined): boolean {
  return ["IA", "KS", "ND", "SD", "MN"].includes((state ?? "").toUpperCase());
}
