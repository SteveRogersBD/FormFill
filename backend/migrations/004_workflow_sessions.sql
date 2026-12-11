create table public.workflow_sessions (
    id uuid primary key,
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    workflow text not null check (workflow in ('resume', 'cover_letter', 'application')),
    context jsonb not null,
    result jsonb,
    previous_result jsonb,
    previous_messages jsonb,
    messages jsonb not null default '[]'::jsonb,
    revision integer not null default 0 check (revision >= 0),
    active_request uuid,
    lease_until timestamptz,
    last_request uuid,
    expires_at timestamptz not null default (now() + interval '7 days'),
    created_at timestamptz not null default now()
);

create index workflow_sessions_owner on public.workflow_sessions (user_id, expires_at);
alter table public.workflow_sessions enable row level security;

revoke all on public.workflow_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.workflow_sessions to authenticated;

create policy "Read active own sessions" on public.workflow_sessions
    for select to authenticated
    using (user_id = (select auth.uid()) and expires_at > now());

create policy "Create own sessions" on public.workflow_sessions
    for insert to authenticated with check (user_id = (select auth.uid()));

create policy "Update active own sessions" on public.workflow_sessions
    for update to authenticated
    using (user_id = (select auth.uid()) and expires_at > now())
    with check (user_id = (select auth.uid()));

create policy "Delete own sessions" on public.workflow_sessions
    for delete to authenticated using (user_id = (select auth.uid()));
