import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/require-admin";
import { championOf, revalueAll, runAndStoreBacktests } from "@/lib/farmland/engine";
import { runIngestion } from "@/lib/farmland/ingest/run";
import { loadDb, saveDb } from "@/lib/farmland/store";

export async function POST(req: NextRequest) {
  try {
    await requireAdminSession();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = await loadDb();
  await runIngestion(db, { limit: 12 });
  const champion = championOf(db);
  if (db.comps.length) runAndStoreBacktests(db, champion);
  revalueAll(db, champion);
  await saveDb(db);
  return NextResponse.redirect(new URL("/admin/farmland", req.url), 303);
}
