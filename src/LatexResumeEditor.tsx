import { useState } from 'react';
import { ResumePreview } from './ResumePreview';
import { useLatexPreview } from './useLatexPreview';
import { useLatexResumeEditor } from './useLatexResumeEditor';
import './resumeEditor.css';

export function LatexResumeEditor({ uid }: { uid: string }) {
  const editor = useLatexResumeEditor(uid);
  const { draft, loaded, error, notice, context, update } = editor;
  const [allowCloud, setAllowCloud] = useState(false);
  const preview = useLatexPreview(draft.source, loaded);
  if (!loaded) return <main className="resume-studio">
    <h1>LaTeX resume</h1>
    {error
      ? <><p className="notice error" role="alert">{error}</p><button className="button secondary" onClick={() => location.reload()}>Retry loading</button></>
      : <p role="status">Opening your resume workspace…</p>}
  </main>;

  return <main className="resume-studio latex-studio">
    <header className="resume-studio-header">
      <div>
        <h1>LaTeX resume</h1>
        {context && <p className="muted">{[context.role, context.company].filter(Boolean).join(' · ')}</p>}
      </div>
      <button className="button quiet" onClick={() => void editor.close()}>Close</button>
    </header>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status">{notice}</p>}
    <details className="resume-ai-card">
      <summary>Generate from a job description</summary>
      <div className="field-grid">
        <label className="form-field span-two">
          <span>Full job description</span>
          <textarea rows={5} maxLength={100000} value={draft.job.description} onChange={(event) => update({ job: { ...draft.job, description: event.target.value } })} />
        </label>
        <label className="form-field">
          <span>Additional experience or context (optional)</span>
          <textarea rows={3} maxLength={20000} value={draft.candidateContext} onChange={(event) => update({ candidateContext: event.target.value })} />
        </label>
        <label className="form-field">
          <span>Instruction (optional)</span>
          <textarea rows={3} maxLength={4000} value={draft.instruction} onChange={(event) => update({ instruction: event.target.value })} placeholder="Emphasize my backend projects." />
        </label>
      </div>
      <label className="cloud-consent">
        <input type="checkbox" checked={allowCloud} onChange={(event) => setAllowCloud(event.target.checked)} />
        Allow Gemini to use my saved profile, template, and job details.
      </label>
      <button className="button primary" disabled={!allowCloud || !draft.job.description.trim() || editor.generating} onClick={() => void editor.generate()}>
        {editor.generating ? 'Generating resume…' : 'Generate resume'}
      </button>
      {editor.generated && <p role="status">
        Your generated resume is ready. You edited the source while Gemini worked.
        {' '}<button className="button secondary" onClick={editor.loadGenerated}>Replace source with generated resume</button>
      </p>}
    </details>
    <div className="latex-workspace">
      <section className="latex-pane latex-source" aria-label="LaTeX source">
        <header><label htmlFor="resume-tex">resume.tex</label></header>
        <textarea id="resume-tex" spellCheck={false} autoCapitalize="off" autoComplete="off" maxLength={100000}
          value={draft.source} onChange={(event) => update({ source: event.target.value })} />
      </section>
      <section className="latex-pane latex-pdf" aria-label="Compiled resume">
        <header>
          <span role="status">{preview.compiling ? 'Compiling…' : preview.current ? 'Preview up to date' : 'Waiting for preview'}</span>
          <button className="button secondary" disabled={!draft.source.trim() || preview.compiling} onClick={preview.recompile}>Recompile</button>
        </header>
        {preview.error && <p className="notice error" role="alert">{preview.error}{preview.bytes && ' Showing the last successful preview.'}</p>}
        <ResumePreview bytes={preview.bytes} />
      </section>
    </div>
  </main>;
}
