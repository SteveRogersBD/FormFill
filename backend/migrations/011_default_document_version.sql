create function public.set_default_document_version(owner_id uuid, version_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
    version_kind text;
begin
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 1));
    select kind into version_kind from public.document_versions
    where id = version_id and user_id = owner_id for update;
    if not found then
        return false;
    end if;

    update public.document_versions set is_default = false
    where user_id = owner_id and kind = version_kind and is_default and id <> version_id;
    update public.document_versions set is_default = true
    where user_id = owner_id and id = version_id;
    return true;
end;
$$;

revoke execute on function public.set_default_document_version(uuid, uuid)
    from public, anon, authenticated;
grant execute on function public.set_default_document_version(uuid, uuid) to service_role;
