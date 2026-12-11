create table public.document_versions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    kind text not null check (kind in ('resume', 'cover_letter')),
    name text not null check (char_length(name) between 1 and 120),
    workflow_session_id uuid,
    revision integer not null check (revision > 0),
    document jsonb not null,
    pdf_file_id text,
    docx_file_id text,
    job jsonb not null default '{}'::jsonb,
    is_default boolean not null default false,
    created_at timestamptz not null default now()
);

create index document_versions_owner on public.document_versions (user_id, kind, created_at desc);
create unique index document_versions_default on public.document_versions (user_id, kind)
    where is_default;
alter table public.document_versions enable row level security;
revoke all on public.document_versions from public, anon, authenticated;
grant select, delete on public.document_versions to authenticated;
grant select, insert, update on public.document_versions to service_role;
create policy "Read own document versions" on public.document_versions
    for select to authenticated using (user_id = (select auth.uid()));
create policy "Delete own document versions" on public.document_versions
    for delete to authenticated using (user_id = (select auth.uid()));
