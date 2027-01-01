import fs from "node:fs";
import path from "node:path";
import { emptyDb } from "./empty-db.ts";
import type { FarmlandDb } from "./types.ts";

const LOCAL_PATH = path.join(process.cwd(), ".cache", "farmland", "db.json");

export function localStorePath(): string {
  return process.env.FARMLAND_STORE_PATH || LOCAL_PATH;
}

export function supabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL && (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY));
}

function supabaseKey(): string {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
}

async function supabaseFetch(pathname: string, init: RequestInit = {}): Promise<Response> {
  const url = `${process.env.SUPABASE_URL!.replace(/\/$/, "")}/rest/v1/${pathname}`;
  const key = supabaseKey();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${key}`);
  headers.set("Accept-Profile", "farmland");
  headers.set("Content-Profile", "farmland");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(url, { ...init, headers, cache: "no-store" });
}

async function readTable<T>(table: string): Promise<T[]> {
  const res = await supabaseFetch(`${table}?select=*`);
  if (!res.ok) throw new Error(`Supabase read ${table}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T[];
}

async function replaceTable(table: string, rows: unknown[]): Promise<void> {
  const del = await supabaseFetch(`${table}?id=not.is.null`, { method: "DELETE" });
  if (!del.ok && del.status !== 404) {
    // some tables use other keys; fall through to upsert after a filter delete
  }
  if (rows.length === 0) return;
  const res = await supabaseFetch(table, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`Supabase write ${table}: ${res.status} ${await res.text()}`);
}

function readLocal(): FarmlandDb {
  const file = localStorePath();
  if (!fs.existsSync(file)) return emptyDb();
  return JSON.parse(fs.readFileSync(file, "utf8")) as FarmlandDb;
}

function writeLocal(db: FarmlandDb): void {
  const file = localStorePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, file);
}

type SnapshotRow = { id: string; payload: FarmlandDb; updated_at: string };

async function readSupabase(): Promise<FarmlandDb> {
  const res = await supabaseFetch("store_snapshot?id=eq.current&select=*");
  if (res.status === 404 || res.status === 406) {
    throw new Error(
      "Supabase farmland schema is not available. Apply supabase/migrations/20270101120000_farmland.sql and expose the farmland schema to the service role.",
    );
  }
  if (!res.ok) throw new Error(`Supabase snapshot read: ${res.status} ${await res.text()}`);
  const rows = (await res.json()) as SnapshotRow[];
  if (rows.length === 0) return emptyDb();
  return rows[0].payload;
}

async function writeSupabase(db: FarmlandDb): Promise<void> {
  const res = await supabaseFetch("store_snapshot", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ id: "current", payload: db, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new Error(`Supabase snapshot write: ${res.status} ${await res.text()}`);
}

export async function loadDb(): Promise<FarmlandDb> {
  if (supabaseConfigured()) {
    try {
      return await readSupabase();
    } catch (err) {
      if (process.env.FARMLAND_ALLOW_LOCAL_FALLBACK === "1") return readLocal();
      throw err;
    }
  }
  return readLocal();
}

export async function saveDb(db: FarmlandDb): Promise<void> {
  if (supabaseConfigured()) {
    await writeSupabase(db);
    return;
  }
  writeLocal(db);
}

export async function updateDb(mutator: (db: FarmlandDb) => void | Promise<void>): Promise<FarmlandDb> {
  const db = await loadDb();
  await mutator(db);
  await saveDb(db);
  return db;
}

export function storeMode(): "supabase" | "local" {
  return supabaseConfigured() ? "supabase" : "local";
}

// Kept for the migration path that writes relational tables later.
export const relationalHelpers = { readTable, replaceTable };
