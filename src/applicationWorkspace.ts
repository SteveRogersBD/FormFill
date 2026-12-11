import { z } from 'zod';
import type { ApplicationScan } from './applicationPage';
import type { DetectedField } from './fields';
import { canPlan, fitsControl, type PlannerResult } from './planner';

export interface ApplicationWorkspace {
  version: 2;
  uid: string;
  tabId: number;
  scan: ApplicationScan;
  plan: PlannerResult | null;
  values: Record<string, string>;
  confirmed: Record<string, boolean>;
  manualDone: Record<string, boolean>;
  edited: string[];
  company: string;
  role: string;
  outcomes: Record<string, 'verified' | 'failed' | 'skipped'>;
  submissionRequested?: boolean;
  updatedAt: number;
}

const fieldSchema = z.object({ id: z.string(), label: z.string(), type: z.string(), required: z.boolean(), options: z.array(z.string()), selector: z.string(), frameId: z.number().optional(), frameFieldId: z.string().optional(), description: z.string().optional(), section: z.string().optional(), currentValue: z.string().optional(), maxLength: z.number().optional(), min: z.string().optional(), max: z.string().optional(), pattern: z.string().optional(), sourceIds: z.array(z.string()).optional() });
const workspaceSchema = z.object({
  version: z.literal(2), uid: z.string(), tabId: z.number(), updatedAt: z.number(),
  scan: z.object({ fields: z.array(fieldSchema).max(200), title: z.string(), url: z.string().url(), platform: z.enum(['standard', 'greenhouse']), company: z.string(), role: z.string(), description: z.string().optional(), jobUrl: z.string().optional(), contextWarning: z.string().optional(), tabId: z.number().optional(), applicationFrameOrigins: z.array(z.string()).optional() }),
  plan: z.object({ entries: z.array(z.object({ fieldId: z.string(), value: z.string(), status: z.enum(['ready', 'needs_review', 'needs_user', 'manual']), source: z.enum(['saved', 'user', 'ON_DEVICE', 'IN_CLOUD']).transform((source) => source === 'ON_DEVICE' ? 'IN_CLOUD' as const : source), evidence: z.array(z.string()), reason: z.string(), requiresConfirmation: z.boolean() })), warnings: z.array(z.string()), attempts: z.array(z.enum(['ON_DEVICE', 'IN_CLOUD'])).transform((attempts) => attempts.filter((attempt): attempt is 'IN_CLOUD' => attempt === 'IN_CLOUD')) }).nullable(),
  values: z.record(z.string(), z.string()), confirmed: z.record(z.string(), z.boolean()), manualDone: z.record(z.string(), z.boolean()), edited: z.array(z.string()), company: z.string(), role: z.string(), outcomes: z.record(z.string(), z.enum(['verified', 'failed', 'skipped'])), submissionRequested: z.boolean().optional(),
});
let writes: Promise<unknown> = Promise.resolve();

export function applicationFingerprint(application: Pick<ApplicationScan, 'fields'>) {
  return JSON.stringify(application.fields.map(({ id, label, type, required, options, description, section, maxLength, min, max, pattern }) => ({ id, label, type, required, options: ['select', 'select-one', 'select-multiple', 'radio', 'choice', 'checkbox-group'].includes(type) ? [...options].sort() : [], description: description ?? '', section: section ?? '', maxLength, min, max, pattern })));
}

export function saveWorkspace(workspace: ApplicationWorkspace): Promise<void> {
  const snapshot = workspaceSchema.parse(workspace);
  const saving = writes.catch(() => undefined).then(async () => {
    await chrome.storage.session.set({ [`applyAiWorkspace:${snapshot.uid}`]: snapshot });
  });
  writes = saving;
  return saving;
}

export async function loadWorkspace(uid: string): Promise<ApplicationWorkspace | null> {
  await writes.catch(() => undefined);
  const key = `applyAiWorkspace:${uid}`;
  const data = await chrome.storage.session.get(key);
  const parsed = workspaceSchema.safeParse(data[key]);
  if (parsed.success && parsed.data.uid === uid) return parsed.data;
  const legacy = data[key];
  if (legacy && typeof legacy === 'object' && !Array.isArray(legacy) && (legacy as Record<string, unknown>).version === 1 && (legacy as Record<string, unknown>).uid === uid) {
    const migrated: Record<string, unknown> = { ...(legacy as Record<string, unknown>), version: 2, plan: null };
    delete migrated.resumeText;
    delete migrated.resumePath;
    const compatible = workspaceSchema.safeParse(migrated);
    if (compatible.success) {
      await saveWorkspace(compatible.data);
      return compatible.data;
    }
  }
  if (data[key] !== undefined) await chrome.storage.session.remove(key);
  return null;
}

export function clearWorkspace(uid: string): Promise<void> {
  const clearing = writes.catch(() => undefined).then(async () => {
    await chrome.storage.session.remove(`applyAiWorkspace:${uid}`);
  });
  writes = clearing;
  return clearing;
}

export function applicationReadiness(scan: ApplicationScan, plan: PlannerResult | null, values: Record<string, string>, confirmed: Record<string, boolean>, manualDone: Record<string, boolean>, hasResume = false) {
  return scan.fields.map((field) => {
    const manual = !canPlan(field);
    const valid = manual
      ? Boolean(manualDone[field.id] || field.currentValue || (hasResume && field.type === 'file' && /\b(resume|cv|curriculum)\b/i.test(field.label)))
      : Boolean(fitsControl(field, values[field.id] ?? ''));
    // The applicant explicitly opted into automatic answer filling. Keep the
    // sensitive-answer generation rules in the planner, but don't block a
    // grounded saved fact or model proposal behind another checkbox.
    return { fieldId: field.id, ready: valid, blocking: field.required && !valid, status: !valid ? manual ? 'Complete on page' : 'Missing or invalid answer' : 'Prepared' };
  });
}

export function prepareFill(scan: ApplicationScan, current: ApplicationScan, plan: PlannerResult | null, values: Record<string, string>, confirmed: Record<string, boolean>) {
  const targets: { field: DetectedField; originalId: string; value: string }[] = [];
  const skipped: { fieldId: string; reason: string }[] = [];
  const readiness = applicationReadiness(scan, plan, values, confirmed, {});
  const used = new Set<string>();
  for (const field of scan.fields) {
    if (!canPlan(field) || !values[field.id]?.trim()) continue;
    if (!readiness.find((item) => item.fieldId === field.id)?.ready) {
      skipped.push({ fieldId: field.id, reason: 'The answer is invalid or its control changed.' });
      continue;
    }
    // IDs generated by a form framework may change when opening a dropdown.
    // Match a unique unchanged question within its original frame as a fallback.
    const candidates = current.fields.filter((candidate) => candidate.frameId === field.frameId && candidate.label === field.label && candidate.type === field.type && (candidate.section ?? '') === (field.section ?? '') && (candidate.description ?? '') === (field.description ?? ''));
    const target = candidates.find((candidate) => candidate.id === field.id) ?? (candidates.length === 1 ? candidates[0] : undefined);
    const value = target ? fitsControl(target, values[field.id]) : '';
    if (!target || !value || used.has(target.id)) {
      skipped.push({ fieldId: field.id, reason: 'This question changed or its current control does not accept the prepared answer. Scan it again.' });
      continue;
    }
    used.add(target.id);
    targets.push({ field: target, originalId: field.id, value });
  }
  return { targets, skipped };
}
