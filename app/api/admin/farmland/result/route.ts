import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/require-admin";
import { championOf, recordSaleResult, revalueAll, runAndStoreBacktests } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

export async function POST(req: NextRequest) {
  try {
    await requireAdminSession();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const form = await req.formData();
  const listingId = String(form.get("listingId") ?? "");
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
}
