import fs from "node:fs";
import path from "node:path";
import { emptyDb } from "./empty-db.ts";
import { FarmlandStoreError, classifySupabaseFailure, isProductionRuntime } from "./errors.ts";
import type { FarmlandDb } from "./types.ts";

const LOCAL_PATH = path.join(process.cwd(), ".cache", "farmland", "db.json");

export function localStorePath(): string {
  return process.env.FARMLAND_STORE_PATH || LOCAL_PATH;
}

export function supabaseUrl(): string | null {
  const url = process.env.SUPABASE_URL?.trim();
  return url ? url.replace(/\/$/, "") : null;
}

export function supabaseKey(): string {
  return (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
}

export function supabaseConfigured(): boolean {
  return Boolean(supabaseUrl() && supabaseKey());
}

/** Secret keys are not JWTs. Send them on apikey only; legacy JWT keys also go on Authorization. */
export function supabaseKeyHeaders(key: string): Record<string, string> {
  const headers: Record<string, string> = { apikey: key };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
  return headers;
}

export function keyKind(key: string): "missing" | "secret" | "legacy_jwt" | "publishable" | "unknown" {
  if (!key) return "missing";
  if (key.startsWith("sb_secret_")) return "secret";
  if (key.startsWith("sb_publishable_")) return "publishable";
  if (key.startsWith("eyJ")) return "legacy_jwt";
  return "unknown";
}

export async function supabaseFetch(pathname: string, init: RequestInit = {}): Promise<Response> {
  const url = supabaseUrl();
  const key = supabaseKey();
  if (!url || !key) {
    throw new FarmlandStoreError(
      "Supabase is not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY.",
      "missing supabase env",
    );
  }
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(supabaseKeyHeaders(key))) headers.set(name, value);
  headers.set("Accept-Profile", "farmland");
  headers.set("Content-Profile", "farmland");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(`${url}/rest/v1/${pathname}`, { ...init, headers, cache: "no-store" });
}

async function readSupabaseResponse(res: Response, action: string): Promise<string> {
  const text = await res.text();
  if (!res.ok) throw classifySupabaseFailure(res.status, text || action);
  return text;
}

function refuseLocalInProduction(action: string): never {
  throw new FarmlandStoreError(
    "Production cannot use the local farmland file store. Set SUPABASE_URL and SUPABASE_SECRET_KEY, expose the farmland schema, and retry.",
    `${action} refused: local filesystem store is disabled in production`,
  );
}

function readLocal(): FarmlandDb {
  if (isProductionRuntime()) refuseLocalInProduction("read");
  const file = localStorePath();
  if (!fs.existsSync(file)) return emptyDb();
  return JSON.parse(fs.readFileSync(file, "utf8")) as FarmlandDb;
}

function writeLocal(db: FarmlandDb): void {
  if (isProductionRuntime()) refuseLocalInProduction("write");
  const file = localStorePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, file);
}

type SnapshotRow = { id: string; payload: FarmlandDb; updated_at: string };

async function readSupabase(): Promise<FarmlandDb> {
  const res = await supabaseFetch("store_snapshot?id=eq.current&select=*");
  const text = await readSupabaseResponse(res, "snapshot read");
  const rows = JSON.parse(text) as SnapshotRow[];
  if (rows.length === 0) return emptyDb();
  return rows[0].payload;
}

async function writeSupabase(db: FarmlandDb): Promise<void> {
  const { compactBacktests } = await import("./backtest-store.ts");
  const payload = compactBacktests(db);
  const res = await supabaseFetch("store_snapshot", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ id: "current", payload, updated_at: new Date().toISOString() }),
  });
  await readSupabaseResponse(res, "snapshot write");
}

export async function loadDb(): Promise<FarmlandDb> {
  if (supabaseConfigured()) return readSupabase();
  if (isProductionRuntime()) refuseLocalInProduction("read");
  return readLocal();
}

export async function saveDb(db: FarmlandDb): Promise<void> {
  if (supabaseConfigured()) {
    await writeSupabase(db);
    return;
  }
  if (isProductionRuntime()) refuseLocalInProduction("write");
  writeLocal(db);
}

export async function updateDb(mutator: (db: FarmlandDb) => void | Promise<void>): Promise<FarmlandDb> {
  const db = await loadDb();
  await mutator(db);
  await saveDb(db);
  return db;
}

export function storeMode(): "supabase" | "local" | "unconfigured" {
  if (supabaseConfigured()) return "supabase";
  if (isProductionRuntime()) return "unconfigured";
  return "local";
}

export type HealthReport = {
  production: boolean;
  storeMode: ReturnType<typeof storeMode>;
  env: Record<string, boolean>;
  keyKind: ReturnType<typeof keyKind>;
  supabaseReachable: boolean;
  schemaExposed: boolean | null;
  tableReadable: boolean | null;
  tableWritable: boolean | null;
  notes: string[];
};

const HEALTH_ENV = [
  "ADMIN_SESSION_SECRET",
  "ADMIN_PASSWORD",
  "GITHUB_OAUTH_CLIENT_ID",
  "GITHUB_OAUTH_CLIENT_SECRET",
  "ADMIN_GITHUB_LOGIN",
  "SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "CRON_SECRET",
  "NEXT_PUBLIC_SITE_URL",
] as const;

export async function checkFarmlandHealth(): Promise<HealthReport> {
  const key = supabaseKey();
  const report: HealthReport = {
    production: isProductionRuntime(),
    storeMode: storeMode(),
    env: Object.fromEntries(HEALTH_ENV.map((name) => [name, Boolean(process.env[name]?.trim())])),
    keyKind: keyKind(key),
    supabaseReachable: false,
    schemaExposed: null,
    tableReadable: null,
    tableWritable: null,
    notes: [],
  };

  if (report.keyKind === "publishable") {
    report.notes.push("SUPABASE_SECRET_KEY looks like a publishable key. Use the secret key instead.");
  }
  if (!supabaseConfigured()) {
    report.notes.push(
      report.production
        ? "Supabase env is missing, and production will not fall back to the local file store."
        : "Supabase env is missing, so local development is using the file store.",
    );
    return report;
  }

  try {
    const ping = await fetch(`${supabaseUrl()}/rest/v1/`, {
      headers: supabaseKeyHeaders(key),
      cache: "no-store",
    });
    report.supabaseReachable = ping.status !== 0 && ping.status < 500;
    if (ping.status === 401) {
      report.notes.push("Supabase rejected the secret key.");
    }
  } catch (err) {
    report.notes.push(`Could not reach Supabase: ${err instanceof Error ? err.message : String(err)}`);
    return report;
  }

  try {
    const read = await supabaseFetch("store_snapshot?id=eq.current&select=id");
    const text = await read.text();
    if (read.ok) {
      report.schemaExposed = true;
      report.tableReadable = true;
    } else {
      const classified = classifySupabaseFailure(read.status, text);
      report.notes.push(classified.userMessage);
      report.schemaExposed = classified.userMessage.includes("not exposed") ? false : report.schemaExposed;
      report.tableReadable = false;
    }
  } catch (err) {
    report.notes.push(err instanceof Error ? err.message : String(err));
    report.tableReadable = false;
  }

  if (report.tableReadable) {
    try {
      const current = await readSupabase();
      await writeSupabase(current);
      report.tableWritable = true;
    } catch (err) {
      report.tableWritable = false;
      report.notes.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (report.schemaExposed && report.tableReadable && report.tableWritable) {
    report.notes.push("Supabase farmland store is reachable and writable.");
  }
  return report;
}
