// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { installQuestionBots } from '../pageAssistant';
it('opens an isolated field chat and sends only that field instruction', async () => {
  vi.stubGlobal('CSS', { escape: (text: string) => text });
  const send = vi.fn().mockResolvedValue({ applied: true, previousValue: 'Old', reply: 'Updated.' });
  vi.stubGlobal('chrome', { runtime: { sendMessage: send } });
  document.body.innerHTML = '<label>Name<input data-applyai-field="name" value="Old"></label><label>Email<input data-applyai-field="email" value="email@example.com"></label>';
  installQuestionBots([{ id: 'name', label: 'Name', type: 'text', options: [], currentValue: 'Old' }, { id: 'email', label: 'Email', type: 'email', options: [] }]);
  const shadow = document.getElementById('applyai-question-bots')!.shadowRoot!;
  expect(shadow.querySelectorAll('.bot')).toHaveLength(2);
  shadow.querySelector<HTMLButtonElement>('.bot')!.click();
  shadow.querySelector('input')!.value = 'Use my first name only';
  [...shadow.querySelectorAll('button')].find((button) => button.textContent === 'Send')!.click();
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'APPLYAI_QUESTION_CHAT', fieldId: 'name', instruction: 'Use my first name only' }));
  expect(document.querySelector('label')!.textContent).toBe('Name');
  expect(document.querySelectorAll('input')).toHaveLength(2);
  document.getElementById('applyai-question-bots')!.remove();
});
