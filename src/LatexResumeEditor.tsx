import { useState } from 'react';
import { ResumePreview } from './ResumePreview';
import { useLatexPreview } from './useLatexPreview';
import { hasBaseLatexResume, useLatexResumeEditor } from './useLatexResumeEditor';
import { ResumeConfirmDialog } from './ResumeConfirmDialog';
import { resumePdfName } from './resumePdf';
import { useAiModel } from './ModelPicker';
import './resumeEditor.css';

function downloadFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function LatexResumeEditor({ uid }: { uid: string }) {
  const editor = useLatexResumeEditor(uid);
  const aiModel = useAiModel();
  const { draft, loaded, error, notice, context, update } = editor;
  const [allowCloud, setAllowCloud] = useState(false);
  const [switchDocument, setSwitchDocument] = useState<(() => void) | null>(null);
  const preview = useLatexPreview(draft.source, loaded, editor.built);
  const hasBaseResume = hasBaseLatexResume(draft.source);
  const saved = editor.library.versions.find((version) => version.id === draft.selectedId);
  const changeDocument = (change: () => void) => {
    if (draft.source === (saved?.latexSource ?? draft.template)) change();
    else setSwitchDocument(() => change);
  };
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
        {(draft.job.role || draft.job.company) && <p className="muted">{[draft.job.role, draft.job.company].filter(Boolean).join(' · ')}</p>}
      </div>
      <button className="button quiet" onClick={() => void editor.close()}>Close</button>
    </header>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status">{notice}</p>}
    <div className="resume-library-bar">
      <label className="form-field">
        <span>LaTeX version</span>
        <select value={draft.selectedId} disabled={Boolean(editor.action)} onChange={(event) => {
          const id = event.target.value;
          changeDocument(() => editor.openVersion(id));
        }}>
          <option value="">New resume from template</option>
          {editor.library.versions.filter((version) => version.latexSource).map((version) =>
            <option key={version.id} value={version.id}>{version.name}{version.id === editor.library.defaultId ? ' (Default)' : ''}</option>)}
        </select>
      </label>
      <label className="form-field">
        <span>Version name</span>
        <input value={draft.name} maxLength={120} onChange={(event) => update({ name: event.target.value })} />
      </label>
      <label className="button secondary">
        Import .tex template
        <input type="file" className="resume-file-input" accept=".tex" disabled={Boolean(editor.action)} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) changeDocument(() => void editor.importTemplate(file));
        }} />
      </label>
    </div>
    {switchDocument && <ResumeConfirmDialog message="Switch documents and discard the current changes? Save a named version first if you want to keep them." onResolve={(accepted) => {
      if (accepted) switchDocument();
      setSwitchDocument(null);
    }} />}
    <section className="resume-ai-card" aria-label="Tailor this resume for the job">
      <h2>Tailor this resume for the job</h2>
      <p className="field-hint">AI rewrites your full resume for this job as section JSON. It keeps your facts, dates, links, and the template header. The resume builder then makes the PDF. If your resume has no stored JSON yet, the parser turns your LaTeX source into JSON first.</p>
      <label className="form-field">
        <span>Instruction (optional)</span>
        <textarea rows={3} maxLength={4000} value={draft.instruction} onChange={(event) => update({ instruction: event.target.value })} placeholder="Emphasize experience that fits this job. Keep every fact true." />
      </label>
      <label className="cloud-consent">
        <input type="checkbox" checked={allowCloud} onChange={(event) => setAllowCloud(event.target.checked)} />
        Allow {aiModel.label} to use this resume's content and the job details.
      </label>
      <button className="button primary" disabled={!allowCloud || editor.generating || !hasBaseResume} onClick={() => void editor.generate()}>
        {editor.generating ? 'Tailoring resume…' : 'Tailor resume'}
      </button>
      {!hasBaseResume && <p className="field-hint">Open a saved LaTeX resume or import your .tex file first. To edit a DOCX or PDF resume, use the DOCX editor tab.</p>}
      {editor.generated && <p role="status">
        Your tailored resume is ready. You edited the source while the AI worked.
        {' '}<button className="button secondary" onClick={editor.loadGenerated}>Replace source with tailored resume</button>
      </p>}
    </section>
    <div className="latex-workspace">
      <section className="latex-pane latex-source" aria-label="LaTeX source">
        <header><label htmlFor="resume-tex">resume.tex</label></header>
        <textarea id="resume-tex" spellCheck={false} autoCapitalize="off" autoComplete="off" maxLength={100000}
          value={draft.source} onChange={(event) => update({ source: event.target.value })} />
      </section>
      <section className="latex-pane latex-pdf" aria-label="Compiled resume">
        <header>
          <span role="status">
            {preview.compiling ? 'Compiling…' : preview.error ? 'Preview failed' : preview.current ? 'Preview up to date' : draft.source.trim() ? 'Waiting to compile…' : 'Enter LaTeX to preview'}
          </span>
          <button className="button secondary" disabled={!draft.source.trim() || preview.compiling} onClick={preview.recompile}>Recompile</button>
        </header>
        {preview.error && <p className="notice error" role="alert">{preview.error}{preview.bytes && ' Showing the last successful preview.'}</p>}
        {preview.bytes && <ResumePreview bytes={preview.bytes} />}
      </section>
    </div>
    <footer className="resume-studio-footer">
      <span role="status">{editor.action || (editor.generating ? 'Tailoring resume…' : '')}</span>
      <div className="resume-actions">
        <button className="button quiet" disabled={!draft.source.trim()} onClick={() =>
          downloadFile(new Blob([draft.source], { type: 'text/plain' }), resumePdfName(draft.name).replace(/\.pdf$/, '.tex'))
        }>Download .tex</button>
        <button className="button secondary" disabled={!preview.current} onClick={() => {
          if (preview.current) downloadFile(new Blob([preview.current], { type: 'application/pdf' }), resumePdfName(draft.name));
        }}>Download PDF</button>
        <button className="button secondary" disabled={!preview.current || !draft.name.trim() || Boolean(editor.action)} onClick={() => {
          if (preview.current) void editor.save(preview.current);
        }}>Save new version</button>
        {!saved || saved.id === editor.library.defaultId ? null :
          <button className="button quiet" disabled={Boolean(editor.action)} onClick={() => void editor.makeDefault()}>Make saved version default</button>}
        {context && <button className="button primary" disabled={!preview.current || !draft.name.trim() || Boolean(editor.action)} onClick={() => {
          if (preview.current) void editor.useForApplication(preview.current);
        }}>Use for this application</button>}
      </div>
    </footer>
  </main>;
}
