create table public.approved_application_answers (
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    scope text not null,
    question text not null,
    value jsonb not null check (jsonb_typeof(value) in ('string', 'array')),
    primary key (user_id, scope, question)
);
alter table public.approved_application_answers enable row level security;
revoke all on public.approved_application_answers from public, anon, authenticated;
grant select, insert, update, delete on public.approved_application_answers to authenticated;
create policy "Manage own approved answers" on public.approved_application_answers
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
