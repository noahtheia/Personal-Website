import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { parseDealForm } from "@/lib/farmland/return-inputs";
import { rescore } from "@/lib/farmland/sourcing/run";
import { saveDeal } from "@/lib/farmland/sourcing/settings";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  const form = await req.formData();
  const id = String(form.get("id") ?? "").trim();
  const sourced = form.get("kind") === "sourcing";
  const page = `/admin/farmland/${sourced ? "sourcing" : "listings"}/${encodeURIComponent(id)}`;
  try {
    if (!id) throw new Error("Farm not found.");
    await saveDeal(id, parseDealForm(form));
    if (sourced) await rescore(id);
    return redirectOk(req, page);
  } catch (err) {
    return redirectWithError(req, page, err);
  }
}
