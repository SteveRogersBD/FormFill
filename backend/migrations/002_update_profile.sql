create function public.update_my_profile(changes jsonb)
returns public.profiles
language sql
security invoker
set search_path = ''
as $$
    insert into public.profiles as profile (id, data)
    values ((select auth.uid()), changes)
    on conflict (id) do update
        set data = profile.data || excluded.data,
            updated_at = now()
    returning profile.*;
$$;

revoke execute on function public.update_my_profile(jsonb) from public, anon;
grant execute on function public.update_my_profile(jsonb) to authenticated;
