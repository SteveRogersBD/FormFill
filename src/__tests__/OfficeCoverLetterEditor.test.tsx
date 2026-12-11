// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { expect, it, vi } from 'vitest';
import { OfficeResumeEditor } from '../OfficeResumeEditor';
import { emptyProfile } from '../profile';

const mocks = vi.hoisted(() => ({
  library: vi.fn(), session: vi.fn(), request: vi.fn(), profile: vi.fn(), tailor: vi.fn(),
}));
vi.mock('../officeApi', () => ({ officeSession: mocks.session, officeRequest: mocks.request }));
vi.mock('../resumeVersions', () => ({ loadResumeLibrary: mocks.library }));
vi.mock('../data', () => ({ loadProfile: mocks.profile }));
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
