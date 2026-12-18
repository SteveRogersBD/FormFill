import type { SavedJob } from './savedJobs';

export type JobRightCardStatus = 'idle' | 'reading' | 'ready' | 'needs-access' | 'error' | 'removed';

interface JobRightCardProps {
  job: SavedJob | null;
  status: JobRightCardStatus;
  busy: boolean;
  onApply: () => void;
  onRead: () => void;
  onRetry: () => void;
  onRemove: () => void;
}

export function JobRightCard({ job, status, busy, onApply, onRead, onRetry, onRemove }: JobRightCardProps) {
  if (status === 'reading' || status === 'idle') {
    return <section className="confirm-card jobright-card" aria-label="JobRight job">
      <p className="field-hint">Reading this JobRight job…</p>
    </section>;
  }
  if (status === 'needs-access') {
    return <section className="confirm-card jobright-card" aria-label="JobRight job">
      <p className="field-hint">ApplyAI needs your permission to read this JobRight job page. Chrome asks once for this site.</p>
      <button className="button primary wide" onClick={onRead} disabled={busy}>Read this job page</button>
    </section>;
  }
  if (status === 'error') {
    return <section className="confirm-card jobright-card" aria-label="JobRight job">
      <p className="field-hint">Could not read this JobRight job page. Reload the page and try again.</p>
      <button className="button secondary wide" onClick={onRetry} disabled={busy}>Try again</button>
    </section>;
  }
  if (status === 'removed' || !job) {
    return <section className="confirm-card jobright-card" aria-label="JobRight job">
      <p className="field-hint">Saved job removed from this computer.</p>
      <button className="button secondary wide" onClick={onRead} disabled={busy}>Read this job page</button>
    </section>;
  }
  const details = [job.location, job.employmentType, job.pay].filter(Boolean).join(' · ');
  return <section className="confirm-card jobright-card" aria-label="JobRight job">
    <p className="eyebrow">JOBRIGHT JOB</p>
    <h2>{job.role || job.company || 'JobRight job'}</h2>
    {job.company && job.role && <p className="jobright-company">{job.company}</p>}
    {details && <p className="jobright-details">{details}</p>}
    <p className="field-hint">Saved on this computer.</p>
    <button className="button primary wide" onClick={onApply} disabled={busy}>Apply to this job</button>
    <button className="text-button delete-button" onClick={onRemove} disabled={busy}>Remove saved job</button>
  </section>;
}
