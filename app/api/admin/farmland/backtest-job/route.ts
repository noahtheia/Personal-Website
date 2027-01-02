import { NextResponse, type NextRequest } from "next/server";
import { requireAdminOr401 } from "@/lib/farmland/admin-action";
import { advanceBacktestJob } from "@/lib/farmland/backtest-job";
import { loadJob } from "@/lib/farmland/backtest-store";
import { userFacingError } from "@/lib/farmland/errors";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing job id" }, { status: 400 });
  try {
    const current = await loadJob(id);
    if (!current) return NextResponse.json({ error: "Job not found" }, { status: 404 });
    const job = current.status === "queued" || current.status === "running" ? await advanceBacktestJob(id) : current;
    return NextResponse.json({ job });
  } catch (err) {
    return NextResponse.json({ error: userFacingError(err) }, { status: 500 });
  }
}
