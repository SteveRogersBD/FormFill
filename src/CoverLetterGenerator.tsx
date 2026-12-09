import { useEffect, useState } from 'react';
import { loadProfile } from './data';
import { emptyProfile, type ResumeProfile } from './profile';
import { loadResumeDocument, loadResumeLibrary, type ResumeVersion } from './resumeVersions';
import { generateCoverLetter } from './coverLetterAI';
import type { CoverLetter } from './coverLetter';
import { documentText } from './resumeDocument';
import { officeRequest } from './officeApi';

interface Job {
  company: string;
  role: string;
  description: string;
}

async function resumeText(version: ResumeVersion): Promise<string> {
  if (version.latexSource) return version.latexSource;
  if (!version.docxPath) return documentText(await loadResumeDocument(version));
  const result = await officeRequest(`resumes/${encodeURIComponent(version.id)}/text`) as { text?: string };
  if (!result.text?.trim()) throw new Error('The selected DOCX has no readable text. Choose another resume or use the profile alone.');
  return result.text;
}

export function CoverLetterGenerator({ uid, job, onJobChange, busy, openDraft }: {
  uid: string;
  job: Job;
  onJobChange(job: Job): void;
  busy: boolean;
  openDraft(letter: CoverLetter, profile: ResumeProfile, job: Job): Promise<void>;
}) {
  const [versions, setVersions] = useState<ResumeVersion[]>([]);
  const [resumeId, setResumeId] = useState('');
  const [context, setContext] = useState('');
  const [instruction, setInstruction] = useState('');
  const [allowCloud, setAllowCloud] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [resumeError, setResumeError] = useState('');
  const [draft, setDraft] = useState<{ letter: CoverLetter; profile: ResumeProfile; job: Job } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadResumeLibrary(uid).then((library) => {
      if (!cancelled) setVersions(library.versions);
    }).catch(() => { if (!cancelled) setResumeError('Saved resumes are unavailable. You can still use your profile.'); });
    return () => { cancelled = true; };
  }, [uid]);

  const generate = async () => {
    if (!allowCloud || generating || !job.description.trim()) return;
    setGenerating(true);
    setError('');
    try {
      const version = versions.find((item) => item.id === resumeId);
      const [profile, text] = await Promise.all([
        loadProfile(uid).then((result) => result ?? emptyProfile()),
        version ? resumeText(version) : '',
      ]);
      const letter = await generateCoverLetter({ profile, job, resumeText: text, context, instruction });
      setDraft({ letter, profile, job });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not generate a cover letter.');
    } finally {
      setGenerating(false);
    }
  };

  return <section className="resume-ai-card" aria-label="Cover letter generator">
    <form onSubmit={(event) => { event.preventDefault(); void generate(); }}>
      <div className="field-grid">
        <label className="form-field"><span>Company</span><input maxLength={300} value={job.company} onChange={(event) => onJobChange({ ...job, company: event.target.value })} /></label>
        <label className="form-field"><span>Role</span><input maxLength={500} value={job.role} onChange={(event) => onJobChange({ ...job, role: event.target.value })} /></label>
        <label className="form-field span-two"><span>Full job description</span><textarea rows={5} maxLength={100000} value={job.description} onChange={(event) => onJobChange({ ...job, description: event.target.value })} placeholder="Paste the full job description if it was not found on the application." /></label>
        <label className="form-field span-two"><span>Saved resume context (optional)</span>
          <select value={resumeId} onChange={(event) => setResumeId(event.target.value)}>
            <option value="">Use my saved profile</option>
            {versions.map((version) => <option key={version.id} value={version.id}>{version.name}</option>)}
          </select>
        </label>
        <label className="form-field"><span>Additional context (optional)</span><textarea rows={3} maxLength={20000} value={context} onChange={(event) => setContext(event.target.value)} /></label>
        <label className="form-field"><span>Instruction (optional)</span><textarea rows={3} maxLength={4000} value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Emphasize my internship and keep the tone conversational." /></label>
      </div>
      {resumeError && <p className="field-hint">{resumeError}</p>}
      <label className="cloud-consent"><input type="checkbox" checked={allowCloud} onChange={(event) => setAllowCloud(event.target.checked)} /> Allow Gemini to use my saved profile, job description, and any selected resume text.</label>
      <button type="submit" className="button primary" disabled={!allowCloud || !job.description.trim() || generating}>{generating ? 'Generating cover letter…' : error ? 'Retry generation' : 'Generate cover letter'}</button>
      {generating && <span className="field-hint" role="status"> You can keep working while the letter generates.</span>}
      {error && <p className="notice error" role="alert">{error}</p>}
    </form>
    {draft && <section className="cover-letter-draft" aria-label="Generated cover letter">
      <h2>Generated draft</h2>
      <p>{draft.letter.salutation}</p>
      {draft.letter.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      <p>{draft.letter.closing}<br />{draft.profile.fullName}</p>
      <button type="button" className="button secondary" disabled={busy} onClick={() => void openDraft(draft.letter, draft.profile, draft.job)}>Open in DOCX editor</button>
    </section>}
  </section>;
}
