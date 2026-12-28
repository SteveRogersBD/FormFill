-- Normalized resume storage. Each resume owns ordered section rows.
-- PDF paths point to private object storage. The parser and builder services
-- do not use these tables; the backend writes them when the user saves.
create table public.resumes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    parent_id uuid references public.resumes (id) on delete set null,
    name text not null check (char_length(name) between 1 and 120),
    is_default boolean not null default false,
    confirmed_skills text[] not null default '{}',
    pdf_path text,
    pdf_sha256 text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint resumes_parent_not_self check (parent_id is null or parent_id <> id),
    constraint resumes_default_is_base check (not is_default or parent_id is null)
);

create index resumes_owner on public.resumes (user_id, created_at desc);
create index resumes_parent on public.resumes (parent_id);
create unique index resumes_one_default_base on public.resumes (user_id)
    where is_default;

alter table public.resumes enable row level security;
revoke all on public.resumes from public, anon, authenticated;
grant select, delete on public.resumes to authenticated;
grant select, insert, update, delete on public.resumes to service_role;
create policy "Read own resumes" on public.resumes
    for select to authenticated using (user_id = (select auth.uid()));
create policy "Delete own resumes" on public.resumes
    for delete to authenticated using (user_id = (select auth.uid()));

create table public.resume_sections (
    id uuid primary key default gen_random_uuid(),
    resume_id uuid not null references public.resumes (id) on delete cascade,
    section text not null check (
        section in ('education', 'skills', 'experience', 'projects', 'achievements')
    ),
    position integer not null check (position >= 0),
    title text not null default '',
    subtitle text not null default '',
    location text not null default '',
    start_date text not null default '',
    end_date text not null default '',
    text text not null default '',
    bullets text[] not null default '{}',
    links jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint resume_sections_unique_position unique (resume_id, position)
);

alter table public.resume_sections enable row level security;
revoke all on public.resume_sections from public, anon, authenticated;
grant select, delete on public.resume_sections to authenticated;
grant select, insert, update, delete on public.resume_sections to service_role;
create policy "Read own resume sections" on public.resume_sections
    for select to authenticated using (
        exists (
            select 1 from public.resumes
            where resumes.id = resume_sections.resume_id
              and resumes.user_id = (select auth.uid())
        )
    );
create policy "Delete own resume sections" on public.resume_sections
    for delete to authenticated using (
        exists (
            select 1 from public.resumes
            where resumes.id = resume_sections.resume_id
              and resumes.user_id = (select auth.uid())
        )
    );

create function public.touch_resume_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

revoke execute on function public.touch_resume_updated_at()
    from public, anon, authenticated;
grant execute on function public.touch_resume_updated_at() to service_role;

create trigger resumes_touch_updated_at before update on public.resumes
    for each row execute function public.touch_resume_updated_at();
create trigger resume_sections_touch_updated_at before update on public.resume_sections
    for each row execute function public.touch_resume_updated_at();
