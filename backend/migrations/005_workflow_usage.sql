create table public.workflow_usage (
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    request_id uuid not null,
    workflow text not null check (workflow in ('resume', 'cover_letter', 'application')),
    model text not null,
    reserved_tokens integer not null check (reserved_tokens > 0),
    input_tokens integer check (input_tokens >= 0),
    output_tokens integer check (output_tokens >= 0),
    cached_tokens integer check (cached_tokens >= 0),
    cache_write_tokens integer check (cache_write_tokens >= 0),
    created_at timestamptz not null default now(),
    primary key (user_id, request_id)
);

create index workflow_usage_owner_day on public.workflow_usage (user_id, created_at);
alter table public.workflow_usage enable row level security;
revoke all on public.workflow_usage from public, anon, authenticated;
grant select, insert on public.workflow_usage to authenticated;
grant update (input_tokens, output_tokens, cached_tokens, cache_write_tokens)
    on public.workflow_usage to authenticated;

create policy "Read own usage" on public.workflow_usage
    for select to authenticated using (user_id = (select auth.uid()));

create policy "Add own usage" on public.workflow_usage
    for insert to authenticated with check (user_id = (select auth.uid()));

create policy "Update own usage" on public.workflow_usage
    for update to authenticated using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
