import { z } from 'zod';

export const SAVED_JOB_LIMIT = 10;
export const SAVED_JOB_DESCRIPTION_LIMIT = 35_000;
export const SAVED_JOB_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const savedJobSchema = z.object({
  id: z.string().min(1),
  url: z.string(),
  source: z.literal('jobright'),
  company: z.string(),
  role: z.string(),
  location: z.string(),
  employmentType: z.string(),
  pay: z.string(),
  description: z.string(),
  savedAt: z.number(),
});
export type SavedJob = z.infer<typeof savedJobSchema>;

export type SavedJobMatch = 'url' | 'company_role' | 'role' | 'company' | 'recent' | 'chosen';
export interface ResolvedSavedJob {
  job: SavedJob;
  match: SavedJobMatch;
}
export interface SavedJobQuery {
  url?: string;
  id?: string;
  company?: string;
  role?: string;
}

const savedJobsKey = (uid: string) => `applyAiSavedJobs:${uid}`;
const jobChoicePrefix = (uid: string) => `applyAiApplicationJob:${uid}:`;
const jobChoiceKey = (uid: string, tabId: number) => `${jobChoicePrefix(uid)}${tabId}`;

function localStore() {
  return typeof chrome !== 'undefined' ? chrome.storage?.local : undefined;
}

function sessionStore() {
  return typeof chrome !== 'undefined' ? chrome.storage?.session : undefined;
}

let writes: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = writes.catch(() => undefined).then(task);
  writes = next;
  return next;
}

async function readSavedJobs(uid: string): Promise<SavedJob[]> {
  const storage = localStore();
  if (!storage || !uid) return [];
  try {
    const stored = (await storage.get(savedJobsKey(uid)))[savedJobsKey(uid)];
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((item) => {
      const parsed = savedJobSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    return [];
  }
}

export function listSavedJobs(uid: string): Promise<SavedJob[]> {
  return enqueue(() => readSavedJobs(uid));
}

export function saveSavedJob(uid: string, job: SavedJob): Promise<SavedJob[]> {
  const parsed = savedJobSchema.parse({ ...job, description: job.description.slice(0, SAVED_JOB_DESCRIPTION_LIMIT) });
  return enqueue(async () => {
    const storage = localStore();
    if (!storage) return [parsed];
    const current = await readSavedJobs(uid);
    const next = [parsed, ...current.filter((item) => item.id !== parsed.id)].slice(0, SAVED_JOB_LIMIT);
    await storage.set({ [savedJobsKey(uid)]: next });
    return next;
  });
}

export function removeSavedJob(uid: string, id: string): Promise<SavedJob[]> {
  return enqueue(async () => {
    const storage = localStore();
    const current = await readSavedJobs(uid);
    const next = current.filter((item) => item.id !== id);
    if (storage) await storage.set({ [savedJobsKey(uid)]: next });
    return next;
  });
}

export function clearSavedJobs(uid: string): Promise<void> {
  return enqueue(async () => {
    const storage = localStore();
    const session = sessionStore();
    if (session) {
      try {
        const stored = await session.get(null);
        const choiceKeys = Object.keys(stored).filter((key) => key.startsWith(jobChoicePrefix(uid)));
        if (choiceKeys.length) await session.remove(choiceKeys);
      } catch { /* Session storage may be unavailable. */ }
    }
    if (storage) await storage.remove(savedJobsKey(uid));
  });
}
