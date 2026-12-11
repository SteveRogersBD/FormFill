import { expect, it, vi } from 'vitest';
import { askAboutJob } from '../questionChat';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../auth', () => ({ apiRequest: request }));

it('sends job details only when starting a chat and uses the returned revision on follow-up', async () => {
  request.mockResolvedValueOnce({ session_id: 'chat', revision: 1, result: { reply: { text: 'Initial reply' } } });
  request.mockResolvedValueOnce({ session_id: 'chat', revision: 2, result: { reply: { text: 'Follow-up' } } });
  const job = { company: 'Example', role: 'Engineer', description: 'Build dependable tools' };
  const first = await askAboutJob(job, 'What matters?');
  const next = await askAboutJob(job, 'Summarize that', first.session);
  expect(request).toHaveBeenNthCalledWith(1, 'applications/chat', 'POST', expect.objectContaining({ job, instruction: 'What matters?' }), undefined);
  expect(request).toHaveBeenNthCalledWith(2, 'applications/plans/chat/chat', 'POST', {
    instruction: 'Summarize that', expected_revision: 1, request_id: expect.any(String),
  });
  expect(next.answer).toBe('Follow-up');
});
