import { apiRequest } from './auth';
import { canPlan, fitsControl, needsConfirmation, savedPlan, type PlanEntry, type PlannerInput, type PlannerResult } from './planner';
import type { DetectedField } from './fields';
import { startWorkflow, workflowJob, type WorkflowSession } from './workflowApi';

export interface BackendAnswer { field_id: string; status: string; value: string | string[] | null; fact_ids: string[]; reason: string; }
export interface ApplicationResult { answers: BackendAnswer[]; notes: string[]; reply?: { text: string }; }
export type ApplicationSession = WorkflowSession<ApplicationResult>;
type EntryCallback = (entry: PlanEntry, field: DetectedField, meta: { conflict: boolean }) => void;

function answerValue(field: DetectedField, value: BackendAnswer['value']) {
  return value === null ? '' : fitsControl(field, Array.isArray(value) ? JSON.stringify(value) : value);
}

export function questionValue(field: DetectedField, value: string) {
  if (!value) return null;
  if (['checkbox-group', 'select-multiple'].includes(field.type)) return JSON.parse(value) as string[];
  return value;
}

function questionKind(field: DetectedField) {
  if (['checkbox-group', 'select-multiple'].includes(field.type)) return 'multi_choice';
  if (field.options.length) return 'choice';
  if (field.type === 'tel') return 'phone';
  return ['number', 'date', 'email', 'file'].includes(field.type) ? field.type : 'text';
}

export async function checkAIConnection(): Promise<string> {
  await apiRequest('auth/me');
  return 'Connected to the ApplyAI API.';
}

export async function planApplication(input: PlannerInput, progress?: (message: string) => void, onEntry?: EntryCallback): Promise<PlannerResult> {
  const fallback = savedPlan(input, true);
  const fields = input.fields.filter(canPlan);
  if (!input.allowCloud || !fields.length) return { entries: fallback, warnings: [], attempts: [] };
  if (fields.length > 100) return { entries: fallback, warnings: ['This page has more than 100 questions. Review the remaining fields on the page.'], attempts: [] };

  progress?.('Preparing the application plan…');
  const byId = new Map(fallback.map((entry) => [entry.fieldId, entry]));
  const questions = fields.map((field) => {
    const sensitive = needsConfirmation(field);
    return {
      id: field.id, label: field.label.slice(0, 500), kind: questionKind(field),
      description: field.description?.slice(0, 4000), section: field.section?.slice(0, 500),
      options: field.options.filter((option) => option.length <= 500).slice(0, 200),
      required: field.required, sensitive,
      current_value: sensitive && !input.preferences.eeoOptIn ? null : questionValue(field, byId.get(field.id)?.value ?? ''),
      max_length: field.maxLength && field.maxLength <= 20_000 ? field.maxLength : undefined,
    };
  });
  try {
    const session = await startWorkflow<ApplicationResult>('applications/analyze', { job: workflowJob(input.job), questions, share_sensitive: input.preferences.eeoOptIn });
    const answers = new Map(session.result.answers.map((answer) => [answer.field_id, answer]));
    const entries = input.fields.map((field) => {
      const saved = byId.get(field.id)!;
      if (saved.value || saved.status === 'manual') return saved;
      const answer = answers.get(field.id);
      const value = answer && (!saved.requiresConfirmation || input.preferences.eeoOptIn) ? answerValue(field, answer.value) : '';
      const entry: PlanEntry = value ? {
        ...saved, status: 'needs_review', source: 'IN_CLOUD', value, evidence: answer!.fact_ids,
        reason: answer!.reason || 'Suggested using your saved details and the job context.',
      } : { ...saved, reason: saved.requiresConfirmation && !input.preferences.eeoOptIn ? 'Voluntary-answer sharing is off. Complete this question yourself.' : answer?.reason || saved.reason };
      if (entry.value) onEntry?.(entry, field, { conflict: false });
      return entry;
    });
    return { entries, warnings: session.result.notes, attempts: ['IN_CLOUD'], session };
  } catch (reason) {
    const warning = reason instanceof Error ? reason.message : 'The API could not prepare the plan.';
    return { entries: fallback, warnings: [warning], attempts: ['IN_CLOUD'] };
  }
}
