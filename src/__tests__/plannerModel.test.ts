import { expect, it, vi } from 'vitest';
import { emptyProfile } from '../profile';
import { emptyPreferences } from '../preferences';
import { planApplication } from '../plannerModel';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../auth', () => ({ apiRequest: request }));

it('uses the backend plan and checks proposed answers against the actual browser controls', async () => {
  request.mockResolvedValue({ session_id: 'plan', revision: 1, result: { notes: [], answers: [
    { field_id: 'one', value: ['iOS'], reason: '', fact_ids: ['skills'] },
    { field_id: 'two', value: 'unavailable', reason: '', fact_ids: ['skills'] },
  ] } });
  const field = { type: 'checkbox-group', options: ['iOS', 'Web'], required: true, selector: 'input' };
  const result = await planApplication({
    fields: [{ ...field, id: 'one', label: 'Tracks' }, { ...field, id: 'two', label: 'Areas' }],
    profile: emptyProfile(), preferences: emptyPreferences(), job: { company: 'Example', role: 'Engineer' }, allowCloud: true,
  });
  expect(request).toHaveBeenCalledWith('applications/analyze', 'POST', expect.objectContaining({
    questions: expect.arrayContaining([expect.objectContaining({ id: 'one', kind: 'multi_choice' })]),
  }), undefined);
  expect(result.entries.map(({ value }) => value)).toEqual(['["iOS"]', '']);
  expect(result.session?.session_id).toBe('plan');
});
