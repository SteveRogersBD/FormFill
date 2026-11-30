type Field = { id: string; label: string; type: string; options: string[]; currentValue?: string };
export function installQuestionBots(fields: Field[]) {
  document.getElementById('applyai-question-bots')?.remove();
  const host = document.createElement('div'); host.id = 'applyai-question-bots';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>:host{all:initial}button,input{font:14px system-ui}button{cursor:pointer} .bot{position:fixed;z-index:2147483645;border:1px solid #b5c9bc;border-radius:50%;background:#edf7ef;width:27px;height:27px;padding:2px;color:#254d36} .chat{position:fixed;right:20px;bottom:20px;z-index:2147483647;width:min(350px,calc(100vw - 40px));max-height:65vh;overflow:auto;background:white;color:#203b2a;border:1px solid #b5c9bc;box-shadow:0 8px 30px #0003;border-radius:12px;padding:16px;font:14px system-ui}h3{font-size:14px;margin:0 0 12px}p{white-space:pre-wrap;overflow-wrap:anywhere}input{box-sizing:border-box;width:100%;padding:10px;margin:8px 0} .actions{display:flex;gap:10px} .actions button{padding:7px 12px} [hidden]{display:none!important}</style>`;
  const chat = document.createElement('section'); chat.className = 'chat'; chat.hidden = true; chat.setAttribute('role', 'dialog'); chat.setAttribute('aria-label', 'Edit application answer with AI'); shadow.append(chat);
  const threads = new Map<string, string[]>();
  let active: Field | undefined; let working = false; let undo: string | undefined;
  const heading = document.createElement('h3'); const messages = document.createElement('div'); messages.setAttribute('aria-live', 'polite');
  const input = document.createElement('input'); input.placeholder = 'Tell AI how to change this answer'; input.setAttribute('aria-label', 'Instruction for this question'); input.maxLength = 4000;
  const actions = document.createElement('div'); actions.className = 'actions';
  const send = document.createElement('button'); send.textContent = 'Send';
  const back = document.createElement('button'); back.textContent = 'Undo'; back.disabled = true;
  const close = document.createElement('button'); close.textContent = 'Close';
  actions.append(send, back, close); chat.append(heading, messages, input, actions);
  const render = () => { messages.replaceChildren(); for (const text of threads.get(active?.id ?? '') ?? []) { const p = document.createElement('p'); p.textContent = text; messages.append(p); } };
  close.onclick = () => { chat.hidden = true; };
  send.onclick = async () => {
    if (!active || working || !input.value.trim()) return;
    const field = active; const prompt = input.value.trim(); const thread = threads.get(field.id) ?? []; threads.set(field.id, thread);
    working = true; send.disabled = true; input.disabled = true; thread.push(`You: ${prompt}`); input.value = ''; render();
    try {
      const result = await chrome.runtime.sendMessage({ type: 'APPLYAI_QUESTION_CHAT', fieldId: field.id, instruction: prompt });
      if (!result || result.error) throw new Error(result?.error || 'Keep the ApplyAI panel open to chat.');
      if (result.applied) { undo = result.previousValue; back.disabled = undo === undefined; }
      thread.push(`AI: ${result.reply}${result.value ? `\nAnswer: ${result.value}` : ''}`);
    } catch (error) { thread.push(error instanceof Error ? error.message : 'Could not update the answer.'); }
    finally { working = false; send.disabled = false; input.disabled = false; render(); }
  };
  input.onkeydown = (event) => { if (event.key === 'Enter') send.click(); };
  back.onclick = async () => {
    if (!active || undo === undefined || working) return;
    back.disabled = true;
    try { const result = await chrome.runtime.sendMessage({ type: 'APPLYAI_QUESTION_UNDO', fieldId: active.id, value: undo }); if (result?.error) throw new Error(result.error); undo = undefined; (threads.get(active.id) ?? []).push('Previous answer restored.'); }
    catch (error) { back.disabled = false; (threads.get(active.id) ?? []).push(String(error)); }
    render();
  };
  const icons: { button: HTMLButtonElement; field: Field }[] = [];
  for (const field of fields.filter((field) => !['file', 'password', 'hidden'].includes(field.type))) {
    const button = document.createElement('button'); button.className = 'bot'; button.textContent = '🤖'; button.setAttribute('aria-label', `Ask AI about ${field.label}`); button.title = 'Edit this answer with AI';
    button.onclick = () => { if (working) return; active = field; undo = undefined; back.disabled = true; heading.textContent = field.label; if (!threads.has(field.id)) threads.set(field.id, [`Current answer: ${document.querySelector<HTMLInputElement>(`[data-applyai-field="${CSS.escape(field.id)}"]`)?.value || field.currentValue || 'Not answered'}`, ...(field.options.length ? [`Options: ${field.options.join(', ')}`] : [])]); chat.hidden = false; render(); input.focus(); };
    icons.push({ button, field }); shadow.append(button);
  }
  document.body.append(host);
  const position = () => {
    const occupied: { left: number; right: number; top: number; bottom: number }[] = [];
    const controls = [...document.querySelectorAll<HTMLElement>('input, textarea, select, button, [role="combobox"]')].map((control) => control.getBoundingClientRect()).filter((rect) => rect.width && rect.height);
    for (const { button, field } of icons) {
      const control = document.querySelector<HTMLElement>(`[data-applyai-field="${CSS.escape(field.id)}"]`);
      // React-style searchable dropdowns use a tiny input inside the full widget.
      const anchor = control?.closest<HTMLElement>('[class*="__control"], [class*="-control"]') ?? control;
      const rect = anchor?.getBoundingClientRect();
      button.hidden = true;
      if (!rect?.width || rect.bottom < 0 || rect.top > innerHeight) continue;
      const top = Math.max(4, rect.top);
      for (const left of [rect.right + 5, rect.left - 32]) {
        const slot = { left, right: left + 27, top, bottom: top + 27 };
        const overlaps = [...controls, ...occupied].some((other) => slot.left < other.right && slot.right > other.left && slot.top < other.bottom && slot.bottom > other.top);
        if (left < 4 || slot.right > innerWidth - 4 || overlaps) continue;
        button.style.left = `${left}px`; button.style.top = `${top}px`; button.hidden = false; occupied.push(slot); break;
      }
    }
  };
  const abort = new AbortController();
  addEventListener('scroll', position, { capture: true, passive: true, signal: abort.signal }); addEventListener('resize', position, { signal: abort.signal });
  const observer = new MutationObserver(() => { if (!host.isConnected) { abort.abort(); observer.disconnect(); } else position(); }); observer.observe(document.body, { subtree: true, childList: true }); position();
}
