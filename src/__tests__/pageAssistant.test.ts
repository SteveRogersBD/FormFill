// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { installQuestionBots } from '../pageAssistant';
it('anchors bots outside the entire dropdown and never clamps them over a field', () => {
  vi.stubGlobal('CSS', { escape: (text: string) => text });
  document.body.innerHTML = '<div class="select__control"><input role="combobox" data-applyai-field="race"></div><input data-applyai-field="full">';
  const rectangle = (left: number, right: number, top = 60) => ({ left, right, top, bottom: top + 40, width: right - left, height: 40 }) as DOMRect;
  vi.spyOn(document.querySelector('.select__control')!, 'getBoundingClientRect').mockReturnValue(rectangle(40, 400));
  vi.spyOn(document.querySelector('input')!, 'getBoundingClientRect').mockReturnValue(rectangle(50, 52));
  vi.spyOn(document.querySelectorAll('input')[1], 'getBoundingClientRect').mockReturnValue(rectangle(0, innerWidth, 160));
  installQuestionBots([{ id: 'race', label: 'Race', type: 'select', options: [] }, { id: 'full', label: 'Full width', type: 'text', options: [] }]);
  const bots = document.getElementById('applyai-question-bots')!.shadowRoot!.querySelectorAll<HTMLButtonElement>('.bot');
  expect(bots[0].style.left).toBe('405px'); expect(bots[0].hidden).toBe(false);
  expect(bots[1].hidden).toBe(true);
  document.getElementById('applyai-question-bots')!.remove();
});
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
