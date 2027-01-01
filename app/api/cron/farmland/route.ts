import { NextResponse, type NextRequest } from "next/server";
import { championOf, refitChallenger, revalueAll, runAndStoreBacktests } from "@/lib/farmland/engine";
import { logFarmlandError, userFacingError } from "@/lib/farmland/errors";
import { runIngestion } from "@/lib/farmland/ingest/run";
import { loadDb, saveDb } from "@/lib/farmland/store";
import { verifySessionCookie, SESSION_COOKIE } from "@/lib/admin-session";

export const maxDuration = 60;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (secret && auth === `Bearer ${secret}`) return true;
  return !!verifySessionCookie(req.cookies.get(SESSION_COOKIE)?.value);
}

export async function GET(req: NextRequest) {
  return POST(req);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const db = await loadDb();
    const ingest = await runIngestion(db, { limit: 20 });
    const champion = championOf(db);
    if (db.comps.length) {
      for (const model of db.modelVersions) runAndStoreBacktests(db, model);
      refitChallenger(db);
    }
    revalueAll(db, champion);
    await saveDb(db);
    return NextResponse.json({
      ok: true,
      ingest,
      listings: db.listings.length,
      comps: db.comps.length,
    });
  } catch (err) {
    logFarmlandError("cron", err);
    return NextResponse.json({ error: userFacingError(err) }, { status: 500 });
  }
}
