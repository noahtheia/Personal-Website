import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { rescore } from "@/lib/farmland/sourcing/run";
import { loadUnderwriting, saveUnderwriting } from "@/lib/farmland/sourcing/settings";
import { parseUnderwritingForm } from "@/lib/farmland/underwriting";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const next = parseUnderwritingForm(await req.formData(), await loadUnderwriting());
    await saveUnderwriting(next);
    await rescore();
    return redirectOk(req, "/admin/farmland/settings");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/settings", err);
  }
}
