import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/require-admin";
import { revalueAll, runAndStoreBacktests } from "@/lib/farmland/engine";
import {
  ensureChampion,
  importAuctionCsv,
  importListingsCsv,
  importRentMarkdown,
  importScreenJson,
} from "@/lib/farmland/import";
import { loadDb, saveDb } from "@/lib/farmland/store";

export async function POST(req: NextRequest) {
  try {
    await requireAdminSession();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const form = await req.formData();
  const db = await loadDb();
  const read = async (name: string) => {
    const file = form.get(name);
    if (!file || typeof file === "string") return null;
    return file.text();
  };
  const comps = await read("comps");
  const screen = await read("screen");
  const rents = await read("rents");
  const listings = await read("listings");
  if (comps) importAuctionCsv(db, comps);
  if (rents) importRentMarkdown(db, rents);
  if (screen) importScreenJson(db, screen);
  if (listings) importListingsCsv(db, listings);
  const champion = ensureChampion(db);
  if (db.comps.length) {
    for (const model of db.modelVersions) runAndStoreBacktests(db, model);
  }
  revalueAll(db, champion);
  await saveDb(db);
  return NextResponse.redirect(new URL("/admin/farmland", req.url), 303);
}
