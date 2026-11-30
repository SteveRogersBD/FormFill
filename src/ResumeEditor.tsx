import { ProfileFieldsEditor } from './ProfileFieldsEditor';
import { WorkExperienceEditor } from './WorkExperienceEditor';
import { PROFILE_SECTIONS } from './profile';
import { ResumePreview } from './ResumePreview';
import { ResumeChanges } from './ResumeChanges';
import { useResumeEditor } from './useResumeEditor';
import './resumeEditor.css';

const contentSections = PROFILE_SECTIONS.filter((section) => section.id !== 'employment').map((section) => ({
  ...section,
  fields: section.fields.filter((field) => !['streetAddress', 'postalCode', 'targetRole', 'currentTitle', 'currentCompany'].includes(field)),
}));

export function ResumeEditor({ uid }: { uid: string }) {
  const editor = useResumeEditor(uid);
  const { loaded, busy, draft, proposal, pdf, dirty } = editor;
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
    <section className="resume-ai-card" aria-label="Tailor with AI">
      <details open={!editor.job.description}><summary>Job context {editor.job.description ? '· description available' : '· add a description to use AI'}</summary><div className="field-grid"><label className="form-field"><span>Company</span><input value={editor.job.company} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, company: event.target.value })} /></label><label className="form-field"><span>Role</span><input value={editor.job.role} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, role: event.target.value })} /></label><label className="form-field span-two"><span>Full job description</span><textarea rows={7} maxLength={100000} value={editor.job.description} disabled={locked} onChange={(event) => editor.setJob({ ...editor.job, description: event.target.value })} placeholder="Paste the full job description if the application does not include it." /></label></div></details>
      <label className="form-field"><span>Optional instruction</span><textarea rows={2} maxLength={4000} value={editor.instruction} disabled={locked} onChange={(event) => editor.setInstruction(event.target.value)} placeholder="Emphasize my backend work and make the bullets more concise." /></label>
      <label className="cloud-consent"><input type="checkbox" checked={editor.allowCloud} disabled={locked} onChange={(event) => editor.setAllowCloud(event.target.checked)} /> Allow Gemini to review this resume’s text and the full JD. The PDF file is not sent.</label>
      <button className="button primary" disabled={locked || !editor.allowCloud || !editor.job.description.trim()} onClick={() => { void editor.autoEdit(); }}>{busy === 'Preparing AI changes…' ? busy : 'Auto edit resume'}</button><p className="field-hint">Uses the selected resume. You review changes before accepting them.</p>
      <button className="button quiet" disabled={locked || !editor.allowCloud || (!editor.selected && !editor.importedPdf)} onClick={() => { void editor.readPdfWithAI(); }}>Read PDF with AI</button><p className="field-hint">Use this if editable content is missing details from your original PDF.</p>
    </section>
    {proposal && <section className="resume-proposal" aria-label="Review AI changes"><h2>Review proposed changes</h2><p>{proposal.explanation}</p><ResumeChanges before={draft} after={proposal.profile} /><div className="resume-actions"><button className="button primary" onClick={editor.acceptProposal}>Accept changes</button><button className="button secondary" onClick={() => editor.setProposal(null)}>Reject changes</button></div></section>}
    <div className="resume-editor-layout">
      <section aria-label="Edit resume content" className="resume-content-editor"><header><h2>Resume content</h2><button className="button quiet compact" disabled={locked || !editor.history.length} onClick={editor.undo}>Undo last edit</button></header><p className="field-hint">{dirty ? 'Unsaved edits · clean PDF template' : editor.selected ? 'Original saved PDF · editing switches to a clean PDF template' : 'Clean PDF template'} · Your dashboard profile stays unchanged.</p><fieldset disabled={locked}>{PROFILE_SECTIONS.filter((section) => section.id !== 'employment').map((section) => <details className="resume-content-section" key={section.id} open={section.id === 'experience'}><summary>{section.title}</summary>{section.id === 'experience' ? <WorkExperienceEditor value={draft.workExperience} onChange={(entries) => editor.change({ ...draft, workExperience: entries })} /> : <ProfileFieldsEditor fields={section.fields} profile={draft} onChange={editor.changeField} />}</details>)}</fieldset></section>
      <div>{editor.previewError && <p className="notice error" role="alert">{editor.previewError}</p>}<ResumePreview bytes={pdf?.bytes ?? null} /></div>
    </div>
    <footer className="resume-studio-footer"><span role="status">{busy || (dirty ? 'Unsaved edits' : 'Ready')}{!busy && !pdf ? ' · preparing PDF' : ''}</span><div className="resume-actions"><button className="button secondary" disabled={locked || !pdf} onClick={editor.download}>Download PDF</button><button className="button secondary" disabled={locked || !pdf || !editor.name.trim()} onClick={() => { void editor.save(); }}>Save new version</button>{editor.selected && <button className="button quiet" disabled={locked || !pdf || !editor.name.trim()} onClick={() => { void editor.save(true); }}>Replace selected version</button>}{editor.context && <button className="button primary" disabled={locked || !pdf} onClick={() => { void editor.useForApplication(); }}>Use for this application</button>}</div></footer>
  </main>;
}
