import { FarmlandStoreError, classifySupabaseFailure } from "../errors.ts";
import { supabaseConfigured, supabaseKey, supabaseKeyHeaders, supabaseUrl } from "../store.ts";

export { supabaseConfigured };

export async function supabaseFetchJson<T>(pathname: string, init: RequestInit = {}): Promise<T> {
  const url = supabaseUrl();
  const key = supabaseKey();
  if (!url || !key) {
    throw new FarmlandStoreError("Supabase is not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY.", "missing supabase env");
  }
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(supabaseKeyHeaders(key))) headers.set(name, value);
  headers.set("Accept-Profile", "farmland");
  headers.set("Content-Profile", "farmland");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(`${url}/rest/v1/${pathname}`, { ...init, headers, cache: "no-store" });
  const text = await res.text();
  if (!res.ok) {
    if (/sourcing_/i.test(text) || /could not find the table/i.test(text)) {
      throw new FarmlandStoreError(
        "Supabase: sourcing tables are missing. Run supabase/migrations/20270102190000_sourcing.sql, then retry.",
        `${res.status} ${text.slice(0, 300)}`,
      );
    }
    throw classifySupabaseFailure(res.status, text || pathname);
  }
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}
