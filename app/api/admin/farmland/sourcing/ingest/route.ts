import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { runSourcing } from "@/lib/farmland/sourcing/run";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    await runSourcing({ trigger: "manual", force: true });
    return redirectOk(req, "/admin/farmland/sourcing");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/sourcing", err);
  }
}
