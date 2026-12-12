import { useId, useState } from 'react';
import { resumeAttachmentName, type ApplicationRecord } from './data';
import { SavedResumePreview } from './SavedResumePreview';

interface SavedApplicationProps {
  readonly application: ApplicationRecord;
  readonly uid: string;
  readonly onStatusChange: (status: ApplicationRecord['status']) => void;
  readonly onDelete: () => void;
}

export function SavedApplication({ application, uid, onStatusChange, onDelete }: SavedApplicationProps) {
  const [showResume, setShowResume] = useState(false);
  const resumePanel = useId();
  const { details } = application;
  const resume = details?.resume_version;
  const filename = resume?.pdf_file_id ? resumeAttachmentName(resume.pdf_file_id) : resume?.name;
  const posting = URL.canParse(application.url) ? new URL(application.url) : null;

  return <article className="card applications-card saved-application">
    <header className="saved-application-header">
      <div>
        <h2>{application.role || 'Role not specified'}</h2>
        <p>{application.company || 'Company not specified'}</p>
        {application.createdAt && <time dateTime={new Date(application.createdAt).toISOString()}>{new Date(application.createdAt).toLocaleDateString()}</time>}
      </div>
      <div className="saved-application-actions">
        <select aria-label={`Update status for ${application.role || application.company || 'application'}`} value={application.status} onChange={(event) => onStatusChange(event.target.value as ApplicationRecord['status'])}>
          <option value="submitted">Submitted</option>
          <option value="in_progress">In progress</option>
          <option value="interview">Interview</option>
          <option value="rejected">Rejected</option>
          <option value="offer">Offer</option>
        </select>
        {posting && ['https:', 'http:'].includes(posting.protocol) && <a href={posting.href} target="_blank" rel="noreferrer">Open original posting ↗</a>}
        <button className="text-button delete-button" onClick={onDelete}>Delete</button>
      </div>
    </header>
    {details ? <>
      <dl className="application-details saved-application-documents">
        <div><dt>Resume version</dt><dd>{resume && (resume.id || resume.pdf_file_id)
          ? <>{resume.name !== filename && <div>{resume.name}</div>}<button className="text-button" aria-expanded={showResume} aria-controls={resumePanel} onClick={() => setShowResume(!showResume)}>{filename}</button></>
          : resume?.name ?? 'No version recorded'}</dd></div>
        <div><dt>Cover letter version</dt><dd>{details.cover_letter_version?.name ?? 'No version recorded'}</dd></div>
      </dl>
      <div id={resumePanel} hidden={!showResume}>
        {showResume && resume && <SavedResumePreview uid={uid} resume={resume} savedAt={application.createdAt} />}
      </div>
      <h3>Saved answers</h3>
      {details.questions.length ? <dl className="application-details saved-answers">
        {details.questions.map(({ field_id, question, section, answer }) => <div key={field_id}>
          <dt>{section && section !== question ? `${section} · ${question}` : question}</dt>
          <dd>{Array.isArray(answer) ? answer.join(', ') || 'Unanswered' : typeof answer === 'boolean' ? answer ? 'Checked' : 'Unchecked' : answer ?? 'Unanswered'}</dd>
        </div>)}
      </dl> : <p className="muted">No answers were captured.</p>}
    </> : <p className="muted">No answers or document versions were saved for this record.</p>}
  </article>;
}
