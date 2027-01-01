import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/require-admin";
import { revalueAndPersist } from "@/lib/farmland/engine";

export async function POST(req: NextRequest) {
  try {
    await requireAdminSession();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  await revalueAndPersist();
  return NextResponse.redirect(new URL("/admin/farmland", req.url), 303);
}
