import { championOf, ensureV2Challenger, ensureV3Challenger, refitChallenger, revalueAll, runAndStoreBacktests } from "./engine.ts";
import { newId } from "./ids.ts";
import { loadDb, saveDb } from "./store.ts";
import { latestOpenJob, loadJob, persistBacktestRun, saveJob, type BacktestJob } from "./backtest-store.ts";

const BUDGET_MS = 20_000;

export async function startBacktestJob(kind: BacktestJob["kind"]): Promise<BacktestJob> {
  const open = await latestOpenJob();
  if (open) return advanceBacktestJob(open.id);
  const job: BacktestJob = {
    id: newId("job"),
    kind,
    status: "queued",
    progress: { done: 0, total: 1, label: "Queued", completed: [] },
    error: null,
  };
  await saveJob(job);
  return advanceBacktestJob(job.id);
}

export async function advanceBacktestJob(id: string): Promise<BacktestJob> {
  const job = await loadJob(id);
  if (!job) throw new Error("Backtest job not found");
  if (job.status === "done" || job.status === "error") return job;
  const started = Date.now();
  job.status = "running";
  job.progress.completed = job.progress.completed ?? [];
  try {
    const db = await loadDb();
    ensureV2Challenger(db);
    ensureV3Challenger(db);

    if (job.kind === "refit" && !job.progress.completed.includes("refit")) {
      job.progress.label = "Refitting challenger";
      await saveJob(job);
      const challenger = refitChallenger(db);
      const run = db.backtests.filter((item) => item.modelVersionId === challenger.id).at(-1);
      if (run) await persistBacktestRun(run);
      job.progress.completed.push("refit");
      job.progress.done = job.progress.completed.length;
      await saveDb(db);
      await saveJob(job);
      if (Date.now() - started > BUDGET_MS) return job;
    }

    const models = db.modelVersions.filter((model) => model.role !== "retired");
    job.progress.total = models.length + (job.kind === "refit" ? 1 : 0);
    for (const model of models) {
      if (job.progress.completed.includes(model.id)) continue;
      job.progress.label = `Backtesting ${model.name}`;
      await saveJob(job);
      runAndStoreBacktests(db, model);
      const run = db.backtests.filter((item) => item.modelVersionId === model.id).at(-1);
      if (run) await persistBacktestRun(run);
      job.progress.completed.push(model.id);
      job.progress.done = job.progress.completed.length;
      await saveDb(db);
      await saveJob(job);
      if (Date.now() - started > BUDGET_MS) return job;
    }

    revalueAll(db, championOf(db));
    await saveDb(db);
    job.status = "done";
    job.progress.label = "Done";
    job.progress.done = job.progress.total;
    job.error = null;
    await saveJob(job);
    return job;
  } catch (err) {
    job.status = "error";
    job.error = err instanceof Error ? err.message : "Backtest job failed";
    await saveJob(job);
    return job;
  }
}
