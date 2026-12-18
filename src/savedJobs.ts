import { z } from 'zod';
import { SAVED_JOB_DESCRIPTION_LIMIT } from './jobright';

export const SAVED_JOB_LIMIT = 10;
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

export type SavedJobMatch = 'url' | 'company_role' | 'role' | 'company' | 'recent' | 'chosen' | 'apply';

// Only these matches make the JobRight posting the source of truth for the job
// description. Role, company, and recent matches only fill missing text.
export function isSavedJobAuthoritative(match: SavedJobMatch): boolean {
  return match === 'chosen' || match === 'apply' || match === 'url' || match === 'company_role';
}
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
const jobTargetPrefix = (uid: string) => `applyAiApplicationJobTarget:${uid}:`;
const jobTargetKey = (uid: string, tabId: number) => `${jobTargetPrefix(uid)}${tabId}`;
export const APPLY_JOB_TARGET_TTL_MS = 2 * 60 * 60 * 1000;
interface ApplyJobTarget {
  jobId: string;
  at: number;
}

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
        const choiceKeys = Object.keys(stored).filter((key) => key.startsWith(jobChoicePrefix(uid)) || key.startsWith(jobTargetPrefix(uid)));
        if (choiceKeys.length) await session.remove(choiceKeys);
      } catch { /* Session storage may be unavailable. */ }
    }
    if (storage) await storage.remove(savedJobsKey(uid));
  });
}

function normalizedText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeCompany(value: string): string {
  return normalizedText(value).replace(/\b(inc|llc|ltd|corp|corporation|co|plc|gmbh)\b/g, ' ').replace(/\s+/g, ' ').trim();
}

function significantWords(value: string): string[] {
  return normalizedText(value).split(' ').filter((word) => word.length > 1);
}

function rolesMatch(left: string, right: string): boolean {
  const first = normalizedText(left);
  const second = normalizedText(right);
  if (!first || !second) return false;
  if (first === second) return true;
  const leftWords = significantWords(left);
  const rightWords = significantWords(right);
  const [shorter, longer] = leftWords.length <= rightWords.length ? [leftWords, rightWords] : [rightWords, leftWords];
  return shorter.length > 0 && shorter.every((word) => longer.includes(word));
}

function normalizedUrl(value: string): string {
  return value.trim().split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
}

export function matchSavedJob(query: SavedJobQuery, savedJobs: readonly SavedJob[], now = Date.now()): ResolvedSavedJob | undefined {
  const queryUrl = query.url ? normalizedUrl(query.url) : '';
  const byUrl = savedJobs.find((job) => (query.id && job.id === query.id) || (queryUrl && normalizedUrl(job.url) === queryUrl));
  if (byUrl) return { job: byUrl, match: 'url' };

  const company = normalizeCompany(query.company ?? '');
  const role = query.role ?? '';
  if (company && role) {
    const both = savedJobs.find((job) => normalizeCompany(job.company) === company && rolesMatch(job.role, role));
    if (both) return { job: both, match: 'company_role' };
  }
  if (role) {
    const byRole = savedJobs.filter((job) => rolesMatch(job.role, role));
    if (byRole.length === 1) return { job: byRole[0], match: 'role' };
  }
  if (company) {
    const byCompany = savedJobs.filter((job) => normalizeCompany(job.company) === company);
    if (byCompany.length === 1) return { job: byCompany[0], match: 'company' };
  }
  // The newest job is only a last resort so a page's own description still
  // wins when the application did not come from JobRight.
  const newest = savedJobs[0];
  if (newest && now - newest.savedAt <= SAVED_JOB_MAX_AGE_MS) return { job: newest, match: 'recent' };
  return undefined;
}

export interface JobChoice {
  url: string;
  jobId: string | null;
}

export function applySavedJob<T extends { company: string; role: string; description?: string; contextWarning?: string }>(job: T, savedJob: SavedJob): T {
  return {
    ...job,
    company: job.company || savedJob.company,
    role: job.role || savedJob.role,
    // The JobRight posting is the source of truth for its job description,
    // even when the application page contains its own text.
    description: savedJob.description || job.description,
    contextWarning: savedJob.description ? undefined : job.contextWarning,
  };
}

export async function readApplicationJobChoice(uid: string, tabId: number, url: string): Promise<JobChoice | undefined> {
  const session = sessionStore();
  if (!session || !uid) return undefined;
  try {
    const key = jobChoiceKey(uid, tabId);
    const stored = (await session.get(key))[key] as Partial<JobChoice> | undefined;
    if (!stored || typeof stored !== 'object' || stored.url !== url) return undefined;
    if (stored.jobId !== null && typeof stored.jobId !== 'string') return undefined;
    return { url: stored.url, jobId: stored.jobId };
  } catch {
    return undefined;
  }
}

export async function saveApplicationJobChoice(uid: string, tabId: number, url: string, jobId: string | null | undefined): Promise<void> {
  const session = sessionStore();
  if (!session || !uid) return;
  const key = jobChoiceKey(uid, tabId);
  if (jobId === undefined) await session.remove(key);
  else await session.set({ [key]: { url, jobId } satisfies JobChoice });
}

export async function saveApplicationJobTarget(uid: string, tabId: number, jobId: string, now = Date.now()): Promise<void> {
  const session = sessionStore();
  if (!session || !uid) return;
  await session.set({ [jobTargetKey(uid, tabId)]: { jobId, at: now } satisfies ApplyJobTarget });
}

export async function readApplicationJobTarget(uid: string, tabId: number, now = Date.now()): Promise<string | undefined> {
  const session = sessionStore();
  if (!session || !uid) return undefined;
  try {
    const key = jobTargetKey(uid, tabId);
    const stored = (await session.get(key))[key] as Partial<ApplyJobTarget> | undefined;
    if (!stored || typeof stored.jobId !== 'string' || typeof stored.at !== 'number') return undefined;
    return now - stored.at <= APPLY_JOB_TARGET_TTL_MS ? stored.jobId : undefined;
  } catch {
    return undefined;
  }
}

export async function resolveSavedJob(uid: string, query: SavedJobQuery, tabId?: number, now = Date.now()): Promise<ResolvedSavedJob | undefined> {
  if (!uid) return undefined;
  const savedJobs = await listSavedJobs(uid);
  if (!savedJobs.length) return undefined;
  if (tabId !== undefined) {
    // An explicit choice wins over the job opened by the Apply button.
    if (query.url) {
      const choice = await readApplicationJobChoice(uid, tabId, query.url);
      if (choice) {
        if (choice.jobId === null) return undefined;
        const chosen = savedJobs.find((job) => job.id === choice.jobId);
        if (chosen) return { job: chosen, match: 'chosen' };
      }
    }
    const targetId = await readApplicationJobTarget(uid, tabId, now);
    if (targetId) {
      const target = savedJobs.find((job) => job.id === targetId);
      if (target) return { job: target, match: 'apply' };
    }
  }
  return matchSavedJob(query, savedJobs, now);
}
