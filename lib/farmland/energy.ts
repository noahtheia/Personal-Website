export type EnergyLeaseType = "wind" | "solar" | "battery" | "pipeline" | "pore_space" | "cell_tower";

export type EnergyLease = {
  type: EnergyLeaseType;
  annualPayment: number | null;
  paymentUnit: "acre" | "turbine" | "total" | null;
  term: string | null;
  expiry: string | null;
  acresAffected: number | null;
  excerpt: string;
  stage: "operating" | "option";
};

const PATTERNS: { type: EnergyLeaseType; re: RegExp }[] = [
  { type: "wind", re: /\bwind\s+(?:farm\s+)?(?:lease|easement|turbine)|\bwind turbine/i },
  { type: "solar", re: /\bsolar\s+(?:lease|easement|farm|array)/i },
  { type: "battery", re: /\bbattery\s+(?:storage|lease|easement)|\bBESS\b/i },
  { type: "pipeline", re: /\bpipeline\s+(?:lease|easement|right[- ]of[- ]way)/i },
  { type: "pore_space", re: /\bpore[- ]space\b|\bCO2\b|\bcarbon sequestration\b|\bcarbon capture\b/i },
  { type: "cell_tower", re: /\bcell(?:ular)?\s+tower\b|\bcommunications?\s+tower\s+(?:lease|easement)/i },
];

function paymentNear(text: string): { amount: number; unit: EnergyLease["paymentUnit"] } | null {
  const acre = text.match(/\$\s*([\d,]+(?:\.\d+)?)\s*(?:\/|per)\s*acre/i);
  if (acre) return { amount: Number(acre[1].replace(/,/g, "")), unit: "acre" };
  const turbine = text.match(/\$\s*([\d,]+(?:\.\d+)?)\s*(?:\/|per)\s*turbine/i);
  if (turbine) return { amount: Number(turbine[1].replace(/,/g, "")), unit: "turbine" };
  const annual = text.match(/\$\s*([\d,]+(?:\.\d+)?)\s*(?:per year|\/\s*yr|annually)/i);
  if (annual) return { amount: Number(annual[1].replace(/,/g, "")), unit: "total" };
  return null;
}

/** Capture only leases the listing text actually states. Missing payments stay null. */
export function parseEnergyLeases(text: string | null | undefined): EnergyLease[] {
  if (!text) return [];
  const leases: EnergyLease[] = [];
  for (const pattern of PATTERNS) {
    const match = pattern.re.exec(text);
    if (!match || match.index == null) continue;
    const excerpt = text.slice(Math.max(0, match.index - 80), match.index + 160).replace(/\s+/g, " ").trim();
    const pay = paymentNear(excerpt);
    const acres = excerpt.match(/([\d,.]+)\s+acres?/i);
    const expiry = excerpt.match(/(?:expir(?:es|y)|through|until)\s+([A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{4})/i);
    const term = excerpt.match(/(\d+)\s*[- ]year/i);
    leases.push({
      type: pattern.type,
      annualPayment: pay?.amount ?? null,
      paymentUnit: pay?.unit ?? null,
      term: term ? `${term[1]} years` : null,
      expiry: expiry?.[1] ?? null,
      acresAffected: acres ? Number(acres[1].replace(/,/g, "")) : null,
      excerpt,
      stage: /\boption\b/i.test(excerpt) ? "option" : "operating",
    });
  }
  return leases;
}

export function hasCautionLease(leases: EnergyLease[]): boolean {
  return leases.some((lease) => lease.type === "pore_space");
}

export function hasUpsideLease(leases: EnergyLease[]): boolean {
  return leases.some((lease) => lease.type !== "pore_space");
}
