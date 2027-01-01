import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { refitChallenger } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const db = await loadDb();
    refitChallenger(db);
    await saveDb(db);
    return redirectOk(req, "/admin/farmland/models");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/models", err);
  }
}
