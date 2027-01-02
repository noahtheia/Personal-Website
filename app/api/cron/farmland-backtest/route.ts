import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionCookie } from "@/lib/admin-session";
import { advanceBacktestJob } from "@/lib/farmland/backtest-job";
import { latestOpenJob } from "@/lib/farmland/backtest-store";
import { userFacingError } from "@/lib/farmland/errors";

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
    const open = await latestOpenJob();
    if (!open) return NextResponse.json({ ok: true, job: null });
    const job = await advanceBacktestJob(open.id);
    return NextResponse.json({ ok: true, job });
  } catch (err) {
    return NextResponse.json({ error: userFacingError(err) }, { status: 500 });
  }
}
