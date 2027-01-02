import fs from "node:fs";
import path from "node:path";
import { EMPTY_DEAL, type DealInputs } from "../return-inputs.ts";
import { mergeUnderwriting, type UnderwritingAssumptions } from "../underwriting.ts";
import { isProductionRuntime } from "../errors.ts";
import { supabaseConfigured, supabaseFetchJson } from "./supabase.ts";

/**
 * Small keyed records in farmland.sourcing_settings: one for the return
 * assumptions and one per farm for facts entered by hand. A failed read is an
 * error, because falling back to defaults would show bids on the wrong target.
 */
const UNDERWRITING_ID = "underwriting";
const DEAL_PREFIX = "deal:";

function localFile(): string {
  return process.env.FARMLAND_SETTINGS_PATH || path.join(process.cwd(), ".cache", "farmland", "settings.json");
}

function readLocal(): Record<string, unknown> {
  if (isProductionRuntime()) throw new Error("Production cannot use the local settings file.");
  return fs.existsSync(localFile()) ? JSON.parse(fs.readFileSync(localFile(), "utf8")) : {};
}

async function readRecords<T>(filter: string, localMatch: (id: string) => boolean): Promise<Map<string, T>> {
  if (supabaseConfigured()) {
    const rows = await supabaseFetchJson<{ id: string; payload: T }[]>(`sourcing_settings?${filter}&select=id,payload`);
    return new Map(rows.map((row) => [row.id, row.payload]));
  }
  return new Map(Object.entries(readLocal()).filter(([id]) => localMatch(id)) as [string, T][]);
}

async function writeRecord(id: string, payload: unknown): Promise<void> {
  if (supabaseConfigured()) {
    await supabaseFetchJson("sourcing_settings", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id, payload, updated_at: new Date().toISOString() }),
    });
    return;
  }
  const all = { ...readLocal(), [id]: payload };
  fs.mkdirSync(path.dirname(localFile()), { recursive: true });
  fs.writeFileSync(localFile(), JSON.stringify(all, null, 2));
}

export async function loadUnderwriting(): Promise<UnderwritingAssumptions> {
  const rows = await readRecords<Partial<UnderwritingAssumptions>>(`id=eq.${UNDERWRITING_ID}`, (id) => id === UNDERWRITING_ID);
  return mergeUnderwriting(rows.get(UNDERWRITING_ID));
}

export async function saveUnderwriting(payload: UnderwritingAssumptions): Promise<void> {
  await writeRecord(UNDERWRITING_ID, payload);
}

export async function loadDeals(): Promise<Map<string, DealInputs>> {
  const rows = await readRecords<Partial<DealInputs>>(`id=like.${DEAL_PREFIX}*`, (id) => id.startsWith(DEAL_PREFIX));
  return new Map([...rows].map(([id, payload]) => [id.slice(DEAL_PREFIX.length), { ...EMPTY_DEAL, ...payload }]));
}

export async function saveDeal(farmId: string, payload: DealInputs): Promise<void> {
  await writeRecord(`${DEAL_PREFIX}${farmId}`, payload);
}
