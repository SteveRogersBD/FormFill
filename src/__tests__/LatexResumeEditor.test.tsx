// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { expect, it, vi } from 'vitest';
import { LatexResumeEditor } from '../LatexResumeEditor';
import { emptyProfile } from '../profile';

const mocks = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock('../data', () => ({ loadProfile: async () => emptyProfile() }));
vi.mock('../resumeVersions', () => ({ loadResumeLibrary: async () => ({ versions: [], defaultId: '' }) }));
vi.mock('../resumeLatex', () => ({ generateLatexResume: mocks.generate }));
vi.mock('../useLatexPreview', () => ({ useLatexPreview: () => ({}) }));
vi.mock('../ResumePreview', () => ({ ResumePreview: () => null }));

it('loads the LaTeX editor before reading the page and generates with the current job and one instruction', async () => {
  const url = 'https://jobs.example.com/dev/apply';
  const context = { id: 'resume-context', uid: 'user', tabId: 24, url, createdAt: Date.now(), company: '', role: '', description: '' };
  const job = { company: 'Example', role: 'Developer', description: 'Build the product.' };
  const sendMessage = vi.fn().mockResolvedValue({ url, ...job });
  const originalPath = location.pathname + location.search;
  history.replaceState(null, '', `?context=${context.id}`);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('chrome', {
    storage: { session: { get: vi.fn().mockResolvedValue({ [`applyAiResumeContext:${context.id}`]: context }), set: vi.fn().mockResolvedValue(undefined) } },
    tabs: { get: vi.fn().mockResolvedValue({ url }), sendMessage },
  });
  mocks.generate.mockResolvedValue({ session: { result: { latex: 'Generated LaTeX' } } });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LatexResumeEditor uid="user" />));
    const card = host.querySelector('details')!;
    card.open = true;
    expect(card.querySelectorAll('textarea')).toHaveLength(1);
    const prompt = card.querySelector('textarea')!;
    const consent = card.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => {
      prompt.value = 'Emphasize reliability.';
      Simulate.change(prompt);
      consent.checked = true;
      Simulate.change(consent);
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
    await act(async () => card.querySelector('button')!.click());
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(24, { type: 'APPLYAI_READ_JOB_PAGE' }, { frameId: 0 });
    expect(mocks.generate).toHaveBeenCalledWith({ template: expect.any(String), resumeFileId: undefined, job, instruction: 'Emphasize reliability.' }, undefined, expect.any(String));
    expect(host.querySelector<HTMLTextAreaElement>('#resume-tex')?.value).toBe('Generated LaTeX');
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', originalPath);
    vi.unstubAllGlobals();
  }
});
