import type { ResumeTextEdit } from './resumeDocument';

export function ResumeChanges({ edits }: { edits: ResumeTextEdit[] }) {
  return <div className="resume-changes">{!edits.length ? <p>No changes were proposed.</p> : edits.map((edit, index) => <details key={edit.id} open>
    <summary>Change {index + 1}</summary>
    <div className="resume-change-columns"><div><strong>Current</strong><pre>{edit.before}</pre></div><div><strong>Proposed</strong><pre>{edit.after}</pre></div></div>
  </details>)}</div>;
}
