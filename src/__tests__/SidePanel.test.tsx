// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../auth';
import { emptyProfile } from '../profile';
import { emptyPreferences } from '../preferences';
import { SidePanel } from '../SidePanel';

const mocks = vi.hoisted(() => ({ profile: vi.fn(), preferences: vi.fn(), plan: vi.fn(), connection: vi.fn(), debug: vi.fn(), message: vi.fn(), chat: vi.fn(), session: new Map<string, unknown>() }));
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
  vi.stubEnv('VITE_FIREBASE_APPCHECK_DEBUG', 'true');
  mocks.session.clear();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.profile.mockResolvedValue({ ...emptyProfile(), updatedAt: 1 });
  mocks.preferences.mockResolvedValue({ ...emptyPreferences(), requiresSponsorship: 'no' });
  mocks.plan.mockResolvedValue({ entries: [
    { fieldId: 'frame-0-a', value: 'Remote', status: 'ready', source: 'ON_DEVICE', evidence: ['preferences.remotePreference'], reason: 'Saved arrangement.', requiresConfirmation: false },
    { fieldId: 'frame-0-b', value: 'No', status: 'ready', source: 'saved', evidence: ['preferences.requiresSponsorship'], reason: 'Saved sponsorship answer.', requiresConfirmation: true },
  ], attempts: ['ON_DEVICE'], warnings: [] });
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
