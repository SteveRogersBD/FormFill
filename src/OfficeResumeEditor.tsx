import { OfficeDocumentEditor } from './OfficeDocumentEditor';
import { ResumePdfDialog } from './ResumePdfDialog';
import { ResumeConfirmDialog } from './ResumeConfirmDialog';
import { ResumeChanges } from './ResumeChanges';
import { useOfficeResumeEditor } from './useOfficeResumeEditor';
import type { OfficeDocumentKind } from './officeApi';
import './resumeEditor.css';

export function OfficeResumeEditor({ uid, kind = 'resume' }: { uid: string; kind?: OfficeDocumentKind }) {
  const editor = useOfficeResumeEditor(uid, kind);
  const isLetter = kind === 'cover-letter';
  const heading = isLetter ? 'Cover letters' : 'Resume studio';
  const locked = Boolean(editor.busy || editor.proposal);
  if (!editor.loaded) return <main className="resume-studio"><h1>{heading}</h1>{editor.error ? <><p className="notice error" role="alert">{editor.error}</p><button className="button secondary" onClick={() => location.reload()}>Retry opening</button></> : <p role="status">{editor.busy || 'Opening your library…'}</p>}</main>;
  return <main className="resume-studio office-studio">
    <header className="resume-studio-header"><div>{!isLetter && <p className="eyebrow">APPLYAI · RESUME STUDIO</p>}<h1>{isLetter ? 'Cover letter' : editor.context ? 'A resume for this opportunity.' : 'Your resume library.'}</h1>{(editor.context || !isLetter) && <p className="muted">{editor.context ? [editor.job.role, editor.job.company].filter(Boolean).join(' · ') : 'Edit your document, save versions, and choose one default.'}</p>}</div><button className="button quiet" disabled={locked} onClick={() => void editor.close()}>Close</button></header>
    {editor.error && <div className="notice error" role="alert">{editor.error} {editor.session && <button className="button quiet" disabled={locked} onClick={() => void editor.retryEditor()}>Reopen preserved draft</button>}</div>}{editor.notice && <div className="notice success" role="status">{editor.notice}</div>}
    <div className="resume-library-bar">
      <label className="form-field"><span>{isLetter ? 'Saved cover letters' : 'Choose a resume'}</span><select disabled={locked} value={editor.selectedId} onChange={(event) => void editor.chooseVersion(event.target.value)}>{!editor.selectedId && <option value="">{isLetter ? 'New cover letter' : 'Unsaved resume'}</option>}{editor.library.versions.map((version) => <option key={version.id} value={version.id}>{version.name}{version.id === editor.library.defaultId ? ' (Default)' : ''}</option>)}</select></label>
      <label className="form-field"><span>Version name</span><input maxLength={120} value={editor.name} disabled={locked || !editor.session} onChange={(event) => editor.setName(event.target.value)} /></label>
      {!isLetter && <button className="button secondary" disabled={locked || !editor.selected || editor.selectedId === editor.library.defaultId} onClick={() => void editor.makeDefault()}>{editor.selectedId && editor.selectedId === editor.library.defaultId ? 'Default resume' : 'Make saved version default'}</button>}
      {isLetter && <button className="button secondary" disabled={locked} onClick={() => void editor.chooseVersion('')}>New from template</button>}
      {isLetter && <label className="button secondary">Upload DOCX template<input className="resume-file-input" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={locked} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void editor.importFile(file); }} /></label>}
      {!isLetter && <label className="button secondary">Import DOCX or PDF<input className="resume-file-input" type="file" accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={locked} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void editor.importFile(file); }} /></label>}
    </div>
    {editor.libraryError && <p className="field-hint" role="status">{editor.libraryError} <button type="button" className="text-button" onClick={() => void editor.refreshLibrary()}>Retry library</button></p>}
    {isLetter ? <form className="cover-letter-prompt" aria-label="Edit cover letter with AI" onSubmit={(event) => { event.preventDefault(); if (!locked) void editor.editLetterWithAi(); }}>
      <label className="form-field"><span>AI prompt (optional)</span><textarea rows={2} maxLength={3800} value={editor.instruction} onChange={(event) => editor.setInstruction(event.target.value)} placeholder="Draft the letter for this job, or ask for a specific change." /></label>
      <button type="submit" className="button primary" disabled={locked || !editor.ready || editor.generatingLetter || !editor.instruction.trim()}>{editor.generatingLetter ? 'Preparing changes…' : 'Ask Gemini'}</button>
    </form> : <details className="resume-ai-card"><summary>Tailor this resume with AI</summary>
      <details open={!editor.job.description}><summary>Job context {editor.job.description ? '· full description available' : '· add the job description'}</summary><div className="field-grid">
        <label className="form-field"><span>Company</span><input value={editor.job.company} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, company: event.target.value })} /></label>
        <label className="form-field"><span>Role</span><input value={editor.job.role} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, role: event.target.value })} /></label>
        <label className="form-field span-two"><span>Full job description</span><textarea rows={6} maxLength={100000} value={editor.job.description} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, description: event.target.value })} placeholder="Paste the full job description if it was not found on the application." /></label>
      </div></details>
      <label className="form-field"><span>Optional instruction</span><textarea rows={2} maxLength={3800} value={editor.instruction} disabled={locked} onChange={(event) => editor.setInstruction(event.target.value)} placeholder="Emphasize my backend projects and shorten the experience bullets." /></label>
      <label className="cloud-consent"><input type="checkbox" checked={editor.allowCloud} disabled={locked} onChange={(event) => editor.setAllowCloud(event.target.checked)} /> Allow Gemini to review the current resume text and full JD. The document file is not sent to Gemini.</label>
      <button className="button primary" disabled={locked || !editor.ready || !editor.allowCloud || !editor.job.description.trim()} onClick={() => void editor.autoEdit()}>Auto edit for this job</button>
      <p className="field-hint">Uses the currently selected document. Review proposed text changes before applying them.</p>
    </details>}
    {editor.proposal && <section className="resume-proposal" aria-label="Review AI changes"><h2>Review proposed changes</h2><p>{editor.proposal.explanation}</p><ResumeChanges edits={editor.proposal.edits} /><div className="resume-actions"><button className="button primary" disabled={Boolean(editor.busy) || !editor.proposal.edits.length} onClick={() => void editor.acceptProposal()}>Apply reviewed changes</button><button className="button secondary" disabled={Boolean(editor.busy)} onClick={() => editor.setProposal(null)}>Reject changes</button></div></section>}
    {editor.session && !isLetter && <div className="resume-document-caption"><span>Click on the document to edit. Use Insert → Link for hyperlinks.</span><span>Page count and print layout appear in the editor below.</span></div>}
    {editor.session && <OfficeDocumentEditor key={editor.generation} ref={editor.editorRef} session={editor.session} disabled={locked} onReady={editor.setReady} onChange={editor.changed} onError={editor.setError} />}
    {editor.pdf && <ResumePdfDialog pdf={editor.pdf} onClose={editor.closePreview} />}
    {editor.confirmation && <ResumeConfirmDialog message={editor.confirmation} onResolve={editor.resolveConfirmation} heading={isLetter ? 'Confirm cover letter change' : undefined} />}
    {editor.session && <footer className="resume-studio-footer"><span role="status">{editor.busy || (!editor.ready ? 'Loading document…' : editor.dirty ? 'Draft · save a version to keep in library' : 'Ready')}</span><div className="resume-actions">
      <button className="button quiet" disabled={locked || !editor.ready} onClick={() => void editor.undoAi()}>Undo AI change</button>
      <button className="button secondary" disabled={locked || !editor.ready} onClick={() => void editor.preview()}>Print preview</button>
      <button className="button secondary" disabled={locked || !editor.ready} onClick={() => void editor.download('docx')}>Download DOCX</button>
      <button className="button secondary" disabled={locked || !editor.ready} onClick={() => void editor.download('pdf')}>Download PDF</button>
      <button className="button secondary" disabled={locked || !editor.ready || !editor.name.trim()} onClick={() => void editor.save()}>Save new version</button>
      {editor.selected && <button className="button quiet" disabled={locked || !editor.ready || !editor.name.trim()} onClick={() => void editor.save(true)}>Replace selected version</button>}
      {!isLetter && editor.context && <button className="button primary" disabled={locked || !editor.ready} onClick={() => void editor.useForApplication()}>Use for this application</button>}
    </div></footer>}
  </main>;
}
