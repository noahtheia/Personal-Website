import fs from "node:fs";
import path from "node:path";
import { isProductionRuntime } from "../errors.ts";
import { supabaseConfigured, supabaseFetchJson } from "./supabase.ts";
import { DEFAULT_UPGRADE_ASSUMPTIONS, type UpgradeAssumptions } from "./upgrade.ts";

const LOCAL = path.join(process.cwd(), ".cache", "farmland", "sourcing-settings.json");

export async function loadUpgradeAssumptions(): Promise<UpgradeAssumptions> {
  if (supabaseConfigured()) {
    try {
      const rows = await supabaseFetchJson<{ payload: UpgradeAssumptions }[]>("sourcing_settings?id=eq.upgrade&select=payload");
      return { ...DEFAULT_UPGRADE_ASSUMPTIONS, ...(rows[0]?.payload ?? {}) };
    } catch {
      return DEFAULT_UPGRADE_ASSUMPTIONS;
    }
  }
  if (isProductionRuntime()) return DEFAULT_UPGRADE_ASSUMPTIONS;
  if (!fs.existsSync(LOCAL)) return DEFAULT_UPGRADE_ASSUMPTIONS;
  return { ...DEFAULT_UPGRADE_ASSUMPTIONS, ...JSON.parse(fs.readFileSync(LOCAL, "utf8")) };
}

export async function saveUpgradeAssumptions(payload: UpgradeAssumptions): Promise<void> {
  if (supabaseConfigured()) {
    await supabaseFetchJson("sourcing_settings", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id: "upgrade", payload, updated_at: new Date().toISOString() }),
    });
    return;
  }
  if (isProductionRuntime()) throw new Error("Production cannot save sourcing settings locally.");
  fs.mkdirSync(path.dirname(LOCAL), { recursive: true });
  fs.writeFileSync(LOCAL, JSON.stringify(payload, null, 2));
}
