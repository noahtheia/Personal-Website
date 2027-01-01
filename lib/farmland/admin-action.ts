import { NextResponse, type NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/require-admin";
import { logFarmlandError, userFacingError } from "./errors.ts";

export async function requireAdminOr401(): Promise<NextResponse | null> {
  try {
    await requireAdminSession();
    return null;
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}

export function redirectWithError(req: NextRequest, path: string, err: unknown): NextResponse {
  logFarmlandError(path, err);
  const url = new URL(path, req.url);
  url.searchParams.set("error", userFacingError(err));
  return NextResponse.redirect(url, 303);
}

export function redirectOk(req: NextRequest, path: string): NextResponse {
  return NextResponse.redirect(new URL(path, req.url), 303);
}
