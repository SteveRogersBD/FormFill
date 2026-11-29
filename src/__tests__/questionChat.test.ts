import { beforeEach, expect, it, vi } from 'vitest';
import { emptyProfile } from '../profile';
import { emptyPreferences } from '../preferences';
const mocks = vi.hoisted(() => ({ send: vi.fn(), start: vi.fn(), model: vi.fn(), storage: new Map<string, any>() }));
vi.mock('../firebase', () => ({ getFirebaseAI: async () => ({}) }));
vi.mock('firebase/ai', () => ({ getGenerativeModel: mocks.model, InferenceMode: { ONLY_IN_CLOUD: 'cloud' }, Schema: { string: () => ({}), object: (x: unknown) => x } }));
import { seedQuestionChat, changeQuestion } from '../questionChat';
const field = { id: 'city', label: 'Location', type: 'text', options: [], required: true, selector: '' };
beforeEach(() => {
  vi.clearAllMocks(); mocks.storage.clear();
  vi.stubGlobal('chrome', { storage: { session: { get: async (key: string) => ({ [key]: mocks.storage.get(key) }), set: async (value: object) => Object.entries(value).forEach(([key, data]) => mocks.storage.set(key, structuredClone(data))) } } });
  mocks.model.mockReturnValue({ startChat: mocks.start }); mocks.start.mockReturnValue({ sendMessage: mocks.send });
});
it('shares the initial application context and previous field corrections across follow-ups', async () => {
  await seedQuestionChat('owner', 1, 'https://example.com/apply', { fields: [field], profile: emptyProfile(), preferences: emptyPreferences(), job: { company: 'Example', role: 'Engineer', description: 'Complete JD' }, allowCloud: true }, { entries: [], warnings: [], attempts: [] });
  mocks.send.mockResolvedValue({ response: { text: () => JSON.stringify({ fieldId: 'city', value: 'New York', reply: 'Updated location.' }) } });
  expect(await changeQuestion('owner', 1, 'https://example.com/apply', field, 'Choose New York')).toMatchObject({ value: 'New York' });
  await changeQuestion('owner', 1, 'https://example.com/apply', field, 'Keep that location');
  expect(mocks.start.mock.calls[1][0].history).toHaveLength(4);
  expect(JSON.stringify(mocks.start.mock.calls[1][0].history)).toContain('Choose New York');
  await expect(changeQuestion('other-owner', 1, 'https://example.com/apply', field, 'Edit')).rejects.toThrow('Autofill first');
  mocks.send.mockResolvedValue({ response: { text: () => JSON.stringify({ fieldId: 'another-question', value: 'Changed', reply: 'Done' }) } });
  await expect(changeQuestion('owner', 1, 'https://example.com/apply', field, 'Edit')).rejects.toThrow('invalid question update');
});
