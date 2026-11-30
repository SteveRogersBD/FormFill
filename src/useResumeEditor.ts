import { useCallback, useEffect, useRef, useState } from 'react';
import { emptyProfile, resumeProfileSchema, type ResumeProfile } from './profile';
import { loadProfile } from './data';
import { loadResumeDocument, loadResumeLibrary, preserveUploadedResume, saveResumeVersion, setDefaultResume, type ResumeLibrary } from './resumeVersions';
import { loadResumeContext, chooseApplicationResume, type ResumeEditorContext } from './resumeWorkspace';
import { resumePdfName, type ResumePdf } from './resumePdf';
import { documentFromProfile, documentFromText, resumeDocumentSchema, type ResumeDocument, type ResumeTextTarget } from './resumeDocument';
import type { ResumeDocumentHandle } from './ResumeDocumentEditor';
import { bytesToBase64 } from './binary';
import { tailorResume, type ResumeProposal } from './resumeTailoring';
import type { ApplicationScan } from './applicationPage';
import { diagnostic } from './diagnostics';

export function useResumeEditor(uid: string) {
  const [library, setLibrary] = useState<ResumeLibrary>({ versions: [], defaultId: '' });
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<ResumeProfile>(emptyProfile);
  const [document, setDocument] = useState<ResumeDocument>(() => documentFromProfile(emptyProfile()));
  const [baseline, setBaseline] = useState<ResumeDocument>(() => documentFromProfile(emptyProfile()));
  const [name, setName] = useState('My resume');
  const [context, setContext] = useState<ResumeEditorContext | null>(null);
  const [job, setJob] = useState({ company: '', role: '', description: '' });
  const [instruction, setInstruction] = useState('');
  const [allowCloud, setAllowCloud] = useState(false);
  const [proposal, setProposal] = useState<ResumeProposal | null>(null);
  const [selection, setSelection] = useState<ResumeTextTarget[]>([]);
  const [aiScope, setAiScope] = useState<'document' | 'selection'>('document');
  const documentEditor = useRef<ResumeDocumentHandle | null>(null);
  const [documentReady, setDocumentReady] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const confirmationAnswer = useRef<((accepted: boolean) => void) | null>(null);
  const [pdf, setPdf] = useState<ResumePdf | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const contextId = new URLSearchParams(location.search).get('context');
  const dirty = JSON.stringify(document) !== JSON.stringify(baseline);
  const selected = library.versions.find((version) => version.id === selectedId);
  const state = useRef({ busy, dirty, context });
  state.current = { busy, dirty, context };

  const confirmChange = (message: string): Promise<boolean> => {
    if (confirmationAnswer.current) return Promise.resolve(false);
    setConfirmation(message);
    return new Promise((resolve) => { confirmationAnswer.current = resolve; });
  };

  const resolveConfirmation = (accepted: boolean) => {
    confirmationAnswer.current?.(accepted); confirmationAnswer.current = null; setConfirmation('');
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const profile = await loadProfile(uid) ?? emptyProfile();
      await preserveUploadedResume(uid, profile);
      const [saved, jobContext] = await Promise.all([loadResumeLibrary(uid), contextId ? loadResumeContext(uid, contextId) : null]);
      const version = saved.versions.find((item) => item.id === saved.defaultId) ?? saved.versions[0];
      let content = version?.profile ?? profile;
      let conversionWarning = '';
      let editable = version ? await loadResumeDocument(version).catch(() => {
        conversionWarning = 'The original PDF could not be converted to editable text. This document starts from the saved resume profile; review it and add any missing content manually, or import a text-based PDF.';
        return documentFromProfile(version.profile);
      }) : documentFromProfile(profile);
      let originalDocument = editable;
      let title = version?.name ?? 'My resume';
      let selected = version?.id ?? '';
      if (contextId) {
        const key = `applyAiResumeDraft:${contextId}`;
        const restored = (await chrome.storage.session.get(key))[key] as { uid?: unknown; profile?: unknown; document?: unknown; selectedId?: unknown; name?: unknown } | undefined;
        const parsed = resumeProfileSchema.safeParse(restored?.profile);
        const restoredDocument = resumeDocumentSchema.safeParse(restored?.document);
        if (restored?.uid === uid && parsed.success && restoredDocument.success && typeof restored.selectedId === 'string' && (restored.selectedId === '' || saved.versions.some((item) => item.id === restored.selectedId))) {
          content = parsed.data; selected = restored.selectedId;
          editable = restoredDocument.data;
          title = typeof restored.name === 'string' ? restored.name.slice(0, 120) : title;
        }
      }
      if (selected && selected !== version?.id) originalDocument = await loadResumeDocument(saved.versions.find((item) => item.id === selected)!);
      if (cancelled) return;
      setLibrary(saved); setSelectedId(selected); setDraft(content); setDocument(editable); setBaseline(selected ? originalDocument : documentFromProfile(profile)); setName(title); setContext(jobContext);
      setJob({ company: jobContext?.company ?? '', role: jobContext?.role ?? '', description: jobContext?.description ?? '' });
      setLoaded(true);
      if (conversionWarning) setError(conversionWarning);
      diagnostic('resume_editor_loaded', { versions: saved.versions.length, hasJob: Boolean(jobContext) });
    })().catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load your resumes.'); });
    return () => { cancelled = true; };
  }, [uid, contextId]);

  const onDocumentReady = useCallback((handle: ResumeDocumentHandle | null) => {
    documentEditor.current = handle; setDocumentReady(Boolean(handle));
    if (handle && !state.current.dirty) {
      const normalized = handle.getDocument();
      setDocument(normalized); setBaseline(normalized);
    }
  }, []);

  useEffect(() => {
    if (!loaded || !contextId) return;
    const timer = setTimeout(() => {
      void chrome.storage.session.set({ [`applyAiResumeDraft:${contextId}`]: { uid, selectedId, name, profile: draft, document } }).catch(() => setError('This temporary draft could not be preserved. Save a version or download the PDF before closing.'));
    }, 300);
    return () => clearTimeout(timer);
  }, [uid, contextId, selectedId, name, draft, document, loaded]);

  const close = async () => {
    if (state.current.busy) return;
    if (state.current.dirty && !await confirmChange('Close this editor? Unsaved changes are not in your resume library. Application drafts remain available during this browser session.')) return;
    if (state.current.context && window.parent !== window) window.parent.postMessage({ type: 'APPLYAI_RESUME_CLOSED', contextId: state.current.context.id }, new URL(state.current.context.url).origin);
    else window.close();
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const current = state.current.context;
      if (current && event.source === window.parent && event.origin === new URL(current.url).origin && event.data?.contextId === current.id && event.data?.type === 'APPLYAI_RESUME_CLOSE_REQUEST') close();
    };
    const beforeUnload = (event: BeforeUnloadEvent) => { if (state.current.dirty || state.current.busy) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('message', onMessage); window.addEventListener('beforeunload', beforeUnload);
    return () => { window.removeEventListener('message', onMessage); window.removeEventListener('beforeunload', beforeUnload); confirmationAnswer.current?.(false); };
  }, []);

  const chooseVersion = async (id: string) => {
    if (busy || (dirty && !await confirmChange('Switch resumes and discard the current unsaved edits?'))) return;
    const version = library.versions.find((item) => item.id === id);
    if (!version) return;
    setBusy('Opening resume…'); setError('');
    try {
      const editable = await loadResumeDocument(version);
      setPdf(null); setSelectedId(id); setDraft(version.profile); setDocument(editable); setBaseline(editable); setName(version.name); setProposal(null); setSelection([]); setNotice('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not open this resume.'); }
    finally { setBusy(''); }
  };

  const change = (next: ResumeDocument) => {
    setPdf(null); setDocument(next); setProposal(null); setNotice('');
  };

  const importPdf = async (file: File) => {
    if (busy || (dirty && !await confirmChange('Import another PDF and discard the current unsaved edits?'))) return;
    if (!file.size || file.size > 10 * 1024 * 1024 || !/\.pdf$/i.test(file.name)) { setError('Choose a nonempty PDF up to 10 MB.'); return; }
    setBusy('Reading PDF…'); setError(''); setNotice('');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { extractResumeText, extractProfileFromText } = await import('./resumeParser');
      const text = await extractResumeText(bytes.slice().buffer);
      const content = extractProfileFromText(text);
      setSelectedId(''); setDraft(content); setDocument(documentFromText(text)); setBaseline(documentFromProfile(emptyProfile())); setName(file.name.replace(/\.pdf$/i, '').slice(0, 120)); setProposal(null); setSelection([]);
      setNotice('PDF text imported locally. Click directly on the resume to edit text and formatting, then save a version to keep it.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not import this PDF.'); }
    finally { setBusy(''); }
  };

  const autoEdit = async () => {
    if (busy || !allowCloud) return;
    if (aiScope === 'selection' && !selection.length) { setError('Select text in the resume before asking AI to edit the selection.'); return; }
    setBusy('Preparing AI changes…'); setError(''); setNotice(''); setProposal(null);
    try { setProposal(await tailorResume(document, job, instruction, aiScope === 'selection' ? selection : undefined)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'AI could not edit this resume. Your draft is unchanged.'); }
    finally { setBusy(''); }
  };

  const acceptProposal = () => {
    if (!proposal || busy) return;
    change(proposal.document); setNotice('AI changes accepted in your document. Use Undo to restore the previous text.');
  };

  const save = async (replace = false) => {
    if (busy || !documentEditor.current || proposal) return;
    if (replace && (!selected || !await confirmChange(`Replace “${selected.name}” with this draft? Save a new version to keep both.`))) return;
    setBusy('Saving resume…'); setError(''); setNotice('');
    try {
      const pdf = await documentEditor.current.exportPdf(name);
      const version = await saveResumeVersion(uid, { name, profile: draft, document, file: new File([pdf.bytes], resumePdfName(name), { type: 'application/pdf' }), ...(context ? { job: { company: job.company, role: job.role, url: context.url } } : {}), ...(replace && selected ? { replace: selected } : {}) });
      const saved = await loadResumeLibrary(uid);
      setPdf(null); setLibrary(saved); setSelectedId(version.id); setDraft(version.profile); setBaseline(document); setName(version.name); setSelection([]); setNotice('Resume text, formatting and PDF saved. Your dashboard profile is unchanged.');
      diagnostic('resume_version_saved', { replaced: replace, versions: saved.versions.length });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save the version. Your draft is still here.'); }
    finally { setBusy(''); }
  };

  const makeDefault = async () => {
    if (!selected || busy) return;
    setBusy('Updating default…'); setError('');
    try {
      await setDefaultResume(uid, selected.id);
      setLibrary((current) => ({ ...current, defaultId: selected.id }));
      setNotice(`“${selected.name}” is the default saved version. ${dirty ? 'Save your current edits separately; they are not part of that version yet.' : 'New applications will use it unless you choose another resume.'}`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not change the default resume.'); }
    finally { setBusy(''); }
  };

  const download = async () => {
    if (!documentEditor.current || busy || proposal) return;
    setBusy('Creating PDF…'); setError('');
    try {
      const pdf = await documentEditor.current.exportPdf(name);
      const url = URL.createObjectURL(new Blob([pdf.bytes], { type: 'application/pdf' }));
      const link = window.document.createElement('a'); link.href = url; link.download = resumePdfName(name); link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not export the document.'); }
    finally { setBusy(''); }
  };

  const preview = async () => {
    if (!documentEditor.current || busy || proposal) return;
    setBusy('Preparing print preview…'); setError('');
    try { setPdf(await documentEditor.current.exportPdf(name)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create the print preview.'); }
    finally { setBusy(''); }
  };

  const useForApplication = async () => {
    if (!context || !documentEditor.current || busy || proposal) return;
    setBusy('Attaching resume…'); setError(''); setNotice('');
    try {
      const pdf = await documentEditor.current.exportPdf(name);
      const attachment = { data: bytesToBase64(pdf.bytes), name: resumePdfName(name) };
      await chooseApplicationResume(context, attachment);
      if (!context.resumeField) { setNotice('Resume selected for this application. Press Autofill to attach it when a resume upload is available, or download and upload it manually.'); return; }
      const current = await chrome.tabs.sendMessage(context.tabId, { type: 'APPLYAI_SCAN_FIELDS' }, { frameId: context.resumeField.frameId }) as ApplicationScan;
      const candidates = current.fields.filter((field) => field.type === 'file' && /\b(resume|cv|curriculum)\b/i.test(field.label));
      const target = candidates.find((field) => field.id === context.resumeField!.id) ?? (candidates.length === 1 ? candidates[0] : undefined);
      if (!target) throw new Error('Resume selected, but the upload field changed or is ambiguous. Press Autofill again, or download this PDF and upload it manually.');
      if ((await chrome.tabs.get(context.tabId)).url !== context.url) throw new Error('The job page changed before attachment. Reopen the editor on the intended application.');
      const result = await chrome.tabs.sendMessage(context.tabId, { type: 'APPLYAI_FILL_FIELDS', values: {}, resume: { fieldId: target.id, ...attachment } }, { frameId: context.resumeField.frameId }) as { filled?: number; failed?: string[] };
      if (!result?.filled || result.failed?.includes(target.id)) throw new Error('The site did not accept the PDF attachment. Your choice is preserved; download it and upload it manually.');
      setNotice('Resume attached to this application. This draft is not saved to your library until you choose Save new version.');
      diagnostic('resume_editor_attached', { bytes: pdf.bytes.length });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not attach the resume. Download the PDF and upload it manually.'); }
    finally { setBusy(''); }
  };

  return { library, selectedId, document, name, context, job, instruction, allowCloud, proposal, pdf, loaded, busy, error, notice, dirty, selected, documentReady, selection, aiScope, confirmation, resolveConfirmation, setAiScope, setSelection, onDocumentReady, setName, setJob, setInstruction, setAllowCloud, setProposal, chooseVersion, change, autoEdit, acceptProposal, save, makeDefault, download, preview, closePreview: () => setPdf(null), useForApplication, close, importPdf };
}

