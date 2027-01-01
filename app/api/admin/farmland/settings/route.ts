import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { mergeAssumptions } from "@/lib/farmland/assumptions";
import { championOf, createChallenger, runAndStoreBacktests } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

function num(form: FormData, key: string, fallback: number): number {
  const v = Number(form.get(key));
  return Number.isFinite(v) ? v : fallback;
}

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const form = await req.formData();
    const db = await loadDb();
    const champion = championOf(db);
    const assumptions = mergeAssumptions({
      ...champion.assumptions,
      minGrossYield: num(form, "minGrossYield", champion.assumptions.minGrossYield),
      minGrossIrr: num(form, "minGrossIrr", champion.assumptions.minGrossIrr),
      baseAppreciation: Math.min(
        num(form, "baseAppreciation", champion.assumptions.baseAppreciation),
        num(form, "maxAppreciation", champion.assumptions.maxAppreciation),
      ),
      maxAppreciation: Math.min(0.06, num(form, "maxAppreciation", champion.assumptions.maxAppreciation)),
      holdYears: num(form, "holdYears", champion.assumptions.holdYears),
      closingCostPct: num(form, "closingCostPct", champion.assumptions.closingCostPct),
      saleCostPct: num(form, "saleCostPct", champion.assumptions.saleCostPct),
      blendWeightComps: num(form, "blendWeightComps", champion.assumptions.blendWeightComps),
      minPurchaseDiscount: num(form, "minPurchaseDiscount", champion.assumptions.minPurchaseDiscount),
      maxDriveHours: num(form, "maxDriveHours", champion.assumptions.maxDriveHours),
      realizeDiscountAtResale: form.get("realizeDiscountAtResale") === "on",
      requirePreferredSeller: form.get("requirePreferredSeller") === "on",
    });
    const challenger = createChallenger(db, assumptions, `v settings`, "Assumption edit saved as a challenger.");
    if (db.comps.length) runAndStoreBacktests(db, challenger);
    await saveDb(db);
    return redirectOk(req, "/admin/farmland/models");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/settings", err);
  }
}
