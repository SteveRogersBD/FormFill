import { ResumeDocumentEditor } from './ResumeDocumentEditor';
import { ResumePdfDialog } from './ResumePdfDialog';
import { ResumeConfirmDialog } from './ResumeConfirmDialog';
import { documentText } from './resumeDocument';
import { ResumeChanges } from './ResumeChanges';
import { useResumeEditor } from './useResumeEditor';
import './resumeEditor.css';
import { OfficeResumeEditor } from './OfficeResumeEditor';
import { LatexResumeEditor } from './LatexResumeEditor';

export function ResumeEditor({ uid }: { uid: string }) {
  if (!import.meta.env.VITE_DOCUMENT_SERVICE_URL) return <LegacyResumeEditor uid={uid} />;
  const url = new URL(location.href);
  if (url.searchParams.get('editor') === 'cover-letter') return <OfficeResumeEditor uid={uid} kind="cover-letter" />;
  const docx = url.searchParams.get('editor') === 'docx';
  url.searchParams.delete('editor');
  const latexUrl = url.href;
  url.searchParams.set('editor', 'docx');
  return <>
    <nav className="resume-editor-nav" aria-label="Resume editor format">
      <a href={latexUrl} aria-current={docx ? undefined : 'page'}>LaTeX resume</a>
      <a href={url.href} aria-current={docx ? 'page' : undefined}>DOCX editor</a>
    </nav>
    {docx ? <OfficeResumeEditor uid={uid} /> : <LatexResumeEditor uid={uid} />}
  </>;
}

function LegacyResumeEditor({ uid }: { uid: string }) {
  const editor = useResumeEditor(uid);
  const { loaded, busy, proposal, pdf, dirty } = editor;
  const locked = Boolean(busy || proposal);
  if (!loaded) return <main className="resume-studio"><h1>Resume studio</h1>{editor.error ? <><p className="notice error" role="alert">{editor.error}</p><button className="button secondary" onClick={() => location.reload()}>Retry loading</button><a className="button quiet" href="dashboard.html" target="_blank">Open dashboard</a></> : <p role="status">Loading your resume library…</p>}</main>;
  return <main className="resume-studio">
    <header className="resume-studio-header"><div><p className="eyebrow">APPLYAI · RESUME STUDIO</p><h1>{editor.context ? 'A resume for this opportunity.' : 'Your resume library.'}</h1><p className="muted">{editor.context ? [editor.job.role, editor.job.company].filter(Boolean).join(' · ') : 'Keep multiple versions and choose one default.'}</p></div><a className="button quiet" href="dashboard.html" target="_blank">Dashboard ↗</a><button className="button quiet" disabled={Boolean(busy)} onClick={editor.close}>Close</button></header>
    {editor.error && <div className="notice error" role="alert">{editor.error}</div>}{editor.notice && <div className="notice success" role="status">{editor.notice}</div>}
    <div className="resume-library-bar">
      <label className="form-field"><span>Start with a saved resume</span><select value={editor.selectedId} disabled={locked} onChange={(event) => editor.chooseVersion(event.target.value)}>{!editor.selectedId && <option value="">New resume from dashboard profile</option>}{editor.library.versions.map((version) => <option key={version.id} value={version.id}>{version.name}{version.id === editor.library.defaultId ? ' (Default)' : ''}</option>)}</select></label>
      <label className="form-field"><span>Version name</span><input maxLength={120} value={editor.name} disabled={locked} onChange={(event) => editor.setName(event.target.value)} /></label>
      <button className="button secondary" disabled={locked || !editor.selected || editor.selectedId === editor.library.defaultId} onClick={() => { void editor.makeDefault(); }}>{editor.selectedId && editor.selectedId === editor.library.defaultId ? 'Default resume' : 'Set saved version as default'}</button>
      <label className="button secondary">Import another PDF<input className="resume-file-input" type="file" accept="application/pdf,.pdf" disabled={locked} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void editor.importPdf(file); }} /></label>
    </div>
    <details className="resume-ai-card" aria-label="Tailor with AI"><summary>Ask AI to edit this resume</summary>
      <details open={!editor.job.description}><summary>Job context {editor.job.description ? '· description available' : '· add a description to use AI'}</summary><div className="field-grid"><label className="form-field"><span>Company</span><input value={editor.job.company} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, company: event.target.value })} /></label><label className="form-field"><span>Role</span><input value={editor.job.role} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, role: event.target.value })} /></label><label className="form-field span-two"><span>Full job description</span><textarea rows={7} maxLength={100000} value={editor.job.description} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, description: event.target.value })} placeholder="Paste the full job description if the application does not include it." /></label></div></details>
      <label className="form-field"><span>Optional instruction</span><textarea rows={2} maxLength={4000} value={editor.instruction} disabled={locked} onChange={(event) => editor.setInstruction(event.target.value)} placeholder="Emphasize my backend work and make the bullets more concise." /></label>
      <label className="form-field"><span>Edit scope</span><select value={editor.aiScope} disabled={locked} onChange={(event) => editor.setAiScope(event.target.value as 'document' | 'selection')}><option value="document">Whole resume</option><option value="selection">Selected text only</option></select></label>
      {editor.aiScope === 'selection' && <p className="field-hint">{editor.selection.length ? `${editor.selection.reduce((total, target) => total + target.text.length, 0)} characters selected. AI will change only that text.` : 'Highlight text in the document, then enter your instruction here.'}</p>}
      <label className="cloud-consent"><input type="checkbox" checked={editor.allowCloud} disabled={locked} onChange={(event) => editor.setAllowCloud(event.target.checked)} /> Allow Gemini to review this resume’s text and the full JD. The PDF file is not sent.</label>
      <button className="button primary" disabled={locked || !editor.allowCloud || !editor.job.description.trim()} onClick={() => { void editor.autoEdit(); }}>{busy === 'Preparing AI changes…' ? busy : 'Auto edit resume'}</button><p className="field-hint">Uses the selected resume. You review changes before accepting them.</p>
    </details>
    {proposal && <section className="resume-proposal" aria-label="Review AI changes"><h2>Review proposed changes</h2><p>{proposal.explanation}</p><ResumeChanges edits={proposal.edits} /><div className="resume-actions"><button className="button primary" onClick={editor.acceptProposal}>Accept changes</button><button className="button secondary" onClick={() => editor.setProposal(null)}>Reject changes</button></div></section>}
    <div className="resume-document-caption"><span>Click anywhere on the resume to edit. Select text to format it.</span><span>{documentText(editor.document).trim().split(/\s+/).filter(Boolean).length} words · Letter</span></div>
    <ResumeDocumentEditor key={editor.selectedId || 'new'} value={editor.document} disabled={locked} onChange={editor.change} onSelection={editor.setSelection} onReady={editor.onDocumentReady} />
    {pdf && <ResumePdfDialog pdf={pdf} onClose={editor.closePreview} />}
    {editor.confirmation && <ResumeConfirmDialog message={editor.confirmation} onResolve={editor.resolveConfirmation} />}
    <footer className="resume-studio-footer"><span role="status">{busy || (dirty ? 'Unsaved edits' : 'Ready')}</span><div className="resume-actions"><button className="button secondary" disabled={locked || !editor.documentReady} onClick={() => { void editor.preview(); }}>Print preview</button><button className="button secondary" disabled={locked || !editor.documentReady} onClick={() => { void editor.download(); }}>Download PDF</button><button className="button secondary" disabled={locked || !editor.documentReady || !editor.name.trim()} onClick={() => { void editor.save(); }}>Save new version</button>{editor.selected && <button className="button quiet" disabled={locked || !editor.documentReady || !editor.name.trim()} onClick={() => { void editor.save(true); }}>Replace selected version</button>}{editor.context && <button className="button primary" disabled={locked || !editor.documentReady} onClick={() => { void editor.useForApplication(); }}>Use for this application</button>}</div></footer>
  </main>;
}
