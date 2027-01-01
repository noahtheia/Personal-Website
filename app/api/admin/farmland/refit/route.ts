import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/require-admin";
import { refitChallenger } from "@/lib/farmland/engine";
import { loadDb, saveDb } from "@/lib/farmland/store";

export async function POST(req: NextRequest) {
  try {
    await requireAdminSession();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = await loadDb();
  refitChallenger(db);
  await saveDb(db);
  return NextResponse.redirect(new URL("/admin/farmland/models", req.url), 303);
}
