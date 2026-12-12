import type { ApplicationScan } from './applicationPage';
import type { ApplicationAnswer } from './data';
import type { DetectedField } from './fields';

export type TrackedApplication = Pick<ApplicationScan, 'url' | 'company' | 'role'> & { uid: string; tabId: number; frameIds?: number[] };
export const applicationsAnchor = '#applications';
export const applicationAnchor = (id: string) => `${applicationsAnchor}/${encodeURIComponent(id)}`;
const trackingKey = (tabId: number) => `applyAiTrackedApplication:${tabId}`;
const answersPrefix = ({ uid, tabId }: TrackedApplication) => `applyAiSubmittedAnswers:${uid}:${tabId}:`;

export function applicationAnswers(fields: DetectedField[], frameId?: number): ApplicationAnswer[] {
  return fields.filter(({ type, label }) => type !== 'password' && label.trim()).map((field) => {
    const value = field.currentValue ?? '';
    let answer: ApplicationAnswer['answer'] = value.trim() ? value : null;
    if (field.type === 'checkbox') answer = value === 'true';
    if (['checkbox-group', 'select-multiple', 'file'].includes(field.type) && value) {
      try {
        const selected: unknown = JSON.parse(value);
        if (Array.isArray(selected) && selected.every((item) => typeof item === 'string')) answer = selected;
      } catch { /* A site may expose one selected value as plain text. */ }
    }
    return { field_id: frameId === undefined ? field.id : `frame-${frameId}-${field.id}`, question: field.label, section: field.section ?? '', answer };
  });
}

export async function trackApplication(application: TrackedApplication, fields: DetectedField[]): Promise<void> {
  const frameIds = [...new Set(fields.map((field) => field.frameId ?? 0))];
  await chrome.storage.session.set({ [trackingKey(application.tabId)]: { ...application, frameIds } });
}

export async function trackedApplicationFor(tabId: number): Promise<TrackedApplication | undefined> {
  const key = trackingKey(tabId);
  return (await chrome.storage.session.get(key))[key] as TrackedApplication | undefined;
}

export async function captureSubmittedAnswers(application: TrackedApplication, frameId: number, questions: ApplicationAnswer[]): Promise<void> {
  await chrome.storage.session.set({ [answersPrefix(application) + frameId]: { url: application.url, questions } });
}

export async function submittedAnswers(application: TrackedApplication): Promise<ApplicationAnswer[]> {
  const stored = await chrome.storage.session.get(null);
  const prefix = answersPrefix(application);
  return Object.keys(stored).filter((key) => key.startsWith(prefix)).sort().flatMap((key) => {
    const frame = stored[key] as { url: string; questions: ApplicationAnswer[] };
    return frame.url === application.url ? frame.questions : [];
  });
}

export async function clearApplicationHistorySession(uid: string): Promise<void> {
  const stored = await chrome.storage.session.get(null);
  const keys = Object.keys(stored).filter((key) => key.startsWith(`applyAiSubmittedAnswers:${uid}:`)
    || (key.startsWith('applyAiTrackedApplication:') && (stored[key] as TrackedApplication | undefined)?.uid === uid));
  if (keys.length) await chrome.storage.session.remove(keys);
}
