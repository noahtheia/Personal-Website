import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { championOf, revalueAll, runAllBacktests } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const db = await loadDb();
    runAllBacktests(db);
    revalueAll(db, championOf(db));
    await saveDb(db);
    return redirectOk(req, "/admin/farmland/accuracy");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/accuracy", err);
  }
}
