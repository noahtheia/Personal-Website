import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { revalueAndPersist } from "@/lib/farmland/engine";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    await revalueAndPersist();
    return redirectOk(req, "/admin/farmland/accuracy");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/accuracy", err);
  }
}
