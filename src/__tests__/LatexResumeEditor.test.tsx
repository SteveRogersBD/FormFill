// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { expect, it, vi } from 'vitest';
import { LatexResumeEditor } from '../LatexResumeEditor';
import { emptyProfile } from '../profile';

const mocks = vi.hoisted(() => ({ generate: vi.fn(), save: vi.fn(), use: vi.fn(), pdf: undefined as Uint8Array | undefined }));
vi.mock('../data', () => ({ loadProfile: async () => emptyProfile() }));
vi.mock('../resumeVersions', () => ({ loadResumeLibrary: async () => ({ versions: [], defaultId: '' }), saveResumeVersion: mocks.save }));
vi.mock('../resumeWorkspace', async (original) => ({ ...await original<typeof import('../resumeWorkspace')>(), useApplicationDocument: mocks.use }));
vi.mock('../resumeLatex', () => ({ generateLatexResume: mocks.generate }));
vi.mock('../useLatexPreview', () => ({ useLatexPreview: () => ({ current: mocks.pdf }) }));
vi.mock('../ResumePreview', () => ({ ResumePreview: () => null }));

it('loads the LaTeX editor before reading the page and tailors an existing resume with the current job and one instruction', async () => {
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
  mocks.generate.mockResolvedValue({ session: { result: { latex: 'Tailored LaTeX', notes: ['Added a supported keyword.'] } } });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LatexResumeEditor uid="user" />));
    const card = host.querySelector('.resume-ai-card')!;
    expect(card.querySelectorAll('textarea')).toHaveLength(1);
    const prompt = card.querySelector('textarea')!;
    const consent = card.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const tailor = card.querySelector('button')!;
    const source = host.querySelector<HTMLTextAreaElement>('#resume-tex')!;
    const baseResume = '\\documentclass{article}\\begin{document}Built APIs.\\end{document}';
    expect(tailor.textContent).toBe('Tailor resume');
    expect(tailor.disabled).toBe(true);
    await act(async () => {
      consent.checked = true;
      Simulate.change(consent);
    });
    expect(tailor.disabled).toBe(true);
    await act(async () => {
      source.value = baseResume;
      Simulate.change(source);
    });
    expect(tailor.disabled).toBe(false);
    await act(async () => {
      prompt.value = 'Emphasize reliability.';
      Simulate.change(prompt);
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
    await act(async () => tailor.click());
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(24, { type: 'APPLYAI_READ_JOB_PAGE' }, { frameId: 0 });
    expect(mocks.generate).toHaveBeenCalledWith({ resumeTex: baseResume, job, instruction: 'Emphasize reliability.' }, undefined, 'user');
    expect(host.querySelector<HTMLTextAreaElement>('#resume-tex')?.value).toBe('Tailored LaTeX');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('AI changes applied to the LaTeX source.');
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', originalPath);
    vi.unstubAllGlobals();
  }
});

it('saves the current LaTeX and compiled PDF before selecting its version', async () => {
  const url = 'https://jobs.example.com/dev/apply';
  const context = { id: 'resume-context', uid: 'user', tabId: 24, url, createdAt: Date.now(), company: '', role: '', description: '' };
  const version = { id: 'saved-version', name: 'My resume', pdfPath: 'saved.pdf' };
  mocks.pdf = new TextEncoder().encode('%PDF-test');
  mocks.save.mockResolvedValue(version);
  mocks.use.mockResolvedValue(true);
  const originalPath = location.pathname + location.search;
  history.replaceState(null, '', `?context=${context.id}`);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('chrome', {
    storage: { session: { get: vi.fn().mockResolvedValue({ [`applyAiResumeContext:${context.id}`]: context }), set: vi.fn().mockResolvedValue(undefined) } },
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LatexResumeEditor uid="user" />));
    await act(async () => [...host.querySelectorAll('button')].find((item) => item.textContent === 'Use for this application')!.click());
    expect(mocks.save).toHaveBeenCalledWith('user', expect.objectContaining({ name: version.name, latexSource: expect.any(String), file: expect.any(File) }));
    expect(mocks.use).toHaveBeenCalledExactlyOnceWith(context, 'resume', version);
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(mocks.use.mock.invocationCallOrder[0]);
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', originalPath);
    mocks.pdf = undefined;
    vi.unstubAllGlobals();
  }
});
