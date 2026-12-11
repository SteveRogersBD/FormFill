create table public.application_history (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    company text not null,
    role text not null,
    url text not null,
    status text not null check (status in ('in_progress', 'submitted', 'interview', 'rejected', 'offer')),
    created_at timestamptz not null default now()
);
create index application_history_owner on public.application_history (user_id, created_at desc);
alter table public.application_history enable row level security;
revoke all on public.application_history from public, anon, authenticated;
grant select, insert, delete on public.application_history to authenticated;
grant update (status) on public.application_history to authenticated;
create policy "Manage own application history" on public.application_history
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
