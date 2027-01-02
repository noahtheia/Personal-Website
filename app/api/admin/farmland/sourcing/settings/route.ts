import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { saveUpgradeAssumptions } from "@/lib/farmland/sourcing/settings";
import { DEFAULT_UPGRADE_ASSUMPTIONS, type UpgradeAssumptions } from "@/lib/farmland/sourcing/upgrade";

function num(form: FormData, key: keyof UpgradeAssumptions): number {
  const value = Number(form.get(key));
  return Number.isFinite(value) ? value : DEFAULT_UPGRADE_ASSUMPTIONS[key];
}

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const form = await req.formData();
    await saveUpgradeAssumptions({
      tileCostPerAcre: num(form, "tileCostPerAcre"),
      limeCostPerAcre: num(form, "limeCostPerAcre"),
      conversionCostPerAcre: num(form, "conversionCostPerAcre"),
      waterwayCostPerAcre: num(form, "waterwayCostPerAcre"),
      rentExcellent: num(form, "rentExcellent"),
      rentGood: num(form, "rentGood"),
      rentAverage: num(form, "rentAverage"),
      rentFair: num(form, "rentFair"),
      solarRentLow: num(form, "solarRentLow"),
      solarRentHigh: num(form, "solarRentHigh"),
      windRentLow: num(form, "windRentLow"),
      windRentHigh: num(form, "windRentHigh"),
      batteryRentLow: num(form, "batteryRentLow"),
      energyCapRate: num(form, "energyCapRate"),
    });
    return redirectOk(req, "/admin/farmland/sourcing");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/sourcing", err);
  }
}
