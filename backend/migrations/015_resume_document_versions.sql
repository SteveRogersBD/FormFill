-- Link normalized resume JSON to the resume library version it came from.
-- A parsed base resume and each saved tailored resume get one row.
alter table public.resumes
    add column document_version_id uuid references public.document_versions (id) on delete set null;

create index resumes_document_version on public.resumes (document_version_id);
create unique index resumes_one_per_document_version
    on public.resumes (user_id, document_version_id)
    where document_version_id is not null;
