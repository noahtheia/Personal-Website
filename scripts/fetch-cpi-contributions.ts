// Refresh only cpiContributions inside data/inflation.json.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { fetchBlsCuFlatIndexes } from "./bls-cu-flatfile.ts";
import { buildContributionsView, type WeightBook } from "../lib/cpi-contributions.ts";
import type { CpiContributionsBlock, IndexPoint, InflationSnapshot } from "../lib/inflation-stats.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "inflation.json");
const WEIGHTS_JSON = path.join(ROOT, "data", "cpi-relative-importance.json");
const BEA_SECTION2_XLSX =
  "https://apps.bea.gov/national/Release/XLS/Underlying/Section2All_xls.xlsx";
const UA =
  "Personal-Website-Inflation-Fetch/1.0 (+https://github.com/noahtheia/Personal-Website; contact=noahtheia@users.noreply.github.com)";

const CPI_COMPONENT_SERIES = {
  headline: "CUUR0000SA0",
  energy: "CUUR0000SA0E",
  foodHome: "CUUR0000SAF11",
  foodAway: "CUUR0000SEFV",
  shelter: "CUUR0000SAH1",
  coreGoods: "CUUR0000SACL1E",
  servicesLessEnergy: "CUUR0000SASLE",
  autoInsurance: "CUUR0000SETE",
} as const;

function dedupeIndex(points: IndexPoint[]): IndexPoint[] {
  const map = new Map<string, number>();
  for (const p of points) {
    if (Number.isFinite(p.value)) map.set(p.date, Math.round(p.value * 1000) / 1000);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, value]) => ({ date, value }));
}

async function fetchComponentIndexes(): Promise<CpiContributionsBlock["indexes"]> {
  const ids = Object.values(CPI_COMPONENT_SERIES);
  const { byId } = await fetchBlsCuFlatIndexes(ids);
  const out: Partial<CpiContributionsBlock["indexes"]> = {};
  for (const [key, id] of Object.entries(CPI_COMPONENT_SERIES)) {
    out[key as keyof typeof CPI_COMPONENT_SERIES] = byId.get(id)!;
  }
  return out as CpiContributionsBlock["indexes"];
}

async function fetchPce(): Promise<{ headline: IndexPoint[]; core: IndexPoint[] }> {
  const res = await fetch(BEA_SECTION2_XLSX, {
    headers: { "user-agent": UA },
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`BEA ${res.status}`);
  const tmp = path.join(ROOT, ".cache", "bea-section2.xlsx");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(path.dirname(tmp), { recursive: true });
  writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  const py = path.join(ROOT, "scripts", "read-bea-pce.py");
  const run = spawnSync("python3", [py, tmp], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(run.stderr || "BEA parse failed");
  const parsed = JSON.parse(run.stdout) as { headline: IndexPoint[]; core: IndexPoint[] };
  return { headline: dedupeIndex(parsed.headline), core: dedupeIndex(parsed.core) };
}

async function main() {
  const prev = JSON.parse(readFileSync(OUT, "utf8")) as InflationSnapshot;
  const weights = JSON.parse(readFileSync(WEIGHTS_JSON, "utf8")) as WeightBook;
  const indexes = await fetchComponentIndexes();
  const pce = await fetchPce();
  const merged = { ...indexes, headlinePce: pce.headline, corePce: pce.core };
  const view = buildContributionsView(weights, merged);
  console.log(`latest=${view.latest} mean|res|=${view.meanAbsResidual.toFixed(3)} max=${view.maxAbsResidual.toFixed(3)}`);
  const block: CpiContributionsBlock = {
    source: "U.S. Bureau of Labor Statistics",
    sourceDetail:
      "Not seasonally adjusted CPI-U indexes by major component (BLS API when BLS_API_KEY is set, otherwise cu.data.0.Current / cu.data.1.AllItems flat files). Contributions use December relative-importance weights from data/cpi-relative-importance.json.",
    sourceUrl: "https://www.bls.gov/cpi/",
    retrievedAt: new Date().toISOString(),
    weightsNote: weights.note,
    indexes: merged,
  };
  writeFileSync(OUT, `${JSON.stringify({ ...prev, cpiContributions: block }, null, 2)}\n`);
  console.log(`Updated ${path.relative(ROOT, OUT)} cpiContributions`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});