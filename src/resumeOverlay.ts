export function openResumeOverlay(contextId: string): void {
  const previous = document.getElementById('applyai-resume-editor');
  if (previous) { previous.dispatchEvent(new Event('applyai-reopen')); return; }
  const host = document.createElement('div');
  host.id = 'applyai-resume-editor';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `:host{all:initial;position:fixed;z-index:2147483647;top:5vh;left:5vw;width:90vw;height:88vh;min-width:min(380px,95vw);min-height:300px;max-width:98vw;max-height:96vh;background:#fff;box-shadow:0 16px 80px #10182855;border:1px solid #cbd5e1;border-radius:16px;overflow:hidden;resize:both;display:flex;flex-direction:column;font:14px system-ui;color:#162438}header{display:flex;align-items:center;gap:12px;padding:10px 14px;background:#f0f7f6;cursor:move;touch-action:none}strong{flex:1}button{background:white;border:1px solid #b8c9c6;border-radius:8px;padding:7px 12px;color:#162438;cursor:pointer}iframe{border:0;flex:1;width:100%;min-height:0;background:white}`;
  const header = document.createElement('header');
  const title = document.createElement('strong');
  title.textContent = 'ApplyAI · Resume studio';
  const close = document.createElement('button');
  close.textContent = 'Close'; close.setAttribute('aria-label', 'Close resume editor');
  const frame = document.createElement('iframe');
  frame.title = 'ApplyAI resume editor';
  frame.src = chrome.runtime.getURL(`resume-editor.html?context=${encodeURIComponent(contextId)}`);
  const editorOrigin = `chrome-extension://${chrome.runtime.id}`;
  close.onclick = () => frame.contentWindow?.postMessage({ type: 'APPLYAI_RESUME_CLOSE_REQUEST', contextId }, editorOrigin);
  header.append(title, close); shadow.append(style, header, frame); document.documentElement.append(host);
  const previousFocus = document.activeElement as HTMLElement | null;
  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== editorOrigin || event.data?.contextId !== contextId || event.data?.type !== 'APPLYAI_RESUME_CLOSED') return;
    window.removeEventListener('message', onMessage); host.remove(); previousFocus?.focus();
  };
  window.addEventListener('message', onMessage);
  host.addEventListener('applyai-reopen', () => { frame.focus(); });
  header.onpointerdown = (event) => {
    if (event.target === close) return;
    const bounds = host.getBoundingClientRect();
    const offset = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    header.setPointerCapture(event.pointerId);
    header.onpointermove = (move) => {
      host.style.left = `${Math.max(0, Math.min(window.innerWidth - bounds.width, move.clientX - offset.x))}px`;
      host.style.top = `${Math.max(0, Math.min(window.innerHeight - 50, move.clientY - offset.y))}px`;
    };
    header.onpointerup = () => { header.onpointermove = null; header.onpointerup = null; };
  };
  frame.focus();
}
