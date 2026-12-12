alter table public.application_history
    add column details jsonb
    check (details is null or jsonb_typeof(details) = 'object');

grant update (details) on public.application_history to authenticated;
