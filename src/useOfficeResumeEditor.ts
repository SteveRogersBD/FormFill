import { useEffect, useRef, useState } from 'react';
import { loadProfile } from './data';
import { emptyProfile, type ResumeProfile } from './profile';
import { coverLetterDocument, starterCoverLetter, type CoverLetter } from './coverLetter';
import { loadResumeLibrary, loadResumeDocument, preserveUploadedResume, setDefaultResume, type ResumeLibrary, type ResumeVersion } from './resumeVersions';
import { loadResumeContext, attachApplicationResume, type ResumeEditorContext } from './resumeWorkspace';
import { documentFromProfile, documentFromText, type ResumeTextEdit } from './resumeDocument';
import { tailorOfficeResume } from './resumeTailoring';
import { loadCoverLetterLibrary, officeRequest, officeSession, type OfficeDocumentKind, type OfficeSession, type OfficeSnapshot } from './officeApi';
import type { OfficeDocumentHandle } from './OfficeDocumentEditor';
import { bytesToBase64 } from './binary';
import { resumePdfName, type ResumePdf } from './resumePdf';
import { diagnostic } from './diagnostics';

interface Proposal { explanation: string; edits: ResumeTextEdit[]; sourceText: string; }
type LetterJob = Pick<ResumeEditorContext, 'company' | 'role'>;
export function useOfficeResumeEditor(uid: string, kind: OfficeDocumentKind = 'resume') {
  const isLetter = kind === 'cover-letter';
  const documentLabel = isLetter ? 'cover letter' : 'resume';
  const initialName = isLetter ? 'Cover letter' : 'My resume';
  const loadLibrary = () => isLetter ? loadCoverLetterLibrary() : loadResumeLibrary(uid);
  const [library, setLibrary] = useState<ResumeLibrary>({ versions: [], defaultId: '' });
  const [session, setSession] = useState<OfficeSession | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState(initialName); const [baselineName, setBaselineName] = useState(initialName);
  const [baselineRevision, setBaselineRevision] = useState('');
  const [contentDirty, setContentDirty] = useState(false);
  const [context, setContext] = useState<ResumeEditorContext | null>(null);
  const [job, setJob] = useState({ company: '', role: '', description: '' });
  const [letterJob, setLetterJob] = useState<LetterJob>();
  const [instruction, setInstruction] = useState(''); const [allowCloud, setAllowCloud] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [generatingLetter, setGeneratingLetter] = useState(false);
  const letterRequest = useRef(false);
  const [loaded, setLoaded] = useState(false); const [ready, setReady] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const libraryRequest = useRef(0);
  const [pdf, setPdf] = useState<ResumePdf | null>(null); const [changes, setChanges] = useState(0);
  const [confirmation, setConfirmation] = useState(''); const answer = useRef<((accepted: boolean) => void) | null>(null);
  const editorRef = useRef<OfficeDocumentHandle>(null); const active = useRef(false); const mounted = useRef(true);
  const contextId = new URLSearchParams(location.search).get('context');
  const storageKey = `applyAiResumeDraft:${isLetter ? 'cover-letter' : 'office'}:${uid}:${contextId ?? 'library'}`;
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
  const refreshLibrary = async () => {
    const request = ++libraryRequest.current;
    try {
      const saved = await loadLibrary();
      if (mounted.current && request === libraryRequest.current) {
        setLibrary(saved);
        setLibraryError('');
      }
      return saved;
    } catch (reason) {
      if (!isLetter) throw reason;
      if (mounted.current && request === libraryRequest.current) setLibraryError('Couldn’t load saved cover letters.');
      diagnostic('office_library_load_failed', { kind, status: reason instanceof Error && 'status' in reason ? reason.status : undefined });
      return null;
    }
  };
  const openVersion = async (version: ResumeVersion | undefined) => {
    if (isLetter) {
      if (version) return officeSession('sessions', { kind, name: version.name, versionId: version.id });
      const profile = await loadProfile(uid) ?? emptyProfile();
      return officeSession('sessions', {
        kind,
        name: initialName,
        useTemplate: true,
        profile,
        document: coverLetterDocument(starterCoverLetter, profile),
      });
    }
    const profile = version?.profile ?? await loadProfile(uid) ?? emptyProfile();
    const document = version?.docxPath ? undefined : version ? await loadResumeDocument(version) : documentFromProfile(profile);
    return officeSession('sessions', { name: version?.name ?? 'My resume', profile, ...(version ? { versionId: version.id } : {}), ...(document ? { document } : {}) });
  };
  useEffect(() => {
    mounted.current = true;
    void run(`Opening ${documentLabel}…`, async () => {
      const jobContext = contextId ? await loadResumeContext(uid, contextId) : null;
      if (!mounted.current) return;
      setContext(jobContext);
      if (!isLetter) {
        const profile = await loadProfile(uid) ?? emptyProfile();
        await preserveUploadedResume(uid, profile);
      }
      const libraryTask = refreshLibrary();
      const [saved, restored] = await Promise.all([isLetter ? null : libraryTask, chrome.storage.session.get(storageKey)]);
      const draft = restored[storageKey] as { uid?: string; sessionId?: string; selectedId?: string; name?: string; baselineRevision?: string; baselineName?: string; dirty?: boolean; letterJob?: LetterJob } | undefined;
      const version = saved?.versions.find((item) => item.id === saved.defaultId) ?? saved?.versions[0];
      let opened: OfficeSession; let restoredDraft = false;
      try {
        if (draft?.uid !== uid || !draft.sessionId) throw new Error('No draft');
        opened = await officeSession(`sessions/${draft.sessionId}`);
        if (opened.kind !== kind) throw new Error('Different document type');
        restoredDraft = true;
      } catch { opened = await openVersion(version); }
      if (!mounted.current) return;
      setContext(jobContext); setJob({ company: jobContext?.company ?? '', role: jobContext?.role ?? '', description: jobContext?.description ?? '' });
      setSelectedId(restoredDraft ? draft?.selectedId ?? '' : version?.id ?? '');
      const title = opened.name;
      if (isLetter) setLetterJob(restoredDraft ? draft?.letterJob : version?.job);
      setName(restoredDraft ? draft?.name ?? title : title);
      setBaselineName(restoredDraft ? draft?.baselineName ?? title : title);
      setBaselineRevision(restoredDraft ? draft?.baselineRevision ?? opened.revision : opened.revision);
      setContentDirty(restoredDraft ? Boolean(draft?.dirty) : false); setSession(opened); setLoaded(true);
      diagnostic('office_editor_opened', { kind, restoredDraft, hasJob: Boolean(jobContext) });
    });
    return () => { mounted.current = false; answer.current?.(false); };
  }, [uid, contextId, kind]);
  useEffect(() => {
    if (!session || !loaded) return;
    void chrome.storage.session.set({ [storageKey]: { uid, sessionId: session.id, selectedId, name, baselineName, baselineRevision, dirty: contentDirty, ...(letterJob ? { letterJob } : {}) } }).catch(() => setError('The draft is saved on the server, but its reopen shortcut could not be kept. Save a named version before closing.'));
  }, [session, loaded, uid, storageKey, selectedId, name, baselineName, baselineRevision, contentDirty, letterJob]);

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
    if (current.current.dirty && !await confirmChange(`Close this editor? Your server draft will be preserved. Save a named version to add it to your ${documentLabel} library.`)) return;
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
    if (dirty && !await confirmChange(`Switch ${documentLabel} versions? Save a named version to find your current draft in the library.`)) return;
    await run(`Opening ${documentLabel}…`, async () => {
      if (ready) await snapshot();
      const version = library.versions.find((item) => item.id === id);
      if (!version && (!isLetter || id)) return;
      const opened = await openVersion(version);
      if (isLetter) setLetterJob(version?.job);
      setSession(opened); setSelectedId(id); setName(opened.name); setBaselineName(opened.name); setBaselineRevision(opened.revision); setContentDirty(false); setChanges(0); setProposal(null); setNotice('');
    });
  };
  const importFile = async (file: File) => {
    const allowed = isLetter ? /\.docx$/i : /\.(pdf|docx)$/i;
    if (!file.size || file.size > 10 * 1024 * 1024 || !allowed.test(file.name)) {
      setError(isLetter ? 'Choose a nonempty DOCX template up to 10 MB.' : 'Choose a nonempty DOCX or text-based PDF up to 10 MB.');
      return;
    }
    if (dirty && !await confirmChange(`Open a different ${documentLabel} document? Save a named version first to keep the current draft in your library.`)) return;
    await run(`Importing ${documentLabel}…`, async () => {
      if (ready) await snapshot();
      const title = file.name.replace(/\.(pdf|docx)$/i, '').slice(0, 120); const bytes = new Uint8Array(await file.arrayBuffer());
      let input: Record<string, unknown> = { name: title };
      if (/\.docx$/i.test(file.name)) input.data = bytesToBase64(bytes);
      else {
        const { extractResumeText, extractProfileFromText } = await import('./resumeParser');
        const text = await extractResumeText(bytes.slice().buffer);
        input = { ...input, document: documentFromText(text), profile: extractProfileFromText(text) };
      }
      if (isLetter) input = { ...input, kind, saveTemplate: true };
      const opened = await officeSession('sessions', input);
      if (isLetter) setLetterJob(undefined);
      setSession(opened); setSelectedId(''); setName(title); setBaselineName(title); setBaselineRevision(''); setContentDirty(true); setChanges(0); setProposal(null);
      setNotice(isLetter ? 'Template opened. New cover letters will use this DOCX.' : /\.pdf$/i.test(file.name) ? 'PDF text placed into the resume template. Review its content, spacing and page count before saving.' : 'DOCX opened with its existing layout. Save a new version to keep it in your library.');
    });
  };
  const autoEdit = () => run('Preparing AI changes…', async () => {
    if (!allowCloud) return;
    const source = await snapshot();
    const result = await tailorOfficeResume(source.targets, job, instruction);
    setProposal({ ...result, sourceText: JSON.stringify(source.targets) }); diagnostic('office_ai_proposed', { edits: result.edits.length });
  });

  const editLetterWithAi = async () => {
    if (!isLetter || !ready || !session || !instruction.trim() || letterRequest.current) return;
    letterRequest.current = true;
    setGeneratingLetter(true);
    setError('');
    setProposal(null);
    try {
      const [source, profile] = await Promise.all([snapshot(), loadProfile(uid)]);
      const result = await tailorOfficeResume(source.targets, job, instruction.trim(), profile ?? emptyProfile());
      if (mounted.current && current.current.session?.id === session.id) {
        setProposal({ ...result, sourceText: JSON.stringify(source.targets) });
      }
    } catch (reason) {
      if (mounted.current && current.current.session?.id === session.id) {
        setError(reason instanceof Error ? reason.message : 'Could not edit the cover letter.');
      }
    } finally {
      letterRequest.current = false;
      if (mounted.current) setGeneratingLetter(false);
    }
  };
  const acceptProposal = () => run('Applying reviewed changes…', async () => {
    if (!session || !proposal) return;
    const source = await snapshot();
    if (JSON.stringify(source.targets) !== proposal.sourceText) throw new Error(`The ${documentLabel} changed after this proposal. Reject it and generate a new one.`);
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
    await run(`Saving ${documentLabel} version…`, async () => {
      if (!session) return;
      const source = await snapshot();
      const sourceJob = isLetter && letterJob ? letterJob : job;
      const jobUrl = isLetter ? selected?.job?.url ?? context?.url : context?.url;
      const saved = await officeRequest(`sessions/${session.id}/save`, { name, ...(replace && selected ? { replaceId: selected.id, expectedUpdatedAt: selected.updatedAt } : {}), ...(jobUrl ? { job: { company: sourceJob.company, role: sourceJob.role, url: jobUrl } } : {}) }) as { id: string };
      await refreshLibrary(); setSelectedId(saved.id); setBaselineRevision(source.revision); setBaselineName(name); setContentDirty(false);
      setNotice(isLetter ? 'Cover letter saved as DOCX and PDF.' : 'DOCX and matching PDF saved. Your dashboard profile is unchanged.');
      diagnostic('office_version_saved', { kind, replaced: replace });
    });
  };
  const makeDefault = () => run('Updating default…', async () => { if (!selected) return; await setDefaultResume(uid, selected.id); setLibrary((value) => ({ ...value, defaultId: selected.id })); setNotice(`“${selected.name}” is now the default saved resume.`); });

  const openGeneratedLetter = async (letter: CoverLetter, profile: ResumeProfile, generatedJob: LetterJob) => {
    if (!isLetter) return;
    if (dirty && !await confirmChange('Open the generated cover letter as a new draft? Save a version first to keep the current draft in your library.')) return;
    await run('Opening generated cover letter…', async () => {
      if (ready) await snapshot();
      const title = [generatedJob.company.trim(), 'Cover letter'].filter(Boolean).join(' · ').slice(0, 120);
      const opened = await officeSession('sessions', {
        kind,
        name: title,
        profile,
        document: coverLetterDocument(letter, profile),
      });
      setSession(opened);
      setLetterJob({ company: generatedJob.company, role: generatedJob.role });
      setSelectedId('');
      setName(title);
      setBaselineName(title);
      setBaselineRevision('');
      setContentDirty(true);
      setChanges(0);
      setNotice('Draft opened. Review it in the editor before saving.');
    });
  };
  const retryEditor = async () => {
    if (dirty && !await confirmChange('Reopen the last preserved server draft? Edits that have not reached the server may be lost.')) return;
    await run('Reopening document…', async () => { if (!session) return; setSession(await officeSession(`sessions/${session.id}`)); setGeneration((value) => value + 1); setChanges(0); });
  };
  const exportFile = async (format: 'pdf' | 'docx') => {
    if (!session) throw new Error(`Open a ${documentLabel} first.`);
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
    if (!await attachApplicationResume(context, attachment)) {
      setNotice('PDF selected for this application. Press Autofill when a resume field is available, or download it for manual upload.');
      return;
    }
    setNotice('PDF attached. Save a named version separately to keep this draft in your library.'); diagnostic('office_resume_attached', { bytes: bytes.length });
  });
  return { library, libraryError, refreshLibrary, session, generation, selectedId, selected, name, job, context, instruction, allowCloud, proposal, loaded, ready, busy, error, notice, dirty, pdf, confirmation, editorRef, setName, setJob, setInstruction, setAllowCloud, setReady, setError, setProposal, resolveConfirmation, chooseVersion, importFile, autoEdit, editLetterWithAi, generatingLetter, acceptProposal, undoAi, save, makeDefault, openGeneratedLetter, retryEditor, download, preview, closePreview: () => setPdf(null), useForApplication, close, changed: () => { setContentDirty(true); setChanges((count) => count + 1); setNotice(''); } };
}
