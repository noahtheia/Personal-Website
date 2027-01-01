import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { promoteChallenger, revalueAll } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const form = await req.formData();
    const db = await loadDb();
    const champion = promoteChallenger(db, String(form.get("modelId") ?? ""));
    revalueAll(db, champion);
    await saveDb(db);
    return redirectOk(req, "/admin/farmland/models");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/models", err);
  }
}
