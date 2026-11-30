import { useEffect, useRef, useState } from 'react';
import { loadProfile } from './data';
import { emptyProfile } from './profile';
import { loadResumeLibrary, loadResumeDocument, preserveUploadedResume, setDefaultResume, type ResumeLibrary, type ResumeVersion } from './resumeVersions';
import { loadResumeContext, chooseApplicationResume, type ResumeEditorContext } from './resumeWorkspace';
import { documentFromProfile, documentFromText, type ResumeTextEdit } from './resumeDocument';
import { tailorOfficeResume } from './resumeTailoring';
import { officeRequest, officeSession, type OfficeSession, type OfficeSnapshot } from './officeApi';
import type { OfficeDocumentHandle } from './OfficeDocumentEditor';
import { bytesToBase64 } from './binary';
import { resumePdfName, type ResumePdf } from './resumePdf';
import type { ApplicationScan } from './applicationPage';
import { diagnostic } from './diagnostics';

interface Proposal { explanation: string; edits: ResumeTextEdit[]; sourceText: string; }
export function useOfficeResumeEditor(uid: string) {
  const [library, setLibrary] = useState<ResumeLibrary>({ versions: [], defaultId: '' });
  const [session, setSession] = useState<OfficeSession | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState('My resume'); const [baselineName, setBaselineName] = useState('My resume');
  const [baselineRevision, setBaselineRevision] = useState('');
  const [contentDirty, setContentDirty] = useState(false);
  const [context, setContext] = useState<ResumeEditorContext | null>(null);
  const [job, setJob] = useState({ company: '', role: '', description: '' });
  const [instruction, setInstruction] = useState(''); const [allowCloud, setAllowCloud] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [loaded, setLoaded] = useState(false); const [ready, setReady] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [pdf, setPdf] = useState<ResumePdf | null>(null); const [changes, setChanges] = useState(0);
  const [confirmation, setConfirmation] = useState(''); const answer = useRef<((accepted: boolean) => void) | null>(null);
  const editorRef = useRef<OfficeDocumentHandle>(null); const active = useRef(false); const mounted = useRef(true);
  const contextId = new URLSearchParams(location.search).get('context');
  const storageKey = `applyAiResumeDraft:office:${uid}:${contextId ?? 'library'}`;
  const dirty = contentDirty || name !== baselineName;
  const selected = library.versions.find((version) => version.id === selectedId);
  const current = useRef({ busy, dirty, context, session }); current.current = { busy, dirty, context, session };
  const confirmChange = (message: string) => { if (answer.current) return Promise.resolve(false); setConfirmation(message); return new Promise<boolean>((resolve) => { answer.current = resolve; }); };
  const resolveConfirmation = (accepted: boolean) => { answer.current?.(accepted); answer.current = null; setConfirmation(''); };
  const run = async (label: string, work: () => Promise<void>) => {
    if (active.current) return;
    active.current = true; setBusy(label); setError('');
    try { await work(); }
    catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'The document action failed. Your draft is preserved.'); diagnostic('office_action_failed', { action: label }); }
    finally { active.current = false; if (mounted.current) setBusy(''); }
  };
  const openVersion = async (version: ResumeVersion | undefined) => {
    const profile = version?.profile ?? await loadProfile(uid) ?? emptyProfile();
    const document = version?.docxPath ? undefined : version ? await loadResumeDocument(version) : documentFromProfile(profile);
    return officeSession('sessions', { name: version?.name ?? 'My resume', profile, ...(version ? { versionId: version.id } : {}), ...(document ? { document } : {}) });
  };
  useEffect(() => {
    mounted.current = true;
    void run('Opening resume…', async () => {
      const profile = await loadProfile(uid) ?? emptyProfile(); await preserveUploadedResume(uid, profile);
      const [saved, jobContext, restored] = await Promise.all([loadResumeLibrary(uid), contextId ? loadResumeContext(uid, contextId) : null, chrome.storage.session.get(storageKey)]);
      const draft = restored[storageKey] as { uid?: string; sessionId?: string; selectedId?: string; name?: string; baselineRevision?: string; baselineName?: string; dirty?: boolean } | undefined;
      const version = saved.versions.find((item) => item.id === saved.defaultId) ?? saved.versions[0];
      let opened: OfficeSession; let restoredDraft = false;
      try {
        if (draft?.uid !== uid || !draft.sessionId) throw new Error('No draft');
        opened = await officeSession(`sessions/${draft.sessionId}`); restoredDraft = true;
      } catch { opened = await openVersion(version); }
      if (!mounted.current) return;
      setLibrary(saved); setContext(jobContext); setJob({ company: jobContext?.company ?? '', role: jobContext?.role ?? '', description: jobContext?.description ?? '' });
      setSelectedId(restoredDraft ? draft?.selectedId ?? '' : version?.id ?? '');
      setName(restoredDraft ? draft?.name ?? opened.name : opened.name);
      setBaselineName(restoredDraft ? draft?.baselineName ?? opened.name : opened.name);
      setBaselineRevision(restoredDraft ? draft?.baselineRevision ?? opened.revision : opened.revision);
      setContentDirty(restoredDraft ? Boolean(draft?.dirty) : false); setSession(opened); setLoaded(true);
      diagnostic('office_editor_opened', { restoredDraft, versions: saved.versions.length, hasJob: Boolean(jobContext) });
    });
    return () => { mounted.current = false; answer.current?.(false); };
  }, [uid, contextId]);
  useEffect(() => {
    if (!session || !loaded) return;
    void chrome.storage.session.set({ [storageKey]: { uid, sessionId: session.id, selectedId, name, baselineName, baselineRevision, dirty: contentDirty } }).catch(() => setError('The draft is saved on the server, but its reopen shortcut could not be kept. Save a named version before closing.'));
  }, [session, loaded, uid, storageKey, selectedId, name, baselineName, baselineRevision, contentDirty]);

  const snapshot = async (): Promise<OfficeSnapshot> => {
    if (!session || !editorRef.current || !ready) throw new Error('Wait for the document editor to load.');
    return await officeRequest(`sessions/${session.id}/snapshot`, await editorRef.current.exportDocx()) as OfficeSnapshot;
  };
  useEffect(() => {
    if (!ready || !changes || busy || proposal) return;
    const timer = setTimeout(() => { void run('Preserving draft…', async () => {
      const saved = await snapshot(); diagnostic('office_draft_preserved', { paragraphs: saved.targets.length });
    }); }, 3500);
    return () => clearTimeout(timer);
  // Changes are debounced after typing; completing a preservation must not
  // schedule another export without a subsequent document change.
  }, [changes, ready, session?.id, proposal]);

  const close = async () => {
    if (active.current) return;
    if (current.current.dirty && !await confirmChange('Close this editor? Your server draft will be preserved. Save a named version to add it to your resume library.')) return;
    await run('Preserving draft…', async () => {
      if (ready && session) await snapshot();
      const jobContext = current.current.context;
      if (jobContext && window.parent !== window) window.parent.postMessage({ type: 'APPLYAI_RESUME_CLOSED', contextId: jobContext.id }, new URL(jobContext.url).origin);
      else window.close();
    });
  };
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => {
    const listener = (event: MessageEvent) => { const jobContext = current.current.context; if (jobContext && event.source === window.parent && event.origin === new URL(jobContext.url).origin && event.data?.type === 'APPLYAI_RESUME_CLOSE_REQUEST' && event.data.contextId === jobContext.id) void closeRef.current(); };
    const beforeUnload = (event: BeforeUnloadEvent) => { if (current.current.dirty || current.current.busy) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('message', listener); window.addEventListener('beforeunload', beforeUnload);
    return () => { window.removeEventListener('message', listener); window.removeEventListener('beforeunload', beforeUnload); };
  }, []);

  const chooseVersion = async (id: string) => {
    if (dirty && !await confirmChange('Switch resumes? Your current draft will remain on the server, but save a named version to find it in the library.')) return;
    await run('Opening resume…', async () => {
      if (ready) await snapshot();
      const version = library.versions.find((item) => item.id === id); if (!version) return;
      const opened = await openVersion(version);
      setSession(opened); setSelectedId(id); setName(version.name); setBaselineName(version.name); setBaselineRevision(opened.revision); setContentDirty(false); setChanges(0); setProposal(null); setNotice('');
    });
  };
  const importFile = async (file: File) => {
    if (!file.size || file.size > 10 * 1024 * 1024 || !/\.(pdf|docx)$/i.test(file.name)) { setError('Choose a nonempty DOCX or text-based PDF up to 10 MB.'); return; }
    if (dirty && !await confirmChange('Import another resume? Save a named version first if you want to keep the current draft in your library.')) return;
    await run('Importing resume…', async () => {
      if (ready) await snapshot();
      const title = file.name.replace(/\.(pdf|docx)$/i, '').slice(0, 120); const bytes = new Uint8Array(await file.arrayBuffer());
      let input: Record<string, unknown> = { name: title };
      if (/\.docx$/i.test(file.name)) input.data = bytesToBase64(bytes);
      else {
        const { extractResumeText, extractProfileFromText } = await import('./resumeParser');
        const text = await extractResumeText(bytes.slice().buffer);
        input = { ...input, document: documentFromText(text), profile: extractProfileFromText(text) };
      }
      const opened = await officeSession('sessions', input);
      setSession(opened); setSelectedId(''); setName(title); setBaselineName(title); setBaselineRevision(''); setContentDirty(true); setChanges(0); setProposal(null);
      setNotice(/\.pdf$/i.test(file.name) ? 'PDF text placed into the resume template. Review its content, spacing and page count before saving.' : 'DOCX opened with its existing layout. Save a new version to keep it in your library.');
    });
  };
  const autoEdit = () => run('Preparing AI changes…', async () => {
    if (!allowCloud) return;
    const source = await snapshot();
    const result = await tailorOfficeResume(source.targets, job, instruction);
    setProposal({ ...result, sourceText: JSON.stringify(source.targets) }); diagnostic('office_ai_proposed', { edits: result.edits.length });
  });
  const acceptProposal = () => run('Applying reviewed changes…', async () => {
    if (!session || !proposal) return;
    const source = await snapshot();
    if (JSON.stringify(source.targets) !== proposal.sourceText) throw new Error('The resume changed after this proposal. Reject it and generate a new one.');
    const updated = await officeSession(`sessions/${session.id}/revise`, { revision: source.revision, edits: proposal.edits });
    setSession(updated); setProposal(null); setContentDirty(true); setChanges(0); setNotice('AI changes applied. Use Undo AI change below to restore the document before this revision.');
  });
  const undoAi = async () => {
    if (!await confirmChange('Restore the document from before the last AI change, including its formatting? Manual text changes after that revision must be undone in the editor first.')) return;
    await run('Undoing AI change…', async () => {
      if (!session) return;
      await snapshot(); setSession(await officeSession(`sessions/${session.id}/undo`, {})); setContentDirty(true); setChanges(0); setNotice('The previous document was restored.');
    });
  };
  const save = async (replace = false) => {
    if (replace && (!selected || !await confirmChange(`Replace “${selected.name}”? Save a new version to keep both.`))) return;
    await run('Saving resume version…', async () => {
      if (!session) return;
      const source = await snapshot();
      const saved = await officeRequest(`sessions/${session.id}/save`, { name, ...(replace && selected ? { replaceId: selected.id, expectedUpdatedAt: selected.updatedAt } : {}), ...(context ? { job: { company: job.company, role: job.role, url: context.url } } : {}) }) as { id: string };
      setLibrary(await loadResumeLibrary(uid)); setSelectedId(saved.id); setBaselineRevision(source.revision); setBaselineName(name); setContentDirty(false); setNotice('DOCX and matching PDF saved. Your dashboard profile is unchanged.'); diagnostic('office_version_saved', { replaced: replace });
    });
  };
  const makeDefault = () => run('Updating default…', async () => { if (!selected) return; await setDefaultResume(uid, selected.id); setLibrary((value) => ({ ...value, defaultId: selected.id })); setNotice(`“${selected.name}” is now the default saved resume.`); });
  const retryEditor = async () => {
    if (dirty && !await confirmChange('Reopen the last preserved server draft? Edits that have not reached the server may be lost.')) return;
    await run('Reopening document…', async () => { if (!session) return; setSession(await officeSession(`sessions/${session.id}`)); setGeneration((value) => value + 1); setChanges(0); });
  };
  const exportFile = async (format: 'pdf' | 'docx') => {
    if (!session) throw new Error('Open a resume first.');
    await snapshot(); return await officeRequest(`sessions/${session.id}/file/${format}`, undefined, true) as Uint8Array;
  };
  const download = (format: 'pdf' | 'docx') => run(`Creating ${format.toUpperCase()}…`, async () => {
    const bytes = await exportFile(format); const url = URL.createObjectURL(new Blob([bytes], { type: format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    const link = document.createElement('a'); link.href = url; link.download = resumePdfName(name).replace(/\.pdf$/, `.${format}`); link.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  const preview = () => run('Preparing print preview…', async () => setPdf({ bytes: await exportFile('pdf'), name: resumePdfName(name) }));
  const useForApplication = () => run('Attaching resume…', async () => {
    if (!context) return;
    const bytes = await exportFile('pdf'); const attachment = { name: resumePdfName(name), data: bytesToBase64(bytes) };
    await chooseApplicationResume(context, attachment);
    if (!context.resumeField) { setNotice('PDF selected for this application. Press Autofill when a resume field is available, or download it for manual upload.'); return; }
    const scan = await chrome.tabs.sendMessage(context.tabId, { type: 'APPLYAI_SCAN_FIELDS' }, { frameId: context.resumeField.frameId }) as ApplicationScan;
    const candidates = scan.fields.filter((field) => field.type === 'file' && /\b(resume|cv|curriculum)\b/i.test(field.label));
    const target = candidates.find((field) => field.id === context.resumeField!.id) ?? (candidates.length === 1 ? candidates[0] : undefined);
    if (!target || (await chrome.tabs.get(context.tabId)).url !== context.url) throw new Error('The application or upload field changed. Reopen the editor or download the PDF for manual upload.');
    const result = await chrome.tabs.sendMessage(context.tabId, { type: 'APPLYAI_FILL_FIELDS', values: {}, resume: { fieldId: target.id, ...attachment } }, { frameId: context.resumeField.frameId }) as { filled?: number; failed?: string[] };
    if (!result?.filled || result.failed?.includes(target.id)) throw new Error('The site did not accept the PDF. Your selection is preserved; download it and upload manually.');
    setNotice('PDF attached. Save a named version separately to keep this draft in your library.'); diagnostic('office_resume_attached', { bytes: bytes.length });
  });
  return { library, session, generation, selectedId, selected, name, job, context, instruction, allowCloud, proposal, loaded, ready, busy, error, notice, dirty, pdf, confirmation, editorRef, setName, setJob, setInstruction, setAllowCloud, setReady, setError, setProposal, resolveConfirmation, chooseVersion, importFile, autoEdit, acceptProposal, undoAi, save, makeDefault, retryEditor, download, preview, closePreview: () => setPdf(null), useForApplication, close, changed: () => { setContentDirty(true); setChanges((count) => count + 1); setNotice(''); } };
}
