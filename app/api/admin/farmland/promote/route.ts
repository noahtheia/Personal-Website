import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/require-admin";
import { promoteChallenger, revalueAll } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

export async function POST(req: NextRequest) {
  try {
    await requireAdminSession();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const form = await req.formData();
  const db = await loadDb();
  const champion = promoteChallenger(db, String(form.get("modelId") ?? ""));
  revalueAll(db, champion);
  await saveDb(db);
  return NextResponse.redirect(new URL("/admin/farmland/models", req.url), 303);
}
