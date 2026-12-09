// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { expect, it, vi } from 'vitest';
import { CoverLetterGenerator } from '../CoverLetterGenerator';
import { emptyProfile } from '../profile';
import type { CoverLetter } from '../coverLetter';

const mocks = vi.hoisted(() => ({ generate: vi.fn(), profile: vi.fn(), library: vi.fn() }));
vi.mock('../coverLetterAI', () => ({ generateCoverLetter: mocks.generate }));
vi.mock('../data', () => ({ loadProfile: mocks.profile }));
vi.mock('../resumeVersions', () => ({ loadResumeLibrary: mocks.library }));

it('returns a reviewed letter for the requested job while generation leaves the inputs usable', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const sampleProfile = { ...emptyProfile(), fullName: 'Example Applicant' };
  const originalJob = { company: 'Example', role: 'Engineer', description: 'The full original job description.' };
  const nextJob = { ...originalJob, description: 'A different description entered during generation.' };
  const result: CoverLetter = {
    salutation: 'Dear Hiring Team,',
    paragraphs: ['I am applying for the engineer role.', 'I built tools for a student project.'],
    closing: 'Sincerely,',
  };
  let complete!: (letter: CoverLetter) => void;
  mocks.profile.mockResolvedValue(sampleProfile);
  mocks.library.mockResolvedValue({ versions: [{ id: 'tex-1', name: 'Backend resume', latexSource: 'Built example tools.' }], defaultId: 'tex-1' });
  mocks.generate.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));

  const host = document.createElement('div');
  const root = createRoot(host);
  const openDraft = vi.fn().mockResolvedValue(undefined);
  const render = (job: typeof originalJob) => root.render(<CoverLetterGenerator uid="example-user" job={job} onJobChange={() => {}} busy={false} openDraft={openDraft} />);
  try {
    await act(async () => render(originalJob));
    await act(async () => {
      const select = host.querySelector('select')!;
      select.value = 'tex-1';
      Simulate.change(select);
      const consent = host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
      consent.checked = true;
      Simulate.change(consent);
    });
    await act(async () => Simulate.submit(host.querySelector('form')!));
    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.generate).toHaveBeenCalledWith({ profile: sampleProfile, job: originalJob, resumeText: 'Built example tools.', context: '', instruction: '' });
    expect(host.querySelector('textarea')!.disabled).toBe(false);
    await act(async () => render(nextJob));
    await act(async () => complete(result));
    expect(host.querySelector('[aria-label="Generated cover letter"]')?.textContent).toContain('I built tools');
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Generated cover letter"] button')!.click());
    expect(openDraft).toHaveBeenCalledWith(result, sampleProfile, originalJob);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
