import { expect, it, vi } from 'vitest';
import { ApiError } from '../api';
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

it('starts a new job conversation when the previous session has expired', async () => {
  request.mockReset();
  request.mockRejectedValueOnce(new ApiError('Workflow session not found or expired.', 404));
  request.mockResolvedValueOnce({ session_id: 'new-chat', revision: 1, result: { reply: { text: 'Start here.' } } });
  const job = { company: 'Example', role: 'Engineer' };
  const result = await askAboutJob(job, 'What matters here?', { session_id: 'expired', revision: 7, result: { answers: [], notes: [] } });
  expect(request).toHaveBeenLastCalledWith('applications/chat', 'POST', expect.objectContaining({ job, instruction: 'What matters here?' }), undefined);
  expect(result.session.session_id).toBe('new-chat');
});
