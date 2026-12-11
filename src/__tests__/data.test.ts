import { expect, it, vi } from 'vitest';
import { loadPreferences, loadProfile, savePreferences } from '../data';
import { preferencesSchema } from '../preferences';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../auth', () => ({ apiRequest: request }));

it('keeps profile and standing answers in the same account without overwriting either', async () => {
  const preferences = preferencesSchema.parse({ willingToRelocateUS: 'yes', eeoOptIn: false });
  request.mockResolvedValue({ data: { fullName: 'Riley Example', preferences }, updated_at: '2026-01-01' });
  expect((await loadProfile('owner'))?.fullName).toBe('Riley Example');
  expect(await loadPreferences('owner')).toEqual(preferences);
  await savePreferences(preferences, 'owner');
  expect(request).toHaveBeenLastCalledWith('users/me', 'PATCH', { preferences: expect.objectContaining({ ...preferences, updatedAt: expect.any(Number) }) }, 'owner');
});
