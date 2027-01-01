import { NextResponse, type NextRequest } from "next/server";
import { redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { championOf, recordSaleResult, revalueAll, runAndStoreBacktests } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  const form = await req.formData();
  const listingId = String(form.get("listingId") ?? "");
  try {
    const price = Number(form.get("price"));
    const rentRaw = form.get("rent");
    const rent = rentRaw ? Number(rentRaw) : null;
    const db = await loadDb();
    recordSaleResult(db, listingId, price, Number.isFinite(rent) ? rent : null);
    const champion = championOf(db);
    if (db.comps.length) runAndStoreBacktests(db, champion);
    revalueAll(db, champion);
    await saveDb(db);
    return NextResponse.redirect(new URL(`/admin/farmland/listings/${listingId}`, req.url), 303);
  } catch (err) {
    return redirectWithError(req, `/admin/farmland/listings/${listingId}`, err);
  }
}
