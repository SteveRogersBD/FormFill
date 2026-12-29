// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { LatexResumeEditor } from '../LatexResumeEditor';
import { emptyProfile } from '../profile';

const mocks = vi.hoisted(() => ({
  build: vi.fn(), saveStructured: vi.fn(), library: vi.fn(), save: vi.fn(), use: vi.fn(),
  pdf: undefined as Uint8Array | undefined, preview: undefined as { source?: string; bytes?: Uint8Array } | undefined,
}));
vi.mock('../data', () => ({
  loadProfile: async () => emptyProfile(),
  resumeFileId: (path: string) => path.split('/').pop() ?? '',
}));
vi.mock('../resumeVersions', () => ({
  loadResumeLibrary: mocks.library,
  saveResumeVersion: mocks.save,
}));
vi.mock('../resumeWorkspace', async (original) => ({
  ...await original<typeof import('../resumeWorkspace')>(),
  useApplicationDocument: mocks.use,
}));
vi.mock('../resumeBuild', () => ({
  buildResumeForJob: mocks.build,
  saveStructuredResume: mocks.saveStructured,
}));
vi.mock('../useLatexPreview', () => ({
  useLatexPreview: (source: string, _enabled: boolean, provided?: { source: string; bytes: Uint8Array }) => {
    const current = provided?.source === source ? provided.bytes : mocks.pdf;
    mocks.preview = { source, bytes: current };
    return { current, bytes: current, compiling: false, error: '', recompile: vi.fn() };
  },
}));
vi.mock('../ResumePreview', () => ({ ResumePreview: () => null }));

const baseResume = '\\documentclass{article}\\begin{document}Built APIs.\\end{document}';
const tailoredLatex = '\\documentclass{article}\\begin{document}Built reliable APIs.\\end{document}';
const tailoredDocument = {
  sections: [{
    section: 'experience', title: 'Developer', subtitle: 'Example', location: 'Remote',
    start_date: '2025', end_date: 'Present', text: '', bullets: ['Built reliable APIs.'], links: [],
  }],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pdf = undefined;
  mocks.preview = undefined;
  mocks.library.mockResolvedValue({ versions: [], defaultId: '' });
});

function stubEditorChrome(context: { id: string; tabId?: number }, url: string, sendMessage = vi.fn()) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('chrome', {
    storage: { session: { get: vi.fn().mockResolvedValue({ [`applyAiResumeContext:${context.id}`]: context }), set: vi.fn().mockResolvedValue(undefined) } },
    tabs: { get: vi.fn().mockResolvedValue({ url }), sendMessage },
  });
}

function openContext(id: string, tabId = 24) {
  const url = 'https://jobs.example.com/dev/apply';
  const context = { id, uid: 'user', tabId, url, createdAt: Date.now(), company: '', role: '', description: '' };
  const originalPath = location.pathname + location.search;
  history.replaceState(null, '', `?context=${id}`);
  stubEditorChrome(context, url);
  return { context, url, originalPath };
}

it('builds a tailored resume from the existing AI action and shows the builder PDF and LaTeX', async () => {
  const { context, url, originalPath } = openContext('resume-context');
  const job = { company: 'Example', role: 'Developer', description: 'Build the product.' };
  const sendMessage = vi.fn().mockResolvedValue({ url, ...job });
  const builtPdf = new TextEncoder().encode('%PDF-built');
  stubEditorChrome(context, url, sendMessage);
  mocks.build.mockResolvedValue({ resume: tailoredDocument, latex: tailoredLatex, pdf: builtPdf, baseResumeId: 'base-resume-id' });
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
    expect(mocks.build).not.toHaveBeenCalled();
    await act(async () => tailor.click());
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(24, { type: 'APPLYAI_READ_JOB_PAGE' }, { frameId: 0 });
    expect(mocks.build).toHaveBeenCalledWith({
      resumeId: undefined,
      documentVersionId: undefined,
      job,
      instruction: 'Emphasize reliability.',
      name: 'My resume',
      text: baseResume,
      format: 'tex',
    }, 'user');
    expect(host.querySelector<HTMLTextAreaElement>('#resume-tex')?.value).toBe(tailoredLatex);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('AI built a tailored resume.');
    expect(mocks.preview).toEqual({ source: tailoredLatex, bytes: builtPdf });
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', originalPath);
    vi.unstubAllGlobals();
  }
});

it('saves the current LaTeX and compiled PDF before selecting its version', async () => {
  const { originalPath } = openContext('resume-context');
  const version = { id: 'saved-version', name: 'My resume', pdfPath: 'saved.pdf' };
  const compiledPdf = new TextEncoder().encode('%PDF-test');
  mocks.pdf = compiledPdf;
  mocks.save.mockResolvedValue(version);
  mocks.use.mockResolvedValue(true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LatexResumeEditor uid="user" />));
    await act(async () => [...host.querySelectorAll('button')].find((item) => item.textContent === 'Use for this application')!.click());
    expect(mocks.save).toHaveBeenCalledWith('user', expect.objectContaining({ name: version.name, latexSource: expect.any(String), file: expect.any(File) }));
    expect(mocks.saveStructured).not.toHaveBeenCalled();
    expect(mocks.use).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'resume-context' }), 'resume', version);
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(mocks.use.mock.invocationCallOrder[0]);
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', originalPath);
    vi.unstubAllGlobals();
  }
});

it('saves the builder PDF, its structured JSON, and then attaches it for the application', async () => {
  const { context, url, originalPath } = openContext('application-context', 42);
  const job = { company: 'Example', role: 'Developer', description: 'Build the product.' };
  stubEditorChrome(context, url, vi.fn().mockResolvedValue({ url, ...job }));
  const savedVersion = { id: 'saved-base', name: 'Base resume', latexSource: baseResume, pdfPath: 'base.pdf' };
  const version = { id: 'saved-version', name: 'Base resume', pdfPath: 'saved.pdf' };
  const builtPdf = new TextEncoder().encode('%PDF-built-for-job');
  mocks.library.mockResolvedValue({ versions: [savedVersion], defaultId: savedVersion.id });
  mocks.build.mockResolvedValue({ resume: tailoredDocument, latex: tailoredLatex, pdf: builtPdf, baseResumeId: 'base-resume-id' });
  mocks.save.mockResolvedValue(version);
  mocks.saveStructured.mockResolvedValue('structured-id');
  mocks.use.mockResolvedValue(true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LatexResumeEditor uid="user" />));
    const consent = host.querySelector<HTMLInputElement>('.resume-ai-card input[type="checkbox"]')!;
    await act(async () => {
      consent.checked = true;
      Simulate.change(consent);
    });
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.resume-ai-card button')].find((item) => item.textContent === 'Tailor resume')!.click());
    expect(mocks.build).toHaveBeenCalledWith(expect.objectContaining({
      documentVersionId: 'saved-base',
      job,
      name: 'Base resume',
      text: baseResume,
      format: 'tex',
    }), 'user');
    await act(async () => [...host.querySelectorAll('button')].find((item) => item.textContent === 'Use for this application')!.click());
    expect(mocks.save).toHaveBeenCalledWith('user', expect.objectContaining({
      name: 'Base resume',
      latexSource: tailoredLatex,
      file: expect.any(File),
    }));
    const file = mocks.save.mock.calls[0][1].file as File;
    expect(file.size).toBe(builtPdf.length);
    expect(mocks.saveStructured).toHaveBeenCalledWith('user', {
      name: 'Base resume',
      document: tailoredDocument,
      parentId: 'base-resume-id',
      documentVersionId: 'saved-version',
      pdfFileId: 'saved.pdf',
    });
    expect(mocks.use).toHaveBeenCalledWith(context, 'resume', version);
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(mocks.saveStructured.mock.invocationCallOrder[0]);
    expect(mocks.saveStructured.mock.invocationCallOrder[0]).toBeLessThan(mocks.use.mock.invocationCallOrder[0]);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('saved and attached');
  } finally {
    await act(async () => root.unmount());
    history.replaceState(null, '', originalPath);
    vi.unstubAllGlobals();
  }
});
