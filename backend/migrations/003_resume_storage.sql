insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'resumes',
    'resumes',
    false,
    10485760,
    array[
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ]
);

create policy "Read own resume files" on storage.objects
    for select to authenticated using (
        bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text
    );

create policy "Upload own resume files" on storage.objects
    for insert to authenticated with check (
        bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text
    );

create policy "Delete own resume files" on storage.objects
    for delete to authenticated using (
        bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text
    );
