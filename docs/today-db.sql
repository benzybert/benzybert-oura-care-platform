-- The new system (sites/today), in its own Supabase project, never in the old platform's database.
-- Applied once, when the project exists. A row means the person finished onboarding.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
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
