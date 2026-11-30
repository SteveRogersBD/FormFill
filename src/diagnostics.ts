type DiagnosticEvent = { time: string; run: string; event: string; details: Record<string, unknown> };
const storageKey = 'applyAiDiagnostics';
let run = 'session';
let events: DiagnosticEvent[] | undefined;
let writes: Promise<void> = Promise.resolve();

export function beginDiagnosticRun() {
  run = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  diagnostic('run_started');
}

// Callers supply technical metadata only: never profile values, answers, PDFs,
// credentials, complete prompts, or raw provider responses.
export function diagnostic(event: string, details: Record<string, unknown> = {}) {
  const item: DiagnosticEvent = { time: new Date().toISOString(), run, event, details };
  console.info('[ApplyAI]', JSON.stringify(item));
  writes = writes.catch(() => {}).then(async () => {
    if (!events) {
      try { const saved = (await chrome.storage.session.get(storageKey))[storageKey]; events = Array.isArray(saved) ? saved as DiagnosticEvent[] : []; }
      catch { events = []; }
    }
    events = [...events!, item].slice(-600);
    try { await chrome.storage.session.set({ [storageKey]: events }); } catch { /* Console and memory remain available. */ }
  });
}

export async function readDiagnosticLog() {
  await writes;
  if (!events) {
    try { const saved = (await chrome.storage.session.get(storageKey))[storageKey]; events = Array.isArray(saved) ? saved as DiagnosticEvent[] : []; }
    catch { events = []; }
  }
  return JSON.stringify({ format: 'applyai-diagnostics-v1', events }, null, 2);
}
