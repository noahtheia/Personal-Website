import { type NextRequest } from "next/server";
import { redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { loadOpportunities, saveOpportunities } from "@/lib/farmland/sourcing/store";
import { rescoreOpportunity } from "@/lib/farmland/sourcing/run";
import type { TriageStatus } from "@/lib/farmland/sourcing/types";

export const maxDuration = 60;

const TRIAGE: TriageStatus[] = ["new", "reviewing", "pursue", "pass", "bid", "won", "lost"];

function optionalNumber(value: FormDataEntryValue | null): number | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  const form = await req.formData();
  const id = String(form.get("id") ?? "");
  try {
    const rows = await loadOpportunities();
    const row = rows.find((item) => item.id === id);
    if (!row) throw new Error("Opportunity not found");
    const triage = String(form.get("triage") ?? row.triageStatus) as TriageStatus;
    if (TRIAGE.includes(triage)) row.triageStatus = triage;
    row.notesManual = String(form.get("notes") ?? "").trim() || null;
    row.overridePi = optionalNumber(form.get("pi"));
    row.overrideTillableAcres = optionalNumber(form.get("tillable"));
    row.overrideRentPerAcre = optionalNumber(form.get("rent"));
    await saveOpportunities(rows);
    await rescoreOpportunity(id);
    return Response.redirect(new URL(`/admin/farmland/sourcing/${id}`, req.url), 303);
  } catch (err) {
    return redirectWithError(req, `/admin/farmland/sourcing/${id}`, err);
  }
}
