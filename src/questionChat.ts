import { ApiError } from './api';
import { apiRequest } from './auth';
import { canPlan, fitsControl } from './planner';
import { questionValue, type ApplicationResult, type ApplicationSession } from './plannerModel';
import type { DetectedField } from './fields';
import { startWorkflow, workflowJob, type WorkflowJob } from './workflowApi';

export type JobChatExchange = { question: string; answer: string };
type SavedPlan = { url: string; id: string };
const keyFor = (uid: string, tab: number) => `applyAiChat:${uid}:${tab}`;

export async function askAboutJob(job: WorkflowJob, instruction: string, session?: ApplicationSession) {
  let next: ApplicationSession | undefined;
  if (session) {
    try {
      next = await apiRequest<ApplicationSession>(`applications/plans/${session.session_id}/chat`, 'POST', {
        expected_revision: session.revision, instruction, request_id: crypto.randomUUID(),
      });
    } catch (reason) {
      if (!(reason instanceof ApiError) || reason.status !== 404) throw reason;
    }
  }
  next ??= await startWorkflow<ApplicationResult>('applications/chat', { job: workflowJob(job), instruction });
  const answer = next.result.reply?.text?.trim();
  if (!answer) throw new Error('The job chat returned no reply. Try again.');
  return { answer, session: next };
}

export async function seedQuestionChat(uid: string, tab: number, url: string, session?: ApplicationSession) {
  const key = keyFor(uid, tab);
  if (session) await chrome.storage.session.set({ [key]: { url, id: session.session_id } satisfies SavedPlan });
  else await chrome.storage.session.remove(key);
}

async function livePlan(uid: string, tab: number, url: string) {
  const key = keyFor(uid, tab);
  const stored = (await chrome.storage.session.get(key))[key] as SavedPlan | undefined;
  if (stored?.url !== url || !stored.id) throw new Error('Press Autofill first to prepare this application conversation.');
  try { return await apiRequest<ApplicationSession>(`applications/plans/${stored.id}`, 'GET', undefined, uid); }
  catch (reason) {
    if (reason instanceof ApiError && reason.status === 404) throw new Error('This application conversation expired. Press Autofill to start it again.');
    throw reason;
  }
}

export async function changeQuestion(uid: string, tab: number, url: string, field: DetectedField, instruction: string) {
  if (!canPlan(field)) throw new Error('Complete this control directly on the application page.');
  const session = await livePlan(uid, tab, url);
  const path = `applications/plans/${session.session_id}/questions/${encodeURIComponent(field.id)}`;
  const next = await apiRequest<ApplicationSession>(`${path}/answer`, 'POST', {
    expected_revision: session.revision, instruction, request_id: crypto.randomUUID(),
  }, uid);
  const answer = next.result.answers.find((item) => item.field_id === field.id);
  const raw = answer?.value ?? '';
  const value = next.result.notes.length ? '' : fitsControl(field, Array.isArray(raw) ? JSON.stringify(raw) : raw);
  return { value, reply: next.result.notes[0] || answer?.reason || (value ? 'Updated this answer.' : 'This question needs more information.') };
}

export async function recordQuestionUndo(uid: string, tab: number, url: string, field: DetectedField, value: string) {
  const session = await livePlan(uid, tab, url);
  await apiRequest(`applications/plans/${session.session_id}/questions/${encodeURIComponent(field.id)}`, 'PATCH', {
    expected_revision: session.revision, value: questionValue(field, value), approved: Boolean(value),
  }, uid);
}
