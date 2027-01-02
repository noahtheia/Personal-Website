"use client";

import { useEffect, useState } from "react";

type Job = {
  id: string;
  status: string;
  progress: { done: number; total: number; label: string };
  error: string | null;
};

export function JobProgress({ jobId }: { jobId?: string }) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!jobId) return;
    let stop = false;
    async function tick() {
      const res = await fetch(`/api/admin/farmland/backtest-job?id=${encodeURIComponent(jobId!)}`);
      const body = await res.json() as { job?: Job; error?: string };
      if (stop) return;
      if (!res.ok || body.error) {
        setError(body.error ?? "Could not read backtest job");
        return;
      }
      setJob(body.job ?? null);
      if (body.job?.status === "done") window.location.reload();
      if (body.job?.status === "queued" || body.job?.status === "running") {
        window.setTimeout(tick, 1500);
      }
    }
    tick().catch((err: unknown) => setError(err instanceof Error ? err.message : "Backtest job failed"));
    return () => { stop = true; };
  }, [jobId]);

  if (!jobId) return null;
  if (error || job?.status === "error") {
    return <p className="rounded-sm border border-[var(--negative)] bg-[#fdecea] px-3 py-2 font-sans text-xs text-[var(--negative)]">{error ?? job?.error ?? "Backtest job failed"}</p>;
  }
  return (
    <p className="font-sans text-xs text-muted">
      Backtest job {job?.status ?? "starting"}: {job?.progress.label ?? "Queued"} ({job?.progress.done ?? 0}/{job?.progress.total ?? 1})
    </p>
  );
}
