revoke insert, update on public.workflow_usage from authenticated;
revoke update (input_tokens, output_tokens, cached_tokens, cache_write_tokens)
    on public.workflow_usage from authenticated;
drop policy "Add own usage" on public.workflow_usage;
drop policy "Update own usage" on public.workflow_usage;
grant select, insert, update on public.workflow_usage to service_role;

create function public.reserve_workflow_usage(
    owner_id uuid,
    run_id uuid,
    kind text,
    model_name text,
    token_reservation integer,
    request_limit integer,
    token_limit integer
) returns text
language plpgsql
set search_path = ''
as $$
declare
    calls bigint;
    tokens bigint;
begin
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    if exists (
        select 1 from public.workflow_usage
        where user_id = owner_id and request_id = run_id
    ) then
        return 'duplicate';
    end if;

    select count(*), coalesce(sum(
        coalesce(input_tokens + output_tokens, reserved_tokens)::bigint
    ), 0)
    into calls, tokens
    from public.workflow_usage
    where user_id = owner_id and created_at >= date_trunc('day', now(), 'UTC');

    if calls >= request_limit or tokens + token_reservation > token_limit then
        return 'limited';
    end if;

    insert into public.workflow_usage (user_id, request_id, workflow, model, reserved_tokens)
    values (owner_id, run_id, kind, model_name, token_reservation);
    return 'reserved';
end;
$$;

revoke execute on function public.reserve_workflow_usage(uuid, uuid, text, text, integer, integer, integer)
    from public, anon, authenticated;
grant execute on function public.reserve_workflow_usage(uuid, uuid, text, text, integer, integer, integer)
    to service_role;
