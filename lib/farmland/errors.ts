export class FarmlandStoreError extends Error {
  readonly userMessage: string;
  readonly detail: string;

  constructor(userMessage: string, detail: string) {
    super(userMessage);
    this.name = "FarmlandStoreError";
    this.userMessage = userMessage;
    this.detail = detail;
  }
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
}

export function classifySupabaseFailure(status: number, body: string): FarmlandStoreError {
  const text = body.replace(/\s+/g, " ").slice(0, 500);
  let code = "";
  let message = text;
  try {
    const json = JSON.parse(body) as { code?: string; message?: string; hint?: string };
    code = json.code ?? "";
    message = [json.message, json.hint].filter(Boolean).join(" ");
  } catch {
    // keep raw text
  }
  const haystack = `${code} ${message} ${text}`.toLowerCase();

  if (code === "PGRST106" || haystack.includes("schema must be one of") || haystack.includes("invalid schema")) {
    return new FarmlandStoreError(
      "Supabase: schema farmland not exposed. In the Supabase dashboard open Data API settings and add farmland to Exposed schemas, then retry.",
      `${status} ${code} ${message}`,
    );
  }
  if (code === "PGRST205" || haystack.includes("could not find the table") || haystack.includes("store_snapshot")) {
    return new FarmlandStoreError(
      "Supabase: farmland.store_snapshot is missing. Run supabase/migrations/20270101120000_farmland.sql on this project.",
      `${status} ${code} ${message}`,
    );
  }
  if (status === 401 || haystack.includes("invalid api key") || haystack.includes("jwt") || haystack.includes("unauthorized")) {
    return new FarmlandStoreError(
      "Supabase: the secret key was rejected. Use the project secret key (sb_secret_… or the legacy service_role JWT) in SUPABASE_SECRET_KEY, and keep SUPABASE_URL as https://<ref>.supabase.co.",
      `${status} ${code} ${message}`,
    );
  }
  if (status === 403 || haystack.includes("permission denied") || haystack.includes("42501")) {
    return new FarmlandStoreError(
      "Supabase: permission denied on schema farmland. Grant USAGE and table access to service_role, and do not grant anon or authenticated.",
      `${status} ${code} ${message}`,
    );
  }
  return new FarmlandStoreError(
    `Supabase request failed (${status}). Open /admin/farmland/health for the store check.`,
    `${status} ${code} ${message}`,
  );
}

export function userFacingError(err: unknown): string {
  if (err instanceof FarmlandStoreError) return err.userMessage;
  if (err instanceof Error && err.message) return err.message;
  return "The farmland store failed. Open /admin/farmland/health for the store check.";
}

export function logFarmlandError(scope: string, err: unknown): void {
  if (err instanceof FarmlandStoreError) {
    console.error(`[farmland] ${scope}: ${err.userMessage} | ${err.detail}`);
    return;
  }
  console.error(`[farmland] ${scope}:`, err);
}
