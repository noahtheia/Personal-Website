import { NextResponse } from "next/server";
import { requireAdminOr401 } from "@/lib/farmland/admin-action";
import { logFarmlandError, userFacingError } from "@/lib/farmland/errors";
import { checkFarmlandHealth } from "@/lib/farmland/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await requireAdminOr401();
  if (denied) return denied;
  try {
    const report = await checkFarmlandHealth();
    return NextResponse.json(report);
  } catch (err) {
    logFarmlandError("health", err);
    return NextResponse.json({ error: userFacingError(err) }, { status: 500 });
  }
}
