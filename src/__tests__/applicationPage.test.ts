// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { completeJobContext, hostPermissionPattern, inferApplicationContext, isGreenhouseHost, readApplicationJob, scanActivePage } from '../applicationPage';
import { saveApplicationJobTarget, saveSavedJob, type SavedJob } from '../savedJobs';

afterEach(() => vi.unstubAllGlobals());
describe('full job context', () => {
  const scan = { fields: [], title: 'Engineer', url: 'https://jobs.example.com/job/application', jobUrl: 'https://jobs.example.com/job', platform: 'standard' as const, company: 'Example', role: 'Engineer' };
  it('loads the linked posting for an embedded Greenhouse application', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => '<div class="job__description body">Build software.</div>' });
    vi.stubGlobal('fetch', fetch);
    const url = 'https://job-boards.greenhouse.io/embed/job_app?for=example&token=123&jr_id=other';
    const job = await completeJobContext({ ...scan, platform: 'greenhouse', url, jobUrl: undefined });
    expect(job.description).toBe('Build software.');
    expect(fetch).toHaveBeenCalledWith('https://job-boards.greenhouse.io/example/jobs/123', expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  });
  it('retrieves the entire associated posting without sending cookies', async () => {
    const text = 'Full responsibilities '.repeat(1000) + 'FINAL REQUIREMENT';
    const fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => `<div data-job-description>${text}</div>` });
    vi.stubGlobal('fetch', fetch);
    expect((await completeJobContext(scan)).description).toBe(text);
    expect(fetch).toHaveBeenCalledWith(scan.jobUrl, expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  });
  it('reads structured JobPosting descriptions and explains missing context', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => '<script type="application/ld+json">{"@graph":[{"@type":"JobPosting","description":"<p>Full JD</p>"}]}</script>' }));
    expect((await completeJobContext(scan)).description).toBe('Full JD');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('blocked')));
    expect((await completeJobContext(scan)).contextWarning).toContain('The full job description was not found');
  });
  it('does not fetch unrelated origins or fetch again when context is present', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    expect((await completeJobContext({ ...scan, jobUrl: 'https://other.example.com/job' })).contextWarning).toBeTruthy();
    expect(await completeJobContext({ ...scan, description: 'Already collected' })).toMatchObject({ description: 'Already collected' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('reads a description from an accessible frame without scanning its form controls', async () => {
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ ...scan, jobUrl: undefined })
      .mockResolvedValueOnce({ ...scan, description: 'Build accessible software.' });
    vi.stubGlobal('chrome', {
      tabs: { get: vi.fn().mockResolvedValue({ url: scan.url }), sendMessage },
      scripting: { executeScript: vi.fn().mockResolvedValue([{ frameId: 0 }, { frameId: 4 }]) },
    });
    expect(await readApplicationJob(42, scan.url)).toEqual({ company: scan.company, role: scan.role, description: 'Build accessible software.' });
    expect(sendMessage.mock.calls).toEqual([
      [42, { type: 'APPLYAI_READ_JOB_PAGE' }, { frameId: 0 }],
      [42, { type: 'APPLYAI_READ_JOB_PAGE' }, { frameId: 4 }],
    ]);
  });

  it('scans frame 0 only once in scanActivePage and forwards the scout option', async () => {
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ fields: [{ id: 'f0', label: 'Email', type: 'email', required: true, options: [], selector: '' }], title: 'Apply', url: scan.url, platform: 'standard', company: 'Example', role: 'Engineer', captures: [] })
      .mockResolvedValueOnce({ fields: [{ id: 'f2', label: 'Resume', type: 'file', required: false, options: [], selector: '' }], title: 'Apply', url: scan.url, platform: 'standard', company: 'Example', role: 'Engineer', captures: [] });
    vi.stubGlobal('chrome', {
      tabs: { sendMessage },
      scripting: { executeScript: vi.fn().mockResolvedValue([{ frameId: 0 }, { frameId: 2 }]) },
      permissions: { contains: vi.fn().mockResolvedValue(true) },
    });
    const result = await scanActivePage(9, true, 'missing');
    expect('scan' in result).toBe(true);
    if ('scan' in result) expect(result.scan.fields.map((field) => field.id)).toEqual(['frame-0-f0', 'frame-2-f2']);
    expect(sendMessage.mock.calls).toEqual([
      [9, { type: 'APPLYAI_SCAN_FIELDS', capture: true, scout: 'missing' }, { frameId: 0 }],
      [9, { type: 'APPLYAI_SCAN_FIELDS', capture: true, scout: 'missing' }, { frameId: 2 }],
    ]);
  });
});

describe('hostPermissionPattern', () => {
  it('requests only the current site origin', () => {
    expect(hostPermissionPattern('https://jobs.ashbyhq.com/company/job/apply')).toBe('https://jobs.ashbyhq.com/*');
  });

  it('rejects browser-internal pages', () => {
    expect(() => hostPermissionPattern('chrome://extensions')).toThrow('Only HTTP and HTTPS pages can be scanned.');
  });
});

describe('Greenhouse application context', () => {
  it.each(['boards.greenhouse.io', 'job-boards.greenhouse.io', 'careers.boards.greenhouse.io'])('recognizes %s', (hostname) => {
    expect(isGreenhouseHost(hostname)).toBe(true);
  });

  it('extracts the role and company from a Greenhouse application title', () => {
    expect(inferApplicationContext('boards.greenhouse.io', 'Job Application for Product Designer at Northstar Studio | Greenhouse')).toEqual({
      platform: 'greenhouse',
      company: 'Northstar Studio',
      role: 'Product Designer',
    });
  });

  it('leaves the company blank when Greenhouse page context is unclear', () => {
    expect(inferApplicationContext('job-boards.greenhouse.io', 'Apply now', 'Senior Designer')).toEqual({
      platform: 'greenhouse',
      company: '',
      role: 'Senior Designer',
    });
  });

  it('keeps other forms in generic mode', () => {
    expect(inferApplicationContext('careers.example.com', 'Designer', 'Product Designer')).toEqual({
      platform: 'standard',
      company: '',
      role: 'Product Designer',
    });
  });
});

describe('saved JobRight job context', () => {
  const local = new Map<string, unknown>();
  const session = new Map<string, unknown>();
  const storageArea = (store: Map<string, unknown>) => ({
    get: async (key: string | null) => (key === null ? Object.fromEntries(store) : { [key]: store.get(key) }),
    set: async (data: Record<string, unknown>) => { for (const [key, value] of Object.entries(data)) store.set(key, structuredClone(value)); },
    remove: async (keys: string | string[]) => { for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key); },
  });
  const savedJob = (overrides: Partial<SavedJob> = {}): SavedJob => ({
    id: 'job-1',
    url: 'https://jobright.ai/jobs/info/job-1',
    source: 'jobright',
    company: 'Prophet',
    role: 'Software Engineer Intern',
    location: 'New York, NY',
    employmentType: 'Intern',
    pay: '',
    description: 'Full JobRight description',
    savedAt: Date.now(),
    ...overrides,
  });
  const application = {
    fields: [], title: 'Apply', url: 'https://jobs.ashbyhq.com/prophet/apply', platform: 'standard' as const, company: 'Prophet', role: 'Software Engineer Intern',
  };

  beforeEach(() => {
    local.clear();
    session.clear();
    vi.stubGlobal('chrome', { storage: { local: storageArea(local), session: storageArea(session) } });
  });

  it('prefers the matched JobRight posting over the page description', async () => {
    await saveSavedJob('user', savedJob());
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const result = await completeJobContext({ ...application, description: 'Page description', contextWarning: 'Old warning' }, 'user', 3);
    expect(result.description).toBe('Full JobRight description');
    expect(result.contextWarning).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the page description for another source when only the recent fallback matches', async () => {
    await saveSavedJob('user', savedJob({ savedAt: Date.now() - 1_000 }));
    const result = await completeJobContext({ ...application, company: 'Other Co', role: 'Accountant', description: 'Page description' }, 'user', 3);
    expect(result.description).toBe('Page description');
  });

  it('uses the linked posting before the recent fallback', async () => {
    await saveSavedJob('user', savedJob({ savedAt: Date.now() - 1_000 }));
    const fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => '<div data-job-description>Linked posting description</div>' });
    vi.stubGlobal('fetch', fetch);
    const result = await completeJobContext({ ...application, company: 'Other Co', role: 'Accountant', jobUrl: 'https://jobs.ashbyhq.com/prophet/posting' }, 'user', 3);
    expect(result.description).toBe('Linked posting description');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('fills a missing description from the recent saved job and keeps today\'s warning without one', async () => {
    const withoutSaved = await completeJobContext(application, 'user', 3);
    expect(withoutSaved.contextWarning).toContain('The full job description was not found');
    expect(withoutSaved.description).toBeUndefined();
    await saveSavedJob('user', savedJob());
    const withSaved = await completeJobContext(application, 'user', 3);
    expect(withSaved.description).toBe('Full JobRight description');
    expect(withSaved.contextWarning).toBeUndefined();
  });

  it('uses the saved job for the employer tab opened by Apply to this job', async () => {
    await saveSavedJob('user', savedJob({ savedAt: Date.now() - 1_000 }));
    await saveApplicationJobTarget('user', 3, 'job-1');
    const result = await completeJobContext({ ...application, company: '', role: 'Software Intern', description: 'Page description' }, 'user', 3);
    expect(result.description).toBe('Full JobRight description');
  });

  it('does not let a role-only or company-only match replace the page description', async () => {
    await saveSavedJob('user', savedJob({ savedAt: Date.now() - 1_000 }));
    const roleOnly = await completeJobContext({ ...application, company: 'Other Co', role: 'Software Engineer Intern', description: 'Page description' }, 'user', 3);
    expect(roleOnly.description).toBe('Page description');
    const companyOnly = await completeJobContext({ ...application, company: 'Prophet', role: 'Accountant', description: 'Page description' }, 'user', 3);
    expect(companyOnly.description).toBe('Page description');
    const roleOnlyWithoutText = await completeJobContext({ ...application, company: 'Other Co', role: 'Software Engineer Intern' }, 'user', 3);
    expect(roleOnlyWithoutText.description).toBe('Full JobRight description');
  });

  it('reads the saved job description in readApplicationJob when the page has none', async () => {
    await saveSavedJob('user', savedJob());
    vi.stubGlobal('chrome', {
      storage: { local: storageArea(local), session: storageArea(session) },
      tabs: {
        get: vi.fn().mockResolvedValue({ url: application.url }),
        sendMessage: vi.fn().mockResolvedValue({ ...application, fields: [] }),
      },
      scripting: { executeScript: vi.fn().mockResolvedValue([{ frameId: 0 }]) },
    });
    expect(await readApplicationJob(42, application.url, 'user')).toEqual({
      company: 'Prophet',
      role: 'Software Engineer Intern',
      description: 'Full JobRight description',
    });
  });
});
