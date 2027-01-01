import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { championOf, revalueAll, runAndStoreBacktests } from "@/lib/farmland/engine";
import { runIngestion } from "@/lib/farmland/ingest/run";
import { loadDb, saveDb } from "@/lib/farmland/store";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const db = await loadDb();
    await runIngestion(db, { limit: 12 });
    const champion = championOf(db);
    if (db.comps.length) runAndStoreBacktests(db, champion);
    revalueAll(db, champion);
    await saveDb(db);
    return redirectOk(req, "/admin/farmland");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/import", err);
  }
}
