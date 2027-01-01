-- Private farmland valuation store. Lives in schema farmland, which is not
-- granted to anon or authenticated. The Next.js server uses the service role
-- and never exposes these tables through a public API.

create schema if not exists farmland;

revoke all on schema farmland from public, anon, authenticated;
grant usage on schema farmland to service_role;

create table if not exists farmland.store_snapshot (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists farmland.listings (
  id text primary key,
  source text not null,
  source_id text,
  url text unique,
  name text not null,
  county text not null,
  township text,
  acres numeric,
  tillable_acres numeric,
  pi numeric,
  csr numeric,
  sale_type text,
  seller_type text,
  seller_name text,
  auction_date date,
  auction_method text,
  asking_price_per_acre numeric,
  lease_status text,
  tile_notes text,
  crp_notes text,
  wind_notes text,
  building_notes text,
  motivation_flags text[] not null default '{}',
  land_use text,
  status text not null default 'upcoming',
  actual_sale_price_per_acre numeric,
  actual_rent_per_acre numeric,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists farmland.comps (
  id text primary key,
  source text not null,
  auction text not null,
  tract text not null,
  county text not null,
  region text,
  sale_date date not null,
  seller text,
  seller_type text,
  acres numeric,
  pi numeric,
  price_per_acre numeric not null,
  n_tracts integer,
  method text,
  land_use text,
  county_median numeric,
  url text,
  actual_rent_per_acre numeric,
  unique (source, auction, tract)
);

create table if not exists farmland.counties (
  county text primary key,
  region text,
  median_sale_price_per_acre numeric,
  usda_cash_rent_2026 numeric,
  usda_irrigated_rent_2026 numeric,
  usda_pasture_rent_2026 numeric,
  typical_pi numeric,
  drive_hours_from_chicago numeric
);

create table if not exists farmland.pi_tier_values (
  region text not null,
  tier text not null,
  value_per_acre numeric not null,
  source text not null,
  primary key (region, tier)
);

create table if not exists farmland.model_versions (
  id text primary key,
  version integer not null unique,
  name text not null,
  role text not null,
  method text not null,
  assumptions jsonb not null,
  notes text,
  created_at timestamptz not null default now(),
  promoted_at timestamptz
);

create table if not exists farmland.valuations (
  id text primary key,
  listing_id text not null references farmland.listings(id) on delete cascade,
  model_version_id text not null references farmland.model_versions(id),
  assumption_version integer not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists farmland.scrape_pages (
  id text primary key,
  source text not null,
  url text not null,
  fetched_at timestamptz not null default now(),
  status integer,
  raw_html text,
  parsed jsonb,
  error text
);

create table if not exists farmland.forward_predictions (
  id text primary key,
  listing_id text not null references farmland.listings(id) on delete cascade,
  model_version_id text not null references farmland.model_versions(id),
  predicted_at timestamptz not null default now(),
  predicted_price_per_acre numeric,
  predicted_low numeric,
  predicted_high numeric,
  predicted_rent_per_acre numeric,
  max_bid_per_acre numeric,
  actual_price_per_acre numeric,
  actual_rent_per_acre numeric,
  resolved_at timestamptz,
  pct_error numeric,
  abs_pct_error numeric,
  in_interval boolean
);

create table if not exists farmland.backtest_runs (
  id text primary key,
  model_version_id text not null references farmland.model_versions(id),
  ran_at timestamptz not null default now(),
  walk_forward jsonb not null,
  leave_one_out jsonb not null
);

create index if not exists farmland_listings_county_idx on farmland.listings (county);
create index if not exists farmland_listings_status_idx on farmland.listings (status);
create index if not exists farmland_comps_sale_date_idx on farmland.comps (sale_date);
create index if not exists farmland_comps_county_idx on farmland.comps (county);
create index if not exists farmland_valuations_listing_idx on farmland.valuations (listing_id);
create index if not exists farmland_forward_listing_idx on farmland.forward_predictions (listing_id);
create index if not exists farmland_scrape_url_idx on farmland.scrape_pages (url);

alter table farmland.store_snapshot enable row level security;
alter table farmland.listings enable row level security;
alter table farmland.comps enable row level security;
alter table farmland.counties enable row level security;
alter table farmland.pi_tier_values enable row level security;
alter table farmland.model_versions enable row level security;
alter table farmland.valuations enable row level security;
alter table farmland.scrape_pages enable row level security;
alter table farmland.forward_predictions enable row level security;
alter table farmland.backtest_runs enable row level security;

revoke all on all tables in schema farmland from public, anon, authenticated;
grant all on all tables in schema farmland to service_role;

comment on schema farmland is 'Private farmland valuation data. No anon or authenticated access.';
