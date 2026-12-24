-- Fitcheck passport/partner backend: fresh, private preview schema.
-- Additive only (CREATE ... IF NOT EXISTS). Never run against hosted production data from this
-- repository; apply only to an authorized preview Supabase project with `supabase db push`.
--
-- Apply once as the migration owner. The application runtime only needs schema USAGE
-- and SELECT/INSERT/UPDATE/DELETE on these tables, never CREATE or a public API role.
--
-- Deliberately not the `public` schema: Supabase's PostgREST Data API only serves schemas an
-- operator explicitly adds to "Exposed schemas" (default: just public, graphql_public), so a
-- dedicated `fitcheck` schema is never reachable from the Data API. REVOKE below is defense in
-- depth, not the only control. No grants are issued to anon/authenticated/service_role.
--
-- Epoch-millisecond timestamps use double precision (exact up to 2^53, far beyond any real
-- value here), not bigint, so the Postgres driver returns them as JS numbers, not strings.

create schema if not exists fitcheck;

create table if not exists fitcheck.accounts(
  id text primary key,
  recovery text not null,
  last_login double precision not null,
  email smallint not null,
  meter text not null
);

create table if not exists fitcheck.identities(
  subject text primary key,
  kind text not null,
  account text not null references fitcheck.accounts(id) on delete cascade
);
create index if not exists identity_account on fitcheck.identities(account);

create table if not exists fitcheck.logins(
  token text primary key,
  account text not null references fitcheck.accounts(id) on delete cascade,
  expires double precision not null
);
create index if not exists login_account on fitcheck.logins(account);

create table if not exists fitcheck.profiles(
  id text primary key,
  account text not null references fitcheck.accounts(id) on delete cascade,
  name text not null,
  fit text,
  photo text,
  photo_at double precision,
  updated double precision not null
);
create index if not exists profile_owner on fitcheck.profiles(account);

create table if not exists fitcheck.charts(
  brand text not null,
  product text not null,
  payload text not null,
  primary key(brand, product)
);

create table if not exists fitcheck.scans(
  id text primary key,
  brand text not null,
  code text unique,
  expires double precision not null,
  payload text not null
);
create index if not exists scan_expires on fitcheck.scans(expires);

create table if not exists fitcheck.limits(
  bucket text primary key,
  hits integer not null,
  until_ms double precision not null
);

create table if not exists fitcheck.jobs(
  id text primary key,
  owner text not null,
  payer text not null,
  idem text not null,
  created double precision not null,
  state text not null,
  prediction text,
  unique(owner, idem)
);
create index if not exists job_meter on fitcheck.jobs(payer, created, state);

create table if not exists fitcheck.billing(
  job text primary key references fitcheck.jobs(id) on delete cascade,
  customer text not null,
  event text not null,
  first_attempt double precision,
  retry_after double precision not null default 0,
  accepted double precision
);

revoke all on schema fitcheck from public;
