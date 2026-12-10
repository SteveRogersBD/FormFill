create table public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    data jsonb not null default '{}'::jsonb
        check (jsonb_typeof(data) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

revoke all on public.profiles from public, anon, authenticated;
grant select, insert, update on public.profiles to authenticated;

create policy "Read own profile" on public.profiles
    for select to authenticated using ((select auth.uid()) = id);

create policy "Create own profile" on public.profiles
    for insert to authenticated with check ((select auth.uid()) = id);

create policy "Update own profile" on public.profiles
    for update to authenticated
    using ((select auth.uid()) = id)
    with check ((select auth.uid()) = id);
