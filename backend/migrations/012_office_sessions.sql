-- Private editor drafts for the Docker document service.
-- Only the document service uses this table. It holds a Supabase user ID that
-- it checked against the access token, so browser clients get no direct access.
create table if not exists public.office_sessions (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    kind text not null default 'resume' check (kind in ('resume', 'cover_letter')),
    name text not null check (char_length(name) between 1 and 120),
    path text not null,
    revision text not null,
    profile jsonb not null default '{}'::jsonb check (jsonb_typeof(profile) = 'object'),
    source_version_id uuid,
    editor_key text,
    loaded_revision text,
    undo jsonb not null default '[]'::jsonb check (jsonb_typeof(undo) = 'array'),
    expires_at timestamptz not null default (now() + interval '7 days'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists office_sessions_owner on public.office_sessions (user_id, expires_at);
create index if not exists office_sessions_expiry on public.office_sessions (expires_at);

alter table public.office_sessions enable row level security;

revoke all on public.office_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.office_sessions to service_role;

-- Replacing a saved version needs a changing value for the optimistic lock.
-- The backend leaves the default here; the document service sets it on replace.
alter table public.document_versions
    add column if not exists updated_at timestamptz not null default now();

-- The document service deletes expired drafts itself. It keeps the files in
-- Storage under <user>/drafts/<session>/ and removes them with the row.
