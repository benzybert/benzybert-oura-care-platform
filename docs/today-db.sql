-- The new system (sites/today), in its own Supabase project, never in the old platform's database.
-- Applied once, when the project exists.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  first_name text not null check (char_length(first_name) between 1 and 60),
  birth_date date not null check (birth_date >= date '1900-01-01'),
  reasons text[] not null default '{}' check (cardinality(reasons) <= 10),
  goal text not null default '' check (char_length(goal) <= 1000),
  feeling smallint not null check (feeling between 0 and 10),
  completed_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
revoke all on public.profiles from anon;
grant select, insert, update on public.profiles to authenticated;

create policy "own profile: read" on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
create policy "own profile: insert" on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);
create policy "own profile: update" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
