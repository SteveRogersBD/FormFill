// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { openResumeOverlay } from '../resumeOverlay';

it('switches the front editor without replacing either running document window', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test', getURL: (path: string) => `https://extension.example/${path}` } });
  try {
    openResumeOverlay('resume-context');
    const resume = document.getElementById('applyai-resume-editor')!;
    expect(resume.style.zIndex).toBe('2147483647');
    openResumeOverlay('letter-context', 'cover-letter');
    const letter = document.getElementById('applyai-cover-letter-editor')!;
    expect(letter.style.zIndex).toBe('2147483647');
    expect(resume.style.zIndex).toBe('2147483646');
    openResumeOverlay('resume-context');
    expect(document.getElementById('applyai-resume-editor')).toBe(resume);
    expect(document.getElementById('applyai-cover-letter-editor')).toBe(letter);
    expect(resume.style.zIndex).toBe('2147483647');
    expect(letter.style.zIndex).toBe('2147483646');
  } finally {
    document.getElementById('applyai-resume-editor')?.remove();
    document.getElementById('applyai-cover-letter-editor')?.remove();
    vi.unstubAllGlobals();
  }
});
