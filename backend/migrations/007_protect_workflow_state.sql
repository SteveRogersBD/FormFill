revoke insert, update on public.workflow_sessions from authenticated;
drop policy "Create own sessions" on public.workflow_sessions;
drop policy "Update active own sessions" on public.workflow_sessions;
grant select, insert, update, delete on public.workflow_sessions to service_role;
