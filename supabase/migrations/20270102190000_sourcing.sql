-- Private farmland sourcing tables. Schema farmland is already exposed.
-- Grants go to service_role only. Do not grant anon or authenticated.

create table if not exists farmland.sourcing_opportunities (
  id text primary key,
  dedupe_key text not null,
  source_id text not null,
  source_name text not null,
  source_url text,
  original_listing_url text,
  source_urls jsonb not null default '[]'::jsonb,
  name text not null,
  sale_type text,
  listing_status text,
  triage_status text not null default 'new',
  state text,
  county text,
  township_section_range text,
  pins jsonb not null default '[]'::jsonb,
  total_acres numeric,
  tillable_acres numeric,
  tracts numeric,
  productivity_index numeric,
  asking_price_total numeric,
  price_per_acre numeric,
  auction_datetime_ct text,
  auction_date date,
  bid_deadline_ct text,
  buyer_premium_pct numeric,
  farm_lease_status text,
  seller_type text,
  agent_name text,
  agent_phone text,
  sold_price_per_acre numeric,
  notes text,
  notes_manual text,
  override_pi numeric,
  override_tillable_acres numeric,
  override_rent_per_acre numeric,
  score jsonb,
  flagged boolean not null default false,
  date_first_seen timestamptz not null default now(),
  date_last_checked timestamptz not null default now(),
  status_history jsonb not null default '[]'::jsonb,
  listing_text text,
  power jsonb,
  energy_leases jsonb not null default '[]'::jsonb,
  upgrade jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists sourcing_opportunities_county_idx on farmland.sourcing_opportunities (county);
create index if not exists sourcing_opportunities_triage_idx on farmland.sourcing_opportunities (triage_status);
create index if not exists sourcing_opportunities_flagged_idx on farmland.sourcing_opportunities (flagged);
create index if not exists sourcing_opportunities_auction_idx on farmland.sourcing_opportunities (auction_date);

create table if not exists farmland.sourcing_source_health (
  source_id text primary key,
  label text not null,
  group_name text not null,
  last_checked_at timestamptz,
  last_success_at timestamptz,
  last_status text,
  last_error text,
  last_count integer,
  cursor text,
  updated_at timestamptz not null default now()
);

create table if not exists farmland.sourcing_settings (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table farmland.comps add column if not exists energy_lease boolean;

create table if not exists farmland.sourcing_runs (
  id text primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  trigger text,
  summary jsonb not null default '{}'::jsonb
);

alter table farmland.sourcing_opportunities enable row level security;
alter table farmland.sourcing_source_health enable row level security;
alter table farmland.sourcing_settings enable row level security;
alter table farmland.sourcing_runs enable row level security;

revoke all on farmland.sourcing_opportunities from public, anon, authenticated;
revoke all on farmland.sourcing_source_health from public, anon, authenticated;
revoke all on farmland.sourcing_runs from public, anon, authenticated;

grant all on farmland.sourcing_opportunities to service_role;
grant all on farmland.sourcing_source_health to service_role;
grant all on farmland.sourcing_settings to service_role;
grant all on farmland.sourcing_runs to service_role;
revoke all on farmland.sourcing_settings from public, anon, authenticated;

comment on table farmland.sourcing_opportunities is 'Private farmland opportunities. No anon or authenticated access.';
