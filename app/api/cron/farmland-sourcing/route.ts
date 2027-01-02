import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionCookie } from "@/lib/admin-session";
import { logFarmlandError, userFacingError } from "@/lib/farmland/errors";
import { runSourcing } from "@/lib/farmland/sourcing/run";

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
    const summary = await runSourcing({ trigger: "cron" });
    return NextResponse.json({ ok: true, summary });
  } catch (err) {
    logFarmlandError("sourcing-cron", err);
    return NextResponse.json({ error: userFacingError(err) }, { status: 500 });
  }
}
