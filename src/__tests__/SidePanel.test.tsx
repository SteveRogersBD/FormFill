// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../auth';
import { saveApplication } from '../data';
import { emptyProfile } from '../profile';
import { emptyPreferences } from '../preferences';
import { SidePanel } from '../SidePanel';

const mocks = vi.hoisted(() => ({ profile: vi.fn(), preferences: vi.fn(), plan: vi.fn(), connection: vi.fn(), message: vi.fn(), chat: vi.fn(), session: new Map<string, unknown>() }));
vi.mock('../data', () => ({ loadProfile: mocks.profile, loadPreferences: mocks.preferences, listApplications: async () => [], getResumeAttachment: vi.fn(), saveApplication: vi.fn(), updateApplication: vi.fn() }));
vi.mock('../api', () => ({ apiOrigin: 'https://api.example.com' }));
vi.mock('../plannerModel', () => ({ planApplication: mocks.plan, checkAIConnection: mocks.connection }));
vi.mock('../questionChat', () => ({ askAboutJob: mocks.chat, seedQuestionChat: vi.fn().mockResolvedValue(undefined) }));

let root: Root;
let host: HTMLDivElement;
const application = { title: 'Engineer', role: 'Engineer', company: 'Example', description: 'Entire job description with requirements.', url: 'https://jobs.example.com/apply', platform: 'standard', fields: [
  { id: 'a', label: 'Preferred setup', type: 'choice', required: true, options: ['Remote', 'Hybrid'], selector: '', description: 'Choose your preferred arrangement.' },
  { id: 'b', label: 'Will you require sponsorship?', type: 'radio', required: true, options: ['Yes', 'No'], selector: '' },
] };
const button = (label: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === label)!;

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.session.clear();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.profile.mockResolvedValue({ ...emptyProfile(), updatedAt: 1 });
  mocks.preferences.mockResolvedValue({ ...emptyPreferences(), requiresSponsorship: 'no' });
  mocks.plan.mockResolvedValue({ entries: [
    { fieldId: 'frame-0-a', value: 'Remote', status: 'ready', source: 'IN_CLOUD', evidence: ['preferences.remotePreference'], reason: 'Saved arrangement.', requiresConfirmation: false },
    { fieldId: 'frame-0-b', value: 'No', status: 'ready', source: 'saved', evidence: ['preferences.requiresSponsorship'], reason: 'Saved sponsorship answer.', requiresConfirmation: true },
  ], attempts: ['IN_CLOUD'], warnings: [] });
  mocks.message.mockImplementation(async (_tab: number, message: { type: string }) => message.type === 'APPLYAI_SCAN_FIELDS' ? application : { filled: 1, failed: [] });
  vi.stubGlobal('chrome', {
    tabs: { query: async () => [{ id: 1, url: application.url }], get: async () => ({ url: application.url }), sendMessage: mocks.message },
    storage: { session: { get: async (key: string) => ({ [key]: mocks.session.get(key) }), set: async (data: Record<string, unknown>) => { for (const [key, value] of Object.entries(data)) mocks.session.set(key, structuredClone(value)); }, remove: async (key: string) => { mocks.session.delete(key); } } }, permissions: { contains: async () => true },
    scripting: { executeScript: async () => [{ frameId: 0 }] },
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => { root.render(<SidePanel user={{ uid: 'user' } as User} onLogout={async () => {}} />); });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('AI side panel workflow', () => {
  it('fills clear saved facts when AI extraction fails and leaves essays for review', async () => {
    const extract = vi.spyOn(await import('../applicationExtraction'), 'extractApplication')
      .mockRejectedValueOnce(new Error('Gemini unavailable'));
    const fields = [
      { id: 'email', label: 'Email address', type: 'email', options: [], selector: '#email', required: true },
      { id: 'essay', label: 'Why do you want to join?', type: 'textarea', options: [], selector: '#essay', required: true },
    ];
    mocks.profile.mockResolvedValue({ ...emptyProfile(), email: 'applicant@example.com', updatedAt: 1 });
    let filled = false;
    mocks.message.mockImplementation(async (_tab: number, message: { type: string; fields?: unknown[] }) => {
      if (message.type === 'APPLYAI_FILL_FIELD') { filled = true; return { filled: 1, failed: [], outcomes: { email: 'verified' } }; }
      if (message.type === 'APPLYAI_MARK_UNANSWERED') return { marked: true, fields: message.fields };
      return { ...application, fields: fields.map((field) => ({ ...field, currentValue: filled && field.id === 'email' ? 'applicant@example.com' : '' })) };
    });
    await act(async () => { button('Autofill').click(); await vi.dynamicImportSettled(); });
    expect(extract).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: application.url }), true, expect.any(Function));
    extract.mockRestore();
    expect(mocks.message).toHaveBeenCalledWith(1, expect.objectContaining({ type: 'APPLYAI_FILL_FIELD', fieldId: 'email', value: 'applicant@example.com' }), { frameId: 0 });
    expect(mocks.plan).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('Autofilled 1 field');
    expect(host.textContent).toContain('1 unresolved question');
  });

  it('answers a job chat question before Autofill and keeps the job for follow-ups', async () => {
    mocks.message.mockResolvedValue(application);
    const session = { session_id: 'chat', revision: 1 };
    mocks.chat.mockResolvedValue({ answer: 'The role matches my backend work.', session });
    expect(mocks.message).not.toHaveBeenCalled();
    const input = host.querySelector<HTMLTextAreaElement>('.job-chat textarea')!;
    const send = async (question: string) => {
      await act(async () => { input.value = question; Simulate.change(input); });
      await act(async () => button('Send').click());
    };
    await send('Why do you want to join?');
    expect(mocks.message).toHaveBeenCalledExactlyOnceWith(1, { type: 'APPLYAI_READ_JOB_PAGE' }, { frameId: 0 });
    expect(mocks.chat).toHaveBeenCalledWith({ company: application.company, role: application.role, description: application.description, url: application.url }, 'Why do you want to join?', undefined);
    await send('Make it shorter.');
    expect(mocks.chat.mock.calls[1][2]).toEqual(session);
    expect(mocks.message).toHaveBeenCalledOnce();
    expect(mocks.plan).not.toHaveBeenCalled();
  });

  it('copies each saved link directly from the opening panel', async () => {
    mocks.profile.mockResolvedValue({ ...emptyProfile(), github: 'github.com/example', linkedin: 'linkedin.com/in/example', portfolio: 'https://example.com/work', updatedAt: 1 });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await act(async () => root.unmount()); root = createRoot(host);
    await act(async () => root.render(<SidePanel user={{ uid: 'user' } as User} onLogout={async () => {}} />));
    for (const label of ['GitHub', 'LinkedIn', 'Portfolio']) await act(async () => button(label).click());
    expect(writeText.mock.calls.flat()).toEqual(['https://github.com/example', 'https://linkedin.com/in/example', 'https://example.com/work']);
    expect(mocks.message).not.toHaveBeenCalled();
    expect(mocks.chat).not.toHaveBeenCalled();
  });

  it('can scan without a saved resume or profile', async () => {
    mocks.profile.mockResolvedValue(null);
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => { root.render(<SidePanel user={{ uid: 'user' } as User} onLogout={async () => {}} />); });
    expect(host.textContent).toContain('scan questions without a resume');
    await act(async () => button('Autofill').click());
    expect(mocks.plan).toHaveBeenCalledWith(expect.objectContaining({ profile: emptyProfile(), allowCloud: true }), expect.any(Function));
    expect(mocks.plan.mock.calls[0][0].fields).toHaveLength(2);
  });

  it('checks the backend connection without scanning or sharing the application', async () => {
    mocks.connection.mockRejectedValueOnce(new Error('API unavailable'));
    await act(async () => button('Check API Connection').click());
    expect(host.textContent).toContain('API unavailable');
    expect(mocks.message).not.toHaveBeenCalled();
  });

});

describe('JobRight job flow', () => {
  const jobrightUrl = 'https://jobright.ai/jobs/info/6b2457f6155d4348d2e2e3fa';
  const employerUrl = 'https://jobs.ashbyhq.com/prophet/apply';
  const job = {
    id: '6b2457f6155d4348d2e2e3fa', url: jobrightUrl, source: 'jobright' as const, company: 'Prophet', role: 'Software Engineer Intern',
    location: 'New York, NY', employmentType: 'Intern', pay: '$1,610/wk', description: 'Full JobRight description', savedAt: Date.now(),
  };
  const localStore = new Map<string, unknown>();
  const sessionStore = new Map<string, unknown>();
  const storeArea = (store: Map<string, unknown>) => ({
    get: async (key: string | null) => (key === null ? Object.fromEntries(store) : { [key]: store.get(key) }),
    set: async (data: Record<string, unknown>) => { for (const [key, value] of Object.entries(data)) store.set(key, structuredClone(value)); },
    remove: async (keys: string | string[]) => { for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key); },
  });

  async function showPanel(options: {
    activeUrl: string;
    local?: Record<string, unknown>;
    session?: Record<string, unknown>;
    message?: (tabId: number, message: any, details?: any) => Promise<any>;
    contains?: (query: any) => Promise<boolean>;
    request?: (query: any) => Promise<boolean>;
    runtimeSend?: (message: any) => Promise<any>;
    executeScript?: (details: any) => Promise<any>;
  }) {
    await act(async () => root.unmount());
    localStore.clear(); sessionStore.clear();
    for (const [key, value] of Object.entries(options.local ?? {})) localStore.set(key, structuredClone(value));
    for (const [key, value] of Object.entries(options.session ?? {})) sessionStore.set(key, structuredClone(value));
    const message = vi.fn(options.message ?? (async () => undefined));
    const executeScript = vi.fn(options.executeScript ?? (async () => [{ frameId: 0 }]));
    const runtimeSend = vi.fn(options.runtimeSend ?? (async () => undefined));
    const runtimeListeners = new Set<(message: any) => void>();
    const changeListeners = new Set<(changes: Record<string, any>, area: string) => void>();
    const chromeStub = {
      tabs: {
        query: async () => [{ id: 1, url: options.activeUrl, windowId: 7 }],
        get: async (id = 1) => ({ id, url: options.activeUrl, windowId: 7 }),
        sendMessage: message,
        create: vi.fn(async (details: any) => ({ id: 22, ...details })),
        update: vi.fn(async (id: number, details: any) => ({ id, ...details })),
        onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
        onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      scripting: { executeScript },
      permissions: { contains: vi.fn(options.contains ?? (async () => true)), request: vi.fn(options.request ?? (async () => true)) },
      storage: {
        local: storeArea(localStore),
        session: storeArea(sessionStore),
        onChanged: { addListener: (fn: any) => changeListeners.add(fn), removeListener: (fn: any) => changeListeners.delete(fn) },
      },
      runtime: {
        sendMessage: runtimeSend,
        onMessage: { addListener: (fn: any) => runtimeListeners.add(fn), removeListener: (fn: any) => runtimeListeners.delete(fn) },
      },
    };
    vi.stubGlobal('chrome', chromeStub);
    root = createRoot(host);
    await act(async () => { root.render(<SidePanel user={{ uid: 'user' } as User} onLogout={async () => {}} />); });
    return { message, executeScript, runtimeSend, chrome: chromeStub, runtimeListeners, changeListeners };
  }

  it('reads and saves the JobRight job, shows the job card, and hides Autofill', async () => {
    const panel = await showPanel({ activeUrl: jobrightUrl, message: async (_tab, request) => request.type === 'APPLYAI_READ_JOBRIGHT_JOB' ? { job, applyAvailable: true } : undefined });
    await vi.waitFor(() => expect(host.textContent).toContain('Apply to this job'));
    expect(host.querySelector('[aria-label="JobRight job"]')!.textContent).toContain('Software Engineer Intern');
    expect(host.textContent).toContain('Prophet');
    expect(host.textContent).toContain('New York, NY · Intern · $1,610/wk');
    expect(host.textContent).toContain('Saved on this computer');
    expect([...host.querySelectorAll('button')].some((item) => item.textContent === 'Autofill')).toBe(false);
    expect(panel.runtimeSend).not.toHaveBeenCalled();
    expect(localStore.get('applyAiSavedJobs:user')).toEqual([job]);
  });

  it('retries the JobRight read while the page is still rendering', async () => {
    let reads = 0;
    await showPanel({ activeUrl: jobrightUrl, message: async (_tab, request) => {
      if (request.type !== 'APPLYAI_READ_JOBRIGHT_JOB') return undefined;
      reads += 1;
      return reads === 1 ? { job: null, applyAvailable: false } : { job, applyAvailable: true };
    } });
    expect(host.textContent).toContain('Reading this JobRight job');
    await vi.waitFor(() => expect(host.textContent).toContain('Apply to this job'), { timeout: 3000 });
    expect(reads).toBe(2);
  });

  it('asks for site access on the first read and then reads the job', async () => {
    let granted = false;
    const panel = await showPanel({
      activeUrl: jobrightUrl,
      contains: async (query) => (query.origins ? granted : true),
      request: async () => { granted = true; return true; },
      message: async (_tab, request) => request.type === 'APPLYAI_READ_JOBRIGHT_JOB' ? { job, applyAvailable: true } : undefined,
    });
    await vi.waitFor(() => expect(host.textContent).toContain('Read this job page'));
    expect(host.textContent).not.toContain('Apply to this job');
    await act(async () => { button('Read this job page').click(); });
    await vi.waitFor(() => expect(host.textContent).toContain('Apply to this job'));
    expect(panel.chrome.permissions.request).toHaveBeenCalledWith({ origins: ['https://jobright.ai/*'] });
  });

  it('arms the watcher before clicking Apply and follows a new employer tab', async () => {
    const order: string[] = [];
    const panel = await showPanel({
      activeUrl: jobrightUrl,
      message: async (_tab, request) => {
        if (request.type === 'APPLYAI_READ_JOBRIGHT_JOB') return { job, applyAvailable: true };
        order.push(`content:${request.type}`);
        if (request.type === 'APPLYAI_PRECLICK_JOBRIGHT_APPLY') return { found: true, label: 'APPLY NOW' };
        if (request.type === 'APPLYAI_CLICK_JOBRIGHT_APPLY') return { clicked: true };
        if (request.type === 'APPLYAI_DISARM_JOBRIGHT_APPLY') return { stopped: true };
        return undefined;
      },
      executeScript: async (details) => { if (details.world === 'MAIN') order.push('hook'); return [{ frameId: 0 }]; },
      runtimeSend: async (request) => {
        if (request.type === 'APPLYAI_ARM_APPLY_WATCH') { order.push('arm'); return { watchId: 'watch-1' }; }
        if (request.type === 'APPLYAI_CANCEL_APPLY_WATCH') { order.push('cancel'); return { cancelled: true }; }
        return undefined;
      },
    });
    await vi.waitFor(() => expect(host.textContent).toContain('Apply to this job'));
    await act(async () => { button('Apply to this job').click(); });
    await vi.waitFor(() => expect(order).toContain('content:APPLYAI_CLICK_JOBRIGHT_APPLY'));
    expect(order.indexOf('arm')).toBeLessThan(order.indexOf('hook'));
    expect(order.indexOf('hook')).toBeLessThan(order.indexOf('content:APPLYAI_CLICK_JOBRIGHT_APPLY'));
    expect(panel.runtimeSend).toHaveBeenCalledWith({ type: 'APPLYAI_ARM_APPLY_WATCH', uid: 'user', windowId: 7, tabId: 1, jobrightUrl });
    expect(panel.chrome.permissions.contains).toHaveBeenCalledWith({ permissions: ['tabs'] });
    expect(panel.executeScript).toHaveBeenCalledWith(expect.objectContaining({ world: 'MAIN', target: { tabId: 1, frameIds: [0] }, func: expect.any(Function), args: [expect.any(String), expect.any(Number), 'applyai-jobright-capture'] }));
    await act(async () => {
      const result = { watchId: 'watch-1', kind: 'newTab', tabId: 9, url: employerUrl, at: Date.now() };
      for (const listener of panel.runtimeListeners) listener({ type: 'APPLYAI_APPLY_WATCH_RESULT', result });
    });
    await vi.waitFor(() => expect(panel.chrome.tabs.update).toHaveBeenCalledWith(9, { active: true }));
    expect(panel.runtimeSend).toHaveBeenCalledWith({ type: 'APPLYAI_CANCEL_APPLY_WATCH', watchId: 'watch-1' });
    expect(panel.runtimeSend.mock.calls.filter(([request]) => request.type === 'APPLYAI_CANCEL_APPLY_WATCH')).toHaveLength(1);
    expect(sessionStore.get('applyAiApplicationJobTarget:user:9')).toEqual({ jobId: job.id, at: expect.any(Number) });
  });

  it('opens the captured employer URL in a new active tab', async () => {
    const panel = await showPanel({
      activeUrl: jobrightUrl,
      message: async (_tab, request) => {
        if (request.type === 'APPLYAI_READ_JOBRIGHT_JOB') return { job, applyAvailable: true };
        if (request.type === 'APPLYAI_PRECLICK_JOBRIGHT_APPLY') return { found: true };
        if (request.type === 'APPLYAI_CLICK_JOBRIGHT_APPLY') return { clicked: true, capturedUrl: employerUrl };
        return { stopped: true };
      },
      runtimeSend: async (request) => (request.type === 'APPLYAI_ARM_APPLY_WATCH' ? { watchId: 'watch-2' } : undefined),
    });
    await vi.waitFor(() => expect(host.textContent).toContain('Apply to this job'));
    await act(async () => { button('Apply to this job').click(); });
    await vi.waitFor(() => expect(panel.chrome.tabs.create).toHaveBeenCalledWith({ url: employerUrl, active: true }));
    expect(panel.runtimeSend).toHaveBeenCalledWith({ type: 'APPLYAI_CANCEL_APPLY_WATCH', watchId: 'watch-2' });
    expect(sessionStore.get('applyAiApplicationJobTarget:user:22')).toEqual({ jobId: job.id, at: expect.any(Number) });
  });

  it('clicks once without a watcher when the optional tabs permission is denied', async () => {
    const panel = await showPanel({
      activeUrl: jobrightUrl,
      contains: async (query) => Boolean(query.origins),
      request: async () => false,
      message: async (_tab, request) => {
        if (request.type === 'APPLYAI_READ_JOBRIGHT_JOB') return { job, applyAvailable: true };
        if (request.type === 'APPLYAI_PRECLICK_JOBRIGHT_APPLY') return { found: true };
        if (request.type === 'APPLYAI_CLICK_JOBRIGHT_APPLY') return { clicked: true };
        return { stopped: true };
      },
    });
    await vi.waitFor(() => expect(host.textContent).toContain('Apply to this job'));
    await act(async () => { button('Apply to this job').click(); });
    await vi.waitFor(() => expect(host.textContent).toContain('Click the ApplyAI toolbar icon on that tab'));
    expect(panel.chrome.permissions.request).toHaveBeenCalledWith({ permissions: ['tabs'] });
    expect(panel.runtimeSend).not.toHaveBeenCalled();
    expect(panel.message).toHaveBeenCalledWith(1, { type: 'APPLYAI_CLICK_JOBRIGHT_APPLY', channel: '' }, { frameId: 0 });
    expect(panel.executeScript).not.toHaveBeenCalled();
  });

  it('shows the saved JobRight job hint on the employer tab and lets the applicant change it', async () => {
    const second = { ...job, id: 'job-2', url: 'https://jobright.ai/jobs/info/job-2', role: 'Product Designer', company: 'Other Co' };
    const panel = await showPanel({ activeUrl: employerUrl, local: { 'applyAiSavedJobs:user': [job, second] }, session: { 'applyAiApplicationJobTarget:user:1': { jobId: job.id, at: Date.now() } } });
    await vi.waitFor(() => expect(host.textContent).toContain('Job details from JobRight: Software Engineer Intern at Prophet.'));
    expect([...host.querySelectorAll<HTMLSelectElement>('select[aria-label="Job description source"] option')].map((option) => option.textContent)).toEqual(expect.arrayContaining(['Automatic', 'Do not use a saved job']));
    await act(async () => {
      const select = host.querySelector<HTMLSelectElement>('select[aria-label="Job description source"]')!;
      select.value = 'none';
      Simulate.change(select);
    });
    await vi.waitFor(() => expect(host.textContent).toContain('No saved JobRight job will be used on this page.'));
    expect(sessionStore.get('applyAiApplicationJob:user:1')).toEqual({ url: employerUrl, jobId: null });
    await act(async () => {
      const select = host.querySelector<HTMLSelectElement>('select[aria-label="Job description source"]')!;
      select.value = 'job-2';
      Simulate.change(select);
    });
    await vi.waitFor(() => expect(host.textContent).toContain('Job details from JobRight: Product Designer at Other Co.'));
    expect(sessionStore.get('applyAiApplicationJob:user:1')).toEqual({ url: employerUrl, jobId: 'job-2' });
    expect(button('Autofill')).toBeTruthy();
  });

  it('labels a weak saved-job match as a fallback used only without page text', async () => {
    await showPanel({ activeUrl: employerUrl, local: { 'applyAiSavedJobs:user': [job] } });
    await vi.waitFor(() => expect(host.textContent).toContain('Saved JobRight job: Software Engineer Intern at Prophet. Used only when this page has no job description.'));
    expect(host.textContent).not.toContain('Job details from JobRight:');
  });

  const submittedSession = (description: string) => {
    const scan = {
      fields: [{ id: 'frame-0-essay', frameId: 0, frameFieldId: 'essay', label: 'Why do you want to join?', type: 'textarea', required: true, options: [], selector: '[data-applyai-field="essay"]' }],
      title: 'Apply', url: employerUrl, platform: 'standard', company: 'Prophet', role: 'Software Engineer Intern', description, tabId: 1,
    };
    const workspace = { version: 2, uid: 'user', tabId: 1, scan, plan: null, values: {}, confirmed: {}, manualDone: {}, edited: [], company: 'Prophet', role: 'Software Engineer Intern', outcomes: {}, updatedAt: 1 };
    return {
      'applyAiWorkspace:user': workspace,
      'applyAiSubmittedAnswers:user:1:0': { url: employerUrl, questions: [{ field_id: 'frame-0-essay', question: 'Why do you want to join?', section: '', answer: 'Because.' }] },
    };
  };

  it('saves the job description with submitted application answers', async () => {
    await showPanel({ activeUrl: employerUrl, session: submittedSession('Full JobRight description') });
    const save = vi.mocked(saveApplication);
    save.mockResolvedValueOnce({ id: 'saved', company: 'Prophet', role: 'Software Engineer Intern', url: employerUrl, status: 'submitted' });
    await vi.waitFor(() => expect(button('I submitted this application')).toBeTruthy());
    await act(async () => { button('I submitted this application').click(); });
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0]).toBe('user');
    expect(save.mock.calls[0][1]).toMatchObject({
      url: employerUrl, status: 'submitted',
      details: { job_description: 'Full JobRight description', questions: [expect.objectContaining({ question: 'Why do you want to join?', answer: 'Because.' })] },
    });
  });

  it('caps the saved job description at 35,000 characters', async () => {
    await showPanel({ activeUrl: employerUrl, session: submittedSession('x'.repeat(40_000)) });
    const save = vi.mocked(saveApplication);
    save.mockResolvedValueOnce({ id: 'saved', company: 'Prophet', role: 'Software Engineer Intern', url: employerUrl, status: 'submitted' });
    await vi.waitFor(() => expect(button('I submitted this application')).toBeTruthy());
    await act(async () => { button('I submitted this application').click(); });
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const details = save.mock.calls[0][1].details!;
    expect(details.job_description).toBe('x'.repeat(35_000));
  });
});
