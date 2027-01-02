-- Backtest points and resumable jobs. Schema farmland is already exposed.
-- Grants go to service_role only.

create table if not exists farmland.backtest_points (
  run_id text not null,
  method text not null,
  comp_id text not null,
  sale_date date,
  payload jsonb not null,
  primary key (run_id, method, comp_id)
);

create index if not exists farmland_backtest_points_run_idx
  on farmland.backtest_points (run_id, method);

create table if not exists farmland.backtest_jobs (
  id text primary key,
  kind text not null,
  status text not null,
  progress jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table farmland.backtest_points enable row level security;
alter table farmland.backtest_jobs enable row level security;

revoke all on farmland.backtest_points from public, anon, authenticated;
revoke all on farmland.backtest_jobs from public, anon, authenticated;
grant all on farmland.backtest_points to service_role;
grant all on farmland.backtest_jobs to service_role;
grant all on farmland.backtest_runs to service_role;
