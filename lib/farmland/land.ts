import type { LandUse } from "./types.ts";

/**
 * Tillable-share fallbacks used only when tillable acres are missing.
 * Cropland comps are the cropland price basis, so a cropland tract with no
 * tillable figure is treated as fully tillable. Mixed and pasture shares are
 * the central values used to split those sales; every fallback is flagged.
 */
export const TILLABLE_SHARE_FALLBACK: Record<LandUse, number> = {
  cropland: 1,
  mixed: 0.62,
  pasture: 0.2,
  unknown: 0.85,
};

export type AcreSplit = {
  totalAcres: number | null;
  tillableAcres: number | null;
  nonTillableAcres: number | null;
  tillableShare: number | null;
  usedFallback: boolean;
  note: string | null;
};

export function splitAcres(
  acres: number | null | undefined,
  tillableAcres: number | null | undefined,
  landUse: LandUse,
): AcreSplit {
  const total = acres != null && acres > 0 ? acres : null;
  if (tillableAcres != null && tillableAcres >= 0 && total != null) {
    const tillable = Math.min(tillableAcres, total);
    return {
      totalAcres: total,
      tillableAcres: tillable,
      nonTillableAcres: Math.max(0, total - tillable),
      tillableShare: tillable / total,
      usedFallback: false,
      note: null,
    };
  }
  if (total == null) {
    return {
      totalAcres: null,
      tillableAcres: tillableAcres ?? null,
      nonTillableAcres: null,
      tillableShare: null,
      usedFallback: true,
      note: "Total acres are missing, so the tillable split cannot be computed.",
    };
  }
  const share = TILLABLE_SHARE_FALLBACK[landUse] ?? TILLABLE_SHARE_FALLBACK.unknown;
  const tillable = total * share;
  return {
    totalAcres: total,
    tillableAcres: tillable,
    nonTillableAcres: total - tillable,
    tillableShare: share,
    usedFallback: true,
    note: `Tillable acres missing; used the ${landUse} fallback share of ${(share * 100).toFixed(0)}%.`,
  };
}
