import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { mergeAssumptions } from "@/lib/farmland/assumptions";
import { championOf, createChallenger, runAndStoreBacktests } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

function num(form: FormData, key: string, fallback: number): number {
  const raw = form.get(key);
  if (typeof raw !== "string" || raw.trim() === "") return fallback;
  const v = Number(raw);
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
      blendWeightComps: num(form, "blendWeightComps", champion.assumptions.blendWeightComps),
      maxDriveHours: num(form, "maxDriveHours", champion.assumptions.maxDriveHours),
    });
    const challenger = createChallenger(db, assumptions, `v settings`, "Assumption edit saved as a challenger.");
    if (db.comps.length) runAndStoreBacktests(db, challenger);
    await saveDb(db);
    return redirectOk(req, "/admin/farmland/models");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/settings", err);
  }
}
