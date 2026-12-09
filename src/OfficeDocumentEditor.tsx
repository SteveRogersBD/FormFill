import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { documentServiceUrl, type OfficeSession } from './officeApi';

export interface OfficeDocumentHandle { exportDocx(): Promise<{ url: string; editorKey: string }>; }

export const OfficeDocumentEditor = forwardRef<OfficeDocumentHandle, { session: OfficeSession; disabled: boolean; onReady(ready: boolean): void; onChange(): void; onError(message: string): void }>(function OfficeDocumentEditor({ session, disabled, onReady, onChange, onError }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [channel] = useState(() => crypto.randomUUID());
  const callbacks = useRef({ onReady, onChange, onError }); callbacks.current = { onReady, onChange, onError };
  const pending = useRef(new Map<string, { resolve(value: { url: string; editorKey: string }): void; reject(reason: Error): void; timer: ReturnType<typeof setTimeout> }>());
  const ready = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const origin = new URL(documentServiceUrl).origin;
  useEffect(() => {
    ready.current = false; callbacks.current.onReady(false);
    const listener = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin || event.data?.type !== 'APPLYAI_DOCX' || event.data.channel !== channel) return;
      if (event.data.kind === 'hello') frame.current?.contentWindow?.postMessage({ type: 'APPLYAI_DOCX', channel, kind: 'init', config: session.config }, origin);
      if (event.data.kind === 'loaded') { ready.current = true; callbacks.current.onReady(true); }
      if (event.data.kind === 'changed') callbacks.current.onChange();
      if (event.data.kind === 'exported') {
        const task = pending.current.get(event.data.requestId);
        if (!task) return;
        clearTimeout(task.timer); pending.current.delete(event.data.requestId);
        if (typeof event.data.url !== 'string' || event.data.editorKey !== session.config.document.key) task.reject(new Error('The document export did not match this editor. Reopen the draft.'));
        else task.resolve({ url: event.data.url, editorKey: event.data.editorKey });
      }
      if (event.data.kind === 'error') {
        const message = 'ONLYOFFICE could not complete this action. Reopen the draft to retry.';
        for (const task of pending.current.values()) { clearTimeout(task.timer); task.reject(new Error(message)); }
        pending.current.clear(); callbacks.current.onError(message);
      }
    };
    window.addEventListener('message', listener);
    const timeout = setTimeout(() => { if (!ready.current) callbacks.current.onError('The document editor is taking too long to load. Check the document server and reopen this draft.'); }, 60000);
    return () => {
      window.removeEventListener('message', listener); clearTimeout(timeout); callbacks.current.onReady(false);
      for (const task of pending.current.values()) { clearTimeout(task.timer); task.reject(new Error('The document editor closed.')); }
      pending.current.clear();
    };
  }, [channel, origin, session.config]);
  useImperativeHandle(ref, () => ({ exportDocx() {
    const task = queue.current.catch(() => {}).then(() => new Promise<{ url: string; editorKey: string }>((resolve, reject) => {
      if (!ready.current) { reject(new Error('Wait for the document editor to finish loading.')); return; }
      const requestId = crypto.randomUUID();
      const timer = setTimeout(() => { pending.current.delete(requestId); reject(new Error('Document export timed out. Reopen this draft and retry.')); }, 120000);
      pending.current.set(requestId, { resolve, reject, timer });
      frame.current?.contentWindow?.postMessage({ type: 'APPLYAI_DOCX', channel, kind: 'export', requestId }, origin);
    }));
    queue.current = task; return task;
  } }), [channel, origin]);
  return <section className="office-document" aria-label="Word document editor" aria-busy={disabled}>
    <iframe key={session.config.document.key} ref={frame} title={session.kind === 'cover-letter' ? 'Editable DOCX cover letter' : 'Editable DOCX resume'} src={`${documentServiceUrl}/studio/?channel=${channel}&parent=${encodeURIComponent(location.origin)}`} allow="clipboard-read; clipboard-write" />
    {disabled && <div className="office-document-lock"><span>Finish the current action or review the proposed changes above to continue editing.</span></div>}
  </section>;
});
