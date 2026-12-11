import { useRef, useState } from 'react';
import type { readApplicationJob } from './applicationPage';
import type { ApplicationSession } from './plannerModel';
import type { JobChatExchange } from './questionChat';

export type JobChatContext = { tabId: number; url: string; job: Awaited<ReturnType<typeof readApplicationJob>> };

export function JobChat({ loadJob, available }: {
  loadJob: (previous: JobChatContext | null) => Promise<JobChatContext>;
  available: boolean;
}) {
  const [context, setContext] = useState<JobChatContext | null>(null);
  const [history, setHistory] = useState<JobChatExchange[]>([]);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const session = useRef<ApplicationSession>();
  const inFlight = useRef(false);

  const send = async () => {
    const question = prompt.trim();
    if (!question || inFlight.current || !available) return;
    inFlight.current = true;
    setSending(true);
    setError('');
    try {
      const next = await loadJob(context);
      const sameJob = context?.tabId === next.tabId && context.url === next.url;
      const conversation = sameJob ? history : [];
      setContext(next);
      if (!sameJob) { setHistory(conversation); session.current = undefined; }
      const { askAboutJob } = await import('./questionChat');
      const result = await askAboutJob({ ...next.job, url: next.url }, question, session.current);
      const previous = session.current;
      session.current = result.session;
      setHistory([...(previous && result.session.session_id !== previous.session_id ? [] : conversation), { question, answer: result.answer }]);
      setPrompt('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not get a reply. Try again.');
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  return <details className="job-chat">
    <summary>Job chat</summary>
    <p className="field-hint">{context ? [context.job.role, context.job.company].filter(Boolean).join(' · ') || 'Current job' : 'Ask AI using the job posting and your saved career details.'}</p>
    {history.length > 0 && <div className="job-chat-history" role="log" aria-label="Conversation">
      {history.map(({ question, answer }, index) => <div key={index}>
        <p><strong>You</strong> {question}</p>
        <p><strong>AI</strong> {answer}</p>
      </div>)}
    </div>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {!available && <p className="field-hint">Connect cloud AI to use job chat.</p>}
    <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <label className="form-field">
        <span>Question or instruction</span>
        <textarea rows={3} maxLength={4000} value={prompt} disabled={sending || !available} onChange={(event) => setPrompt(event.target.value)} placeholder="Draft an answer to “Why do you want to join this company?”" />
      </label>
      <button type="submit" className="button primary compact" disabled={sending || !available || !prompt.trim()}>{sending ? 'Preparing reply…' : 'Send'}</button>
    </form>
  </details>;
}
