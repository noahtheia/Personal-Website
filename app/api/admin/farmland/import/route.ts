import { type NextRequest } from "next/server";
import { redirectOk, redirectWithError, requireAdminOr401 } from "@/lib/farmland/admin-action";
import { revalueAll, runAndStoreBacktests } from "@/lib/farmland/engine";
import {
  ensureChampion,
  importAuctionCsv,
  importListingsCsv,
  importRentMarkdown,
  importScreenJson,
} from "@/lib/farmland/import";
import { loadDb, saveDb } from "@/lib/farmland/store";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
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
    return redirectOk(req, "/admin/farmland");
  } catch (err) {
    return redirectWithError(req, "/admin/farmland/import", err);
  }
}
