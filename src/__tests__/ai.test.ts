import { expect, it, vi } from 'vitest';
import { extractResumeWithAI } from '../ai';

vi.mock('../workflowApi', () => ({ startWorkflow: vi.fn().mockResolvedValue({ result: { facts: [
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
