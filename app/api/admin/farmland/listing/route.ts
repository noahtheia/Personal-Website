import { type NextRequest } from "next/server";
import { redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { normalizeCounty, normalizeSellerType } from "@/lib/farmland/counties";
import { championOf, revalueAll } from "@/lib/farmland/engine";
import { newId, nowIso } from "@/lib/farmland/ids";
import { loadDb, saveDb } from "@/lib/farmland/store";
import type { Listing } from "@/lib/farmland/types";
import { NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const form = await req.formData();
    const now = nowIso();
    const listing: Listing = {
      id: newId("lst"),
      source: "manual",
      sourceId: null,
      url: String(form.get("url") || "") || null,
      name: String(form.get("name") || "Untitled"),
      county: normalizeCounty(String(form.get("county") || "")),
      township: null,
      acres: Number(form.get("acres")) || null,
      tillableAcres: null,
      pi: Number(form.get("pi")) || null,
      csr: null,
      saleType: "auction",
      sellerType: normalizeSellerType(String(form.get("sellerType") || "")),
      sellerName: null,
      auctionDate: null,
      auctionMethod: null,
      askingPricePerAcre: Number(form.get("ask")) || null,
      leaseStatus: null,
      tileNotes: null,
      crpNotes: null,
      windNotes: null,
      buildingNotes: null,
      motivationFlags: [],
      landUse: "unknown",
      status: "upcoming",
      actualSalePricePerAcre: null,
      actualRentPerAcre: null,
      notes: null,
      createdAt: now,
      updatedAt: now,
    };
    const db = await loadDb();
    db.listings.push(listing);
    revalueAll(db, championOf(db));
    await saveDb(db);
    return NextResponse.redirect(new URL(`/admin/farmland/listings/${listing.id}`, req.url), 303);
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/import", err);
  }
}
