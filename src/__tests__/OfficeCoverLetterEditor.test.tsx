// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { expect, it, vi } from 'vitest';
import { OfficeResumeEditor } from '../OfficeResumeEditor';
import { emptyProfile } from '../profile';

const mocks = vi.hoisted(() => ({
  library: vi.fn(), session: vi.fn(), request: vi.fn(), profile: vi.fn(), tailor: vi.fn(), version: vi.fn(), attachment: vi.fn(),
}));
vi.mock('../officeApi', () => ({ officeSession: mocks.session, officeRequest: mocks.request }));
vi.mock('../resumeVersions', () => ({ loadResumeLibrary: mocks.library, loadResumeVersion: mocks.version }));
vi.mock('../data', () => ({ loadProfile: mocks.profile, getResumeAttachment: mocks.attachment }));
vi.mock('../resumeTailoring', () => ({ tailorOfficeResume: mocks.tailor }));
vi.mock('../diagnostics', () => ({ diagnostic: vi.fn() }));
vi.mock('../OfficeDocumentEditor', async () => {
  const { forwardRef, useEffect, useImperativeHandle } = await import('react');
  return {
    OfficeDocumentEditor: forwardRef<{ exportDocx(): Promise<{ url: string; editorKey: string }> }, { disabled: boolean; onReady(ready: boolean): void }>(
      ({ disabled, onReady }, ref) => {
        useImperativeHandle(ref, () => ({ exportDocx: async () => ({ url: 'https://docs.example.com/export', editorKey: 'test' }) }));
        useEffect(() => onReady(true), [onReady]);
        return <div data-testid="docx-editor" aria-disabled={disabled} />;
      },
    ),
  };
});

it.each([['resume', 'Resume'], ['cover-letter', 'Cover Letter']] as const)('saves a %s version before attaching that exact PDF', async (kind, label) => {
  vi.clearAllMocks();
  const url = 'https://jobs.example.com/engineer';
  const id = 'document-context';
  const user = 'test-user';
  const session = new Map<string, unknown>([[`applyAiResumeContext:${id}`, { id, uid: user, url, tabId: 42, createdAt: Date.now(), company: '', role: '', description: '' }]]);
  const upload = { id: 'upload', label, type: 'file', options: [], selector: '#upload', required: false };
  const sendMessage = vi.fn(async (_tabId: number, message: { type: string }) => message.type === 'APPLYAI_SCAN_FIELDS'
    ? { url, company: 'Example', role: 'Engineer', fields: [upload] }
    : { filled: 1, failed: [] });
  const version = { id: 'saved-id', name: label, pdfPath: 'saved.pdf' };
  mocks.library.mockResolvedValue({ versions: [], defaultId: '' });
  mocks.profile.mockResolvedValue(emptyProfile());
  mocks.session.mockResolvedValue({ id: 'draft-id', kind, revision: 'source', name: label });
  mocks.request.mockImplementation(async (path: string) => path.endsWith('/save') ? { id: version.id } : { revision: 'edited', targets: [] });
  mocks.version.mockResolvedValue(version);
  mocks.attachment.mockResolvedValue({ data: 'JVBERg==', name: 'saved.pdf' });
  const originalPath = location.pathname + location.search;
  history.replaceState(null, '', `?context=${id}`);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('chrome', {
    storage: { session: {
      get: async (key: string) => ({ [key]: session.get(key) }),
      set: async (values: Record<string, unknown>) => { for (const [key, value] of Object.entries(values)) session.set(key, value); },
    } },
    tabs: { get: async () => ({ url }), sendMessage },
    scripting: { executeScript: async () => [{ frameId: 0 }] },
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<OfficeResumeEditor uid={user} kind={kind} />));
    const use = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Use for this application')!;
    await act(async () => use.click());
    expect(mocks.request).toHaveBeenCalledWith('sessions/draft-id/save', expect.objectContaining({ name: label }));
    expect(mocks.attachment).toHaveBeenCalledWith(version.pdfPath);
    expect(mocks.request.mock.invocationCallOrder[1]).toBeLessThan(mocks.attachment.mock.invocationCallOrder[0]);
    expect(sendMessage).toHaveBeenCalledWith(42, expect.objectContaining({ type: 'APPLYAI_FILL_FIELDS', resume: { fieldId: upload.id, data: 'JVBERg==', name: 'saved.pdf' } }), { frameId: 0 });
    expect(session.get(`applyAiApplicationDocument:${user}:42:${kind.replace('-', '_')}`)).toMatchObject({ url, version });
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', originalPath);
    vi.unstubAllGlobals();
  }
});

it('opens an editable template despite a failed library request and runs AI only on demand', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const url = 'https://jobs.example.com/engineer';
  const id = 'cover-letter-context';
  const context = { id, uid: 'test-user', url, tabId: 42, createdAt: Date.now(), company: '', role: '', description: '' };
  const job = { company: 'Example', role: 'Engineer', description: 'Build reliable backend services.' };
  const sendMessage = vi.fn().mockResolvedValue({ url, ...job });
  const originalPath = location.pathname + location.search;
  history.replaceState(null, '', `?context=${id}`);
  vi.stubGlobal('chrome', {
    storage: { session: { get: vi.fn().mockResolvedValue({ [`applyAiResumeContext:${id}`]: context }), set: vi.fn().mockResolvedValue(undefined) } },
    tabs: { get: vi.fn().mockResolvedValue({ url }), sendMessage },
  });
  let failLibrary!: (reason: Error) => void;
  let finishAi!: (value: { explanation: string; edits: { id: string; before: string; after: string }[] }) => void;
  mocks.library.mockImplementationOnce(() => new Promise((_resolve, reject) => { failLibrary = reject; }))
    .mockResolvedValueOnce({ versions: [], defaultId: '' });
  mocks.session.mockResolvedValue({ id: 'fresh', kind: 'cover-letter', revision: 'revision', name: 'Cover letter' });
  mocks.profile.mockResolvedValue({ ...emptyProfile(), preferredName: 'Preferred' });
  mocks.request.mockResolvedValue({ revision: 'revision', targets: [{ id: 'p0', text: 'Original wording' }] });
  mocks.tailor.mockImplementationOnce(() => new Promise((resolve) => { finishAi = resolve; }));
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<OfficeResumeEditor uid="test-user" kind="cover-letter" />));
    expect(host.querySelector('[data-testid="docx-editor"]')?.getAttribute('aria-disabled')).toBe('false');
    expect(mocks.session).toHaveBeenCalledWith('sessions', expect.objectContaining({ kind: 'cover-letter', useTemplate: true }));
    expect(mocks.session.mock.calls[0][1]).not.toHaveProperty('profile');
    expect(mocks.tailor).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(host.querySelectorAll('textarea')).toHaveLength(1);

    await act(async () => failLibrary(new Error('Library temporarily unavailable')));
    const retry = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Retry library')!;
    await act(async () => retry.click());
    expect(host.textContent).not.toContain('Couldn’t load saved cover letters.');

    const prompt = host.querySelector('textarea')!;
    await act(async () => { prompt.value = 'Make the first paragraph shorter.'; Simulate.change(prompt); });
    expect(sendMessage).not.toHaveBeenCalled();
    await act(async () => Simulate.submit(host.querySelector('form')!));
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(42, { type: 'APPLYAI_READ_JOB_PAGE' }, { frameId: 0 });
    expect(mocks.tailor).toHaveBeenCalledOnce();
    expect(mocks.tailor).toHaveBeenCalledWith([{ id: 'p0', text: 'Original wording' }], job, prompt.value, expect.objectContaining({ kind: 'cover-letter', revision: 'revision' }));
    expect(host.querySelector('[data-testid="docx-editor"]')?.getAttribute('aria-disabled')).toBe('false');
    await act(async () => finishAi({ explanation: 'Shortened the paragraph.', edits: [{ id: 'p0', before: 'Original wording', after: 'Shorter wording' }] }));
    expect(host.querySelector('[aria-label="Review AI changes"]')?.textContent).toContain('Shorter wording');
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', originalPath);
    vi.unstubAllGlobals();
  }
});
