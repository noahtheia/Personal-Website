import { FarmlandStoreError, classifySupabaseFailure } from "./errors.ts";
import { supabaseConfigured, supabaseFetch } from "./store.ts";
import type { BacktestPoint, BacktestReport, FarmlandDb } from "./types.ts";

export type StoredBacktestRun = FarmlandDb["backtests"][number];

function stripReport(report: BacktestReport): BacktestReport {
  return { ...report, points: [] };
}

/** Snapshot keeps summary metrics and the latest run per model. Point arrays live in farmland.backtest_points. */
export function compactBacktests(db: FarmlandDb): FarmlandDb {
  const latest = new Map<string, StoredBacktestRun>();
  for (const run of db.backtests) latest.set(run.modelVersionId, run);
  return {
    ...db,
    backtests: [...latest.values()].map((run) => ({
      ...run,
      walkForward: stripReport(run.walkForward),
      leaveOneOut: stripReport(run.leaveOneOut),
    })),
  };
}

async function rest(pathname: string, init: RequestInit = {}): Promise<string> {
  const res = await supabaseFetch(pathname, init);
  const text = await res.text();
  if (!res.ok) {
    if (/backtest_points|backtest_jobs|backtest_runs/i.test(text)) {
      throw new FarmlandStoreError(
        "Supabase: backtest tables are missing. Run supabase/migrations/20270102193000_backtest_jobs.sql, then retry.",
        `${res.status} ${text.slice(0, 300)}`,
      );
    }
    throw classifySupabaseFailure(res.status, text || pathname);
  }
  return text;
}

export async function persistBacktestRun(run: StoredBacktestRun): Promise<void> {
  if (!supabaseConfigured()) return;
  await rest("backtest_runs", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      id: run.id,
      model_version_id: run.modelVersionId,
      ran_at: run.ranAt,
      walk_forward: stripReport(run.walkForward),
      leave_one_out: stripReport(run.leaveOneOut),
    }),
  });
  const rows = [
    ...run.walkForward.points.map((point) => ({ run_id: run.id, method: "walk_forward", comp_id: point.compId, sale_date: point.saleDate, payload: point })),
    ...run.leaveOneOut.points.map((point) => ({ run_id: run.id, method: "leave_one_out", comp_id: point.compId, sale_date: point.saleDate, payload: point })),
  ];
  for (let i = 0; i < rows.length; i += 400) {
    await rest("backtest_points", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(rows.slice(i, i + 400)),
    });
  }
}

export async function loadBacktestPoints(runId: string, method: "walk_forward" | "leave_one_out"): Promise<BacktestPoint[]> {
  if (!supabaseConfigured()) return [];
  const text = await rest(`backtest_points?run_id=eq.${encodeURIComponent(runId)}&method=eq.${method}&select=payload&order=sale_date.asc`);
  return (JSON.parse(text) as { payload: BacktestPoint }[]).map((row) => row.payload);
}

export async function listBacktestRuns(limit = 20): Promise<{ id: string; modelVersionId: string; ranAt: string; walkMdape: number | null; looMdape: number | null }[]> {
  if (!supabaseConfigured()) return [];
  const text = await rest(`backtest_runs?select=id,model_version_id,ran_at,walk_forward,leave_one_out&order=ran_at.desc&limit=${limit}`);
  return (JSON.parse(text) as { id: string; model_version_id: string; ran_at: string; walk_forward: BacktestReport; leave_one_out: BacktestReport }[]).map((row) => ({
    id: row.id,
    modelVersionId: row.model_version_id,
    ranAt: row.ran_at,
    walkMdape: row.walk_forward?.metrics?.mdape ?? null,
    looMdape: row.leave_one_out?.metrics?.mdape ?? null,
  }));
}

export type BacktestJob = {
  id: string;
  kind: "backtest" | "refit";
  status: "queued" | "running" | "done" | "error";
  progress: { done: number; total: number; label: string; completed?: string[] };
  error: string | null;
};

export async function saveJob(job: BacktestJob): Promise<void> {
  if (!supabaseConfigured()) {
    jobs.set(job.id, job);
    return;
  }
  await rest("backtest_jobs", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      id: job.id,
      kind: job.kind,
      status: job.status,
      progress: job.progress,
      error: job.error,
      updated_at: new Date().toISOString(),
    }),
  });
}

const jobs = new Map<string, BacktestJob>();

export async function loadJob(id: string): Promise<BacktestJob | null> {
  if (!supabaseConfigured()) return jobs.get(id) ?? null;
  const text = await rest(`backtest_jobs?id=eq.${encodeURIComponent(id)}&select=*`);
  const rows = JSON.parse(text) as { id: string; kind: BacktestJob["kind"]; status: BacktestJob["status"]; progress: BacktestJob["progress"]; error: string | null }[];
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, kind: row.kind, status: row.status, progress: row.progress, error: row.error };
}

export async function latestOpenJob(): Promise<BacktestJob | null> {
  if (!supabaseConfigured()) {
    return [...jobs.values()].find((job) => job.status === "queued" || job.status === "running") ?? null;
  }
  const text = await rest("backtest_jobs?status=in.(queued,running)&select=*&order=updated_at.desc&limit=1");
  const rows = JSON.parse(text) as { id: string; kind: BacktestJob["kind"]; status: BacktestJob["status"]; progress: BacktestJob["progress"]; error: string | null }[];
  const row = rows[0];
  return row ? { id: row.id, kind: row.kind, status: row.status, progress: row.progress, error: row.error } : null;
}
