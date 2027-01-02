import { type NextRequest } from "next/server";
import { redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { startBacktestJob } from "@/lib/farmland/backtest-job";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const job = await startBacktestJob("backtest");
    const url = new URL("/admin/farmland/accuracy", req.url);
    url.searchParams.set("job", job.id);
    if (job.status === "error" && job.error) url.searchParams.set("error", job.error);
    return Response.redirect(url, 303);
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/accuracy", err);
  }
}
