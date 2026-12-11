import { expect, it, vi } from 'vitest';
import { extractResumeWithAI } from '../ai';
import { tailorOfficeResume } from '../resumeTailoring';
import { continueWorkflow, startWorkflow } from '../workflowApi';

vi.mock('../workflowApi', async (original) => ({ ...await original<typeof import('../workflowApi')>(), continueWorkflow: vi.fn(), startWorkflow: vi.fn().mockResolvedValue({ result: { facts: [
  { field: 'fullName', value: 'Riley Example', quote: 'Riley Example' },
  { field: 'skills', value: 'Python, TypeScript', quote: 'Python, TypeScript' },
  { field: 'projects', value: 'Project Alpha', quote: 'Project Alpha' },
] } }) }));

it('converts backend extraction facts into an editable profile', async () => {
  const profile = await extractResumeWithAI('Riley Example');
  expect(profile.fullName).toBe('Riley Example');
  expect(profile.skills).toEqual(['Python', 'TypeScript']);
  expect(profile.projects).toEqual(['Project Alpha']);
  expect(profile.resumePath).toBe('');
});

it('uses the same cover letter session when the editor re-exports identical text', async () => {
  const original = { session_id: 'letter', revision: 1, result: { source_revision: 'archive-1', edits: [], notes: [] } };
  const followUp = { ...original, revision: 2, result: { ...original.result, notes: ['Shortened the opening.'] } };
  vi.mocked(continueWorkflow).mockResolvedValueOnce(original).mockResolvedValueOnce(followUp);
  const targets = [{ id: 'opening', text: 'Original opening' }];
  const job = { company: 'Example', role: 'Engineer' };
  const first = await tailorOfficeResume(targets, job, 'Write a draft', { kind: 'cover-letter', revision: 'archive-1', uid: 'owner' });
  const revised = await tailorOfficeResume(targets, job, 'Make it shorter', {
    kind: 'cover-letter', revision: 'archive-2', conversation: first.conversation, uid: 'owner',
  });
  expect(continueWorkflow).toHaveBeenLastCalledWith(original, 'Make it shorter', expect.any(Function), 'owner');
  expect(revised.explanation).toBe('Shortened the opening.');
});
