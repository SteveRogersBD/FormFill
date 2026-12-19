import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APPLY_JOB_TARGET_TTL_MS,
  applySavedJob,
  clearSavedJobs,
  isSavedJobAuthoritative,
  listSavedJobs,
  matchSavedJob,
  readApplicationJobChoice,
  readApplicationJobTarget,
  removeSavedJob,
  resolveSavedJob,
  saveApplicationJobChoice,
  saveApplicationJobTarget,
  saveSavedJob,
  SAVED_JOB_LIMIT,
  SAVED_JOB_MAX_AGE_MS,
  type SavedJob,
} from '../savedJobs';

const local = new Map<string, unknown>();
const session = new Map<string, unknown>();

function storageArea(store: Map<string, unknown>) {
  return {
    get: async (key: string | null) => (key === null ? Object.fromEntries(store) : { [key]: store.get(key) }),
    set: async (data: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(data)) store.set(key, structuredClone(value));
    },
    remove: async (keys: string | string[]) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
    },
  };
}

beforeEach(() => {
  local.clear();
  session.clear();
  vi.stubGlobal('chrome', { storage: { local: storageArea(local), session: storageArea(session) } });
});

afterEach(() => vi.unstubAllGlobals());

const day = 24 * 60 * 60 * 1000;
const savedJob = (overrides: Partial<SavedJob> = {}): SavedJob => ({
  id: 'job-1',
  url: 'https://jobright.ai/jobs/info/job-1',
  source: 'jobright',
  company: 'Prophet',
  role: 'Software Engineer Intern',
  location: 'New York, NY',
  employmentType: 'Intern',
  pay: '$1,610/wk',
  description: 'JobRight description',
  savedAt: 1_000,
  ...overrides,
});

describe('saved job storage', () => {
  it('keeps newest jobs first, replaces the same job id, and keeps at most ten jobs', async () => {
    for (let index = 1; index <= SAVED_JOB_LIMIT + 2; index += 1) {
      await saveSavedJob('user', savedJob({ id: `job-${index}`, url: `https://jobright.ai/jobs/info/job-${index}`, savedAt: index }));
    }
    const jobs = await listSavedJobs('user');
    expect(jobs).toHaveLength(SAVED_JOB_LIMIT);
    expect(jobs[0].id).toBe('job-12');
    expect(jobs.map((job) => job.id)).not.toContain('job-1');
    const updated = await saveSavedJob('user', savedJob({ id: 'job-5', url: 'https://jobright.ai/jobs/info/job-5', role: 'Updated role', savedAt: 50 }));
    expect(updated).toHaveLength(SAVED_JOB_LIMIT);
    expect(updated[0]).toMatchObject({ id: 'job-5', role: 'Updated role' });
    expect(updated.filter((job) => job.id === 'job-5')).toHaveLength(1);
  });

  it('caps a saved description at 35,000 characters', async () => {
    const jobs = await saveSavedJob('user', savedJob({ description: 'x'.repeat(40_000) }));
    expect(jobs[0].description).toHaveLength(35_000);
  });

  it('removes one saved job and clears saved jobs with per-tab choices on sign out', async () => {
    await saveSavedJob('user', savedJob());
    await saveSavedJob('user', savedJob({ id: 'job-2', url: 'https://jobright.ai/jobs/info/job-2' }));
    expect((await removeSavedJob('user', 'job-1')).map((job) => job.id)).toEqual(['job-2']);
    await saveApplicationJobChoice('user', 4, 'https://jobs.example.com/apply', 'job-2');
    await saveApplicationJobTarget('user', 4, 'job-2');
    await clearSavedJobs('user');
    expect(await listSavedJobs('user')).toEqual([]);
    expect(session.size).toBe(0);
    expect(local.size).toBe(0);
  });

  it('returns empty results when local storage is unavailable', async () => {
    vi.stubGlobal('chrome', {});
    expect(await listSavedJobs('user')).toEqual([]);
    expect(await saveSavedJob('user', savedJob())).toEqual([savedJob()]);
    expect(await removeSavedJob('user', 'job-1')).toEqual([]);
    await expect(clearSavedJobs('user')).resolves.toBeUndefined();
    expect(await resolveSavedJob('user', { url: 'https://jobs.example.com/apply', company: 'Prophet', role: 'Software Engineer Intern' })).toBeUndefined();
  });
});

describe('saved job matching', () => {
  const now = 10 * day;

  it('matches the same URL or job id first', () => {
    const older = savedJob({ id: 'job-1', url: 'https://jobright.ai/jobs/info/job-1', savedAt: now - day });
    const newer = savedJob({ id: 'job-2', url: 'https://jobright.ai/jobs/info/job-2', company: 'Other', role: 'Designer', savedAt: now });
    expect(matchSavedJob({ url: 'https://jobright.ai/jobs/info/job-1?utm=mail#top' }, [newer, older], now)).toMatchObject({ match: 'url', job: { id: 'job-1' } });
    expect(matchSavedJob({ id: 'job-1', company: 'Other', role: 'Designer' }, [newer, older], now)).toMatchObject({ match: 'url', job: { id: 'job-1' } });
  });

  it('matches a normalized company and role before role or company alone', () => {
    const first = savedJob({ id: 'job-1', company: 'Prophet', role: 'Software Engineer Intern — AI Foundry & Digital Growth', savedAt: now - day });
    const newer = savedJob({ id: 'job-2', company: 'Other Co', role: 'Software Engineer Intern', savedAt: now });
    expect(matchSavedJob({ company: 'Prophet, Inc.', role: 'Software Engineer Intern' }, [newer, first], now)).toMatchObject({ match: 'company_role', job: { id: 'job-1' } });
  });

  it('matches a unique role or company but not an ambiguous one', () => {
    const first = savedJob({ id: 'job-1', company: 'Prophet', role: 'Software Engineer Intern', savedAt: now - day });
    const second = savedJob({ id: 'job-2', company: 'Other Co', role: 'Product Designer', savedAt: now - day / 2 });
    expect(matchSavedJob({ company: 'Unknown', role: 'Product Designer' }, [second, first], now)).toMatchObject({ match: 'role', job: { id: 'job-2' } });
    expect(matchSavedJob({ company: 'Prophet LLC', role: 'Data Analyst' }, [second, first], now)).toMatchObject({ match: 'company', job: { id: 'job-1' } });
    const duplicate = savedJob({ id: 'job-3', company: 'Third Co', role: 'Software Engineer Intern', savedAt: now });
    expect(matchSavedJob({ company: 'Unknown', role: 'Software Engineer Intern' }, [duplicate, second, first], now)).toMatchObject({ match: 'recent', job: { id: 'job-3' } });
  });

  it('uses the newest saved job only as a recent fallback', () => {
    const recent = savedJob({ id: 'job-1', savedAt: now - 5 * day });
    const older = savedJob({ id: 'job-0', savedAt: now - 40 * day });
    expect(matchSavedJob({ company: 'Unknown', role: 'Accountant' }, [recent], now)).toMatchObject({ match: 'recent', job: { id: 'job-1' } });
    expect(matchSavedJob({ company: 'Unknown', role: 'Accountant' }, [older], now)).toBeUndefined();
    expect(SAVED_JOB_MAX_AGE_MS).toBe(30 * day);
  });
});

describe('saved job overrides', () => {
  const url = 'https://jobs.ashbyhq.com/example/apply';
  const now = 10 * day;

  it('uses the chosen job, honors "do not use", and ignores a choice after the tab address changes', async () => {
    await saveSavedJob('user', savedJob({ id: 'job-1', savedAt: now }));
    await saveSavedJob('user', savedJob({ id: 'job-2', url: 'https://jobright.ai/jobs/info/job-2', company: 'Other', role: 'Designer', savedAt: now }));
    await saveApplicationJobChoice('user', 7, url, 'job-1');
    expect(await readApplicationJobChoice('user', 7, url)).toEqual({ url, jobId: 'job-1' });
    expect(await resolveSavedJob('user', { url, company: 'Other', role: 'Designer' }, 7, now)).toMatchObject({ match: 'chosen', job: { id: 'job-1' } });
    expect(await readApplicationJobChoice('user', 7, 'https://jobs.ashbyhq.com/example/other')).toBeUndefined();
    expect(await resolveSavedJob('user', { url: 'https://jobs.ashbyhq.com/example/other', company: 'Other', role: 'Designer' }, 7, now)).toMatchObject({ match: 'company_role', job: { id: 'job-2' } });
    await saveApplicationJobChoice('user', 7, url, null);
    expect(await resolveSavedJob('user', { url, company: 'Other', role: 'Designer' }, 7, now)).toBeUndefined();
    await saveApplicationJobChoice('user', 7, url, 'missing-job');
    expect(await resolveSavedJob('user', { url, company: 'Other', role: 'Designer' }, 7, now)).toMatchObject({ match: 'company_role', job: { id: 'job-2' } });
    await saveApplicationJobChoice('user', 7, url, undefined);
    expect(await readApplicationJobChoice('user', 7, url)).toBeUndefined();
  });
});

describe('apply target for the employer tab', () => {
  const url = 'https://boards.greenhouse.io/prophet/jobs/1';
  const now = 10 * day;

  it('marks only explicit, URL, and company-role matches as authoritative', () => {
    expect(isSavedJobAuthoritative('chosen')).toBe(true);
    expect(isSavedJobAuthoritative('apply')).toBe(true);
    expect(isSavedJobAuthoritative('url')).toBe(true);
    expect(isSavedJobAuthoritative('company_role')).toBe(true);
    expect(isSavedJobAuthoritative('role')).toBe(false);
    expect(isSavedJobAuthoritative('company')).toBe(false);
    expect(isSavedJobAuthoritative('recent')).toBe(false);
  });

  it('keeps the job opened by Apply even when the employer page matches nothing', async () => {
    await saveSavedJob('user', savedJob({ id: 'job-1', savedAt: now }));
    await saveSavedJob('user', savedJob({ id: 'job-2', url: 'https://jobright.ai/jobs/info/job-2', company: 'Other', role: 'Designer', savedAt: now }));
    await saveApplicationJobTarget('user', 9, 'job-1', now);
    expect(await readApplicationJobTarget('user', 9, now)).toBe('job-1');
    expect(await resolveSavedJob('user', { url, company: '', role: 'Software Intern' }, 9, now)).toMatchObject({ match: 'apply', job: { id: 'job-1' } });
    expect(await readApplicationJobTarget('user', 9, now + APPLY_JOB_TARGET_TTL_MS + 1)).toBeUndefined();
    expect(await resolveSavedJob('user', { url, company: '', role: 'Accountant Intern' }, 9, now + APPLY_JOB_TARGET_TTL_MS + 1)).toMatchObject({ match: 'recent', job: { id: 'job-2' } });
  });

  it('lets an explicit choice override the apply target and falls back to automatic when that job is gone', async () => {
    await saveSavedJob('user', savedJob({ id: 'job-1', savedAt: now }));
    await saveSavedJob('user', savedJob({ id: 'job-2', url: 'https://jobright.ai/jobs/info/job-2', company: 'Other', role: 'Designer', savedAt: now }));
    await saveApplicationJobTarget('user', 9, 'job-1', now);
    await saveApplicationJobChoice('user', 9, url, 'job-2');
    expect(await resolveSavedJob('user', { url, company: '', role: '' }, 9, now)).toMatchObject({ match: 'chosen', job: { id: 'job-2' } });
    await saveApplicationJobChoice('user', 9, url, undefined);
    await removeSavedJob('user', 'job-1');
    expect(await resolveSavedJob('user', { url, company: '', role: '' }, 9, now)).toMatchObject({ match: 'recent', job: { id: 'job-2' } });
  });
});

describe('applySavedJob', () => {
  const saved = savedJob({ company: 'Prophet', role: 'Software Engineer Intern', description: 'JobRight description' });

  it('uses the saved JobRight description even when the page has its own text', () => {
    const result = applySavedJob({ company: 'Prophet', role: 'Software Engineer Intern', description: 'Page text', contextWarning: 'Missing context' }, saved);
    expect(result).toEqual({ company: 'Prophet', role: 'Software Engineer Intern', description: 'JobRight description', contextWarning: undefined });
  });

  it('fills only missing company and role fields and keeps the page description when the saved job has none', () => {
    const filled = applySavedJob({ company: '', role: '', description: '' }, saved);
    expect(filled).toMatchObject({ company: 'Prophet', role: 'Software Engineer Intern', description: 'JobRight description' });
    const page = applySavedJob({ company: 'Existing', role: 'Existing role', description: 'Page text', contextWarning: 'Keep me' }, savedJob({ description: '' }));
    expect(page).toEqual({ company: 'Existing', role: 'Existing role', description: 'Page text', contextWarning: 'Keep me' });
  });
});
