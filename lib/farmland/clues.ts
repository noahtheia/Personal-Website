/** What a listing says about work an owner could do. Nothing is inferred from silence. */
export type ListingClues = {
  drainage: "tiled" | "needs work" | null;
  crpExpiry: string | null;
  crpMentioned: boolean;
  currentRentPerAcre: number | null;
  /** Acres the listing says are actually being farmed, when it says that is fewer than the cropland on record. */
  farmedAcres: number | null;
  splitClue: string | null;
};

const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const toNumber = (raw: string) => Number(raw.replace(/,/g, ""));

export function parseClues(text: string | null | undefined): ListingClues {
  const src = (text ?? "").replace(/\s+/g, " ");
  const needs = /\bneeds? (?:new |more |additional )?(?:tile|tiling|drainage)\b|\buntiled\b|\bnot tiled\b|\bpoorly drained\b|\bponding\b|\bwet (?:spots?|areas?|acres|ground)\b|\b(?:minimal|limited|little) (?:amount of )?(?:field |drainage )?tile\b/i;
  const tiled = /\b(?:pattern|systematically|recently|newly|well|fully|extensively|heavily)[- ]tiled\b|\btile map\b|\b(?:field |drainage |pattern )tile (?:is |was |has been )?(?:in place|installed)\b/i;
  const expiry = src.match(/\bCRP\b[^.]{0,80}?\bexpir(?:es|ing|ation)(?: date)?\s*(?:in|on|:)?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|[A-Z][a-z]+ (?:\d{1,2}, )?\d{4}|\d{4})/i);
  const rent = src.match(new RegExp(String.raw`\b(?:cash |current )?rent(?:ed|s)?(?: rate)?(?: is| of| at| for|:)?\s*\$\s*${NUM}\s*(?:\/|per)\s*(?:tillable )?acre`, "i"));
  const rentValue = rent ? toNumber(rent[1]) : null;
  const farmed = src.match(new RegExp(String.raw`${NUM}\s*(?:acres )?(?:(?:are|is) )?currently being farmed`, "i"));
  const places = src
    .replace(/\bopen house\b/gi, " ")
    .replace(/\b(?:no|without) (?:building improvements|buildings?|improvements|house|residence)\b/gi, " ");
  const house = /\b(?:farmhouse|farmstead|homestead|country home|residence|house|cabin|\d-bedroom|bedrooms?)\b/i.test(places);
  const woods = /\b(?:timber|wooded|woodland|recreational (?:land|acres|tract|ground))\b/i.test(places);
  return {
    drainage: needs.test(src) ? "needs work" : tiled.test(src) ? "tiled" : null,
    crpExpiry: expiry?.[1] ?? null,
    crpMentioned: /\bCRP\b/.test(src) && !/\b(?:no CRP|CRP acres\/payment: (?:no|0))/i.test(src),
    currentRentPerAcre: rentValue != null && rentValue >= 50 && rentValue <= 900 ? rentValue : null,
    farmedAcres: farmed ? toNumber(farmed[1]) : null,
    splitClue: house && woods ? "The listing mentions a house and timber or recreational ground." : house ? "The listing mentions a house." : woods ? "The listing mentions timber or recreational ground." : null,
  };
}
