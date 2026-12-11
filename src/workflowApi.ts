import { ApiError } from './api';
import { apiRequest } from './auth';

export interface WorkflowSession<T> {
  session_id: string;
  revision: number;
  result: T;
}

export interface WorkflowJob { company: string; role: string; description?: string; url?: string; }

export function workflowJob(job: WorkflowJob): WorkflowJob {
  return { company: job.company.slice(0, 500), role: job.role.slice(0, 500), description: job.description?.slice(0, 35_000), url: job.url?.slice(0, 3000) };
}

export function startWorkflow<T>(path: string, input: object, uid?: string) {
  return apiRequest<WorkflowSession<T>>(path, 'POST', { ...input, session_id: crypto.randomUUID(), request_id: crypto.randomUUID() }, uid);
}

export function reviseWorkflow<T>(session: WorkflowSession<T>, instruction: string, uid?: string) {
  return apiRequest<WorkflowSession<T>>(`workflow-sessions/${session.session_id}/messages`, 'POST', {
    expected_revision: session.revision, instruction, request_id: crypto.randomUUID(),
  }, uid);
}

export async function continueWorkflow<T>(
  previous: WorkflowSession<T> | undefined, instruction: string, start: () => Promise<WorkflowSession<T>>, uid?: string,
): Promise<WorkflowSession<T>> {
  if (previous) {
    try { return await reviseWorkflow(previous, instruction, uid); }
    catch (reason) {
      if (!(reason instanceof ApiError) || reason.status !== 404) throw reason;
    }
  }
  return start();
}
