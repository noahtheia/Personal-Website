// Refresh only cpiContributions inside data/inflation.json (few BLS API calls).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { buildContributionsView, type WeightBook } from "../lib/cpi-contributions.ts";
import type { CpiContributionsBlock, IndexPoint, InflationSnapshot } from "../lib/inflation-stats.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "inflation.json");
const WEIGHTS_JSON = path.join(ROOT, "data", "cpi-relative-importance.json");
const BEA_SECTION2_XLSX =
  "https://apps.bea.gov/national/Release/XLS/Underlying/Section2All_xls.xlsx";
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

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

function roundTo(n: number, d: number): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function dedupeIndex(points: IndexPoint[]): IndexPoint[] {
  const map = new Map<string, number>();
  for (const p of points) {
    if (Number.isFinite(p.value)) map.set(p.date, roundTo(p.value, 3));
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, value]) => ({ date, value }));
}

async function fetchBlsBatch(seriesids: string[], startYear: number, endYear: number): Promise<Map<string, IndexPoint[]>> {
  const body = { seriesid: seriesids, startyear: String(startYear), endyear: String(endYear) };
  const key = process.env.BLS_API_KEY?.trim();
  if (key) (body as Record<string, unknown>).registrationkey = key;
  const res = await fetch("https://api.bls.gov/publicAPI/v1/timeseries/data/", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": UA },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  const json = (await res.json()) as {
    status?: string;
    message?: string[];
    Results?: { series?: { seriesID: string; data?: { year: string; period: string; value: string }[] }[] };
  };
  if (json.status !== "REQUEST_SUCCEEDED") {
    throw new Error(`${json.status} ${(json.message ?? []).join(" ")}`);
  }
  const byId = new Map<string, IndexPoint[]>(seriesids.map((id) => [id, []]));
  for (const block of json.Results?.series ?? []) {
    const bucket = byId.get(block.seriesID);
    if (!bucket) continue;
    for (const row of block.data ?? []) {
      if (!/^M(0[1-9]|1[0-2])$/.test(row.period)) continue;
      const value = Number(row.value);
      if (Number.isFinite(value)) bucket.push({ date: `${row.year}-${row.period.slice(1)}`, value });
    }
  }
  for (const id of seriesids) byId.set(id, dedupeIndex(byId.get(id)!));
  return byId;
}

async function fetchComponentIndexes(): Promise<CpiContributionsBlock["indexes"]> {
  const ids = Object.values(CPI_COMPONENT_SERIES);
  const end = new Date().getUTCFullYear();
  const merged = new Map<string, IndexPoint[]>(ids.map((id) => [id, []]));
  for (let start = 2000; start <= end; start += 10) {
    const stop = Math.min(end, start + 9);
    const batch = await fetchBlsBatch(ids, start, stop);
    for (const id of ids) merged.get(id)!.push(...(batch.get(id) ?? []));
  }
  const out: Partial<CpiContributionsBlock["indexes"]> = {};
  for (const [key, id] of Object.entries(CPI_COMPONENT_SERIES)) {
    const series = dedupeIndex(merged.get(id)!);
    if (series.length < 120) throw new Error(`${id} only ${series.length} points`);
    out[key as keyof typeof CPI_COMPONENT_SERIES] = series;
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
      "Not seasonally adjusted CPI-U indexes by major component; contributions use December relative-importance weights from data/cpi-relative-importance.json.",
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