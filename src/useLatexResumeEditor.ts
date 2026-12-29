import { useEffect, useRef, useState } from 'react';
import { loadProfile, resumeFileId } from './data';
import { emptyProfile } from './profile';
import { loadResumeLibrary, saveResumeVersion, setDefaultResume, type ResumeLibrary } from './resumeVersions';
import { useApplicationDocument, loadResumeContext, type ResumeEditorContext } from './resumeWorkspace';
import starter from './resume-template.tex?raw';
import { buildResumeForJob, saveStructuredResume, type ResumeSectionsDocument } from './resumeBuild';
import { resumePdfName } from './resumePdf';
import { readApplicationJob } from './applicationPage';

const initialJob = { company: '', role: '', description: '' };
type Job = typeof initialJob;

export function hasBaseLatexResume(source: string): boolean {
  return Boolean(source.trim()) && source.trim() !== starter.trim();
}
interface Draft {
  uid: string;
  source: string;
  template: string;
  name: string;
  selectedId: string;
  instruction: string;
  job: Job;
}
interface BuiltState {
  source: string;
  bytes: Uint8Array;
  document: ResumeSectionsDocument;
  baseResumeId: string;
}

export function useLatexResumeEditor(uid: string) {
  const contextId = new URLSearchParams(location.search).get('context');
  const storageKey = `applyAiResumeDraft:latex:${uid}:${contextId ?? 'library'}`;
  const [library, setLibrary] = useState<ResumeLibrary>({ versions: [], defaultId: '' });
  const [profile, setProfile] = useState(emptyProfile);
  const [context, setContext] = useState<ResumeEditorContext | null>(null);
  const [draft, setDraft] = useState<Draft>({
    uid, source: starter, template: starter, name: 'My resume', selectedId: '',
    instruction: '', job: initialJob,
  });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState<BuiltState | null>(null);
  const [built, setBuilt] = useState<BuiltState | null>(null);
  const generationInFlight = useRef(false);
  const baseResume = useRef<{ source: string; id: string }>();
  const [action, setAction] = useState('');
  const actionInFlight = useRef(false);
  const current = useRef(draft);
  current.current = draft;

  useEffect(() => {
    let disposed = false;
    void Promise.all([
      loadResumeLibrary(uid),
      loadProfile(uid),
      contextId ? loadResumeContext(uid, contextId) : Promise.resolve(null),
      chrome.storage.session.get(storageKey),
    ]).then(([versions, savedProfile, application, storage]) => {
      if (disposed) return;
      const saved = versions.versions.find((item) => item.id === versions.defaultId && item.latexSource);
      const job = application ? { company: application.company, role: application.role, description: application.description } : initialJob;
      const restored = storage[storageKey] as Draft | undefined;
      const profile = savedProfile ?? emptyProfile();
      setLibrary(versions);
      setProfile(profile);
      setContext(application);
      setDraft(restored?.uid === uid ? {
        uid, source: restored.source, template: restored.template, name: restored.name,
        selectedId: restored.selectedId, instruction: restored.instruction, job: restored.job,
      } : {
        ...current.current,
        source: saved?.latexSource ?? starter,
        template: saved?.latexSource ?? starter,
        name: saved?.name ?? 'My resume',
        selectedId: saved?.id ?? '',
        job,
      });
      setLoaded(true);
    }).catch((reason) => { if (!disposed) setError(reason instanceof Error ? reason.message : 'Could not open the resume studio.'); });
    return () => { disposed = true; };
  }, [uid, contextId, storageKey]);

  const update = (change: Partial<Draft>) => {
    current.current = { ...current.current, ...change };
    setDraft(current.current);
  };

  useEffect(() => {
    if (!loaded) return;
    void chrome.storage.session.set({ [storageKey]: draft }).catch(() => {
      setError('The browser could not keep this temporary draft. Save a version or download the source.');
    });
  }, [draft, loaded, storageKey]);

  const openVersion = (id: string) => {
    const saved = library.versions.find((item) => item.id === id);
    if (id && !saved?.latexSource) return;
    baseResume.current = undefined;
    setBuilt(null);
    setGenerated(null);
    update({
      name: saved?.name ?? 'My resume',
      selectedId: id,
      source: saved?.latexSource ?? current.current.template,
    });
    setNotice('');
    setError('');
  };

  const importTemplate = async (file: File) => {
    if (!/\.tex$/i.test(file.name) || !file.size || file.size > 400_000) {
      setError('Choose a single .tex template up to 100,000 characters.');
      return;
    }
    try {
      const template = await file.text();
      if (!template.trim() || template.length > 100_000) throw new Error('The .tex template is empty or too long.');
      baseResume.current = undefined;
      setBuilt(null);
      setGenerated(null);
      update({ template, source: template, selectedId: '', name: file.name.slice(0, -4).slice(0, 120) });
      setError('');
      setNotice('Template loaded.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read the template.');
    }
  };

  const generate = async () => {
    if (generationInFlight.current) return;
    const initial = current.current;
    if (!hasBaseLatexResume(initial.source)) {
      setError('Open a saved LaTeX resume or import your .tex file first. Use the DOCX editor tab for a DOCX or PDF resume.');
      return;
    }
    generationInFlight.current = true;
    setGenerating(true);
    setGenerated(null);
    setError('');
    setNotice('');
    try {
      const job = context ? await readApplicationJob(context.tabId, context.url, uid) : initial.job;
      update({ job });
      const savedVersion = library.versions.find((version) => version.id === initial.selectedId);
      const documentVersionId = savedVersion?.latexSource === initial.source ? savedVersion.id : undefined;
      const resumeId = baseResume.current?.source === initial.source ? baseResume.current.id : undefined;
      const result = await buildResumeForJob({
        resumeId,
        documentVersionId,
        job,
        instruction: initial.instruction,
        name: initial.name.trim() || 'My resume',
        text: initial.source,
        format: 'tex',
      }, uid);
      const next: BuiltState = {
        source: result.latex,
        bytes: result.pdf,
        document: result.resume,
        baseResumeId: result.baseResumeId,
      };
      baseResume.current = { source: initial.source, id: result.baseResumeId };
      if (initial.source === current.current.source && initial.template === current.current.template && initial.selectedId === current.current.selectedId) {
        update({ source: next.source });
        setBuilt(next);
        setNotice('AI built a tailored resume. Check the preview before saving.');
      } else {
        setGenerated(next);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not tailor this resume.');
    } finally {
      generationInFlight.current = false;
      setGenerating(false);
    }
  };

  const runAction = async (label: string, operation: () => Promise<void>) => {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setAction(label);
    setError('');
    try {
      await operation();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not complete this action.');
    } finally {
      actionInFlight.current = false;
      setAction('');
    }
  };

  const saveVersion = async (pdf: Uint8Array) => {
    const { name, source, job } = current.current;
    const activeBuilt = built && built.source === source ? built : null;
    const version = await saveResumeVersion(uid, {
      name,
      latexSource: source,
      profile,
      file: new File([pdf], resumePdfName(name), { type: 'application/pdf' }),
      ...(context ? { job: { company: job.company, role: job.role, url: context.url } } : {}),
    });
    setLibrary((previous) => ({ ...previous, versions: [version, ...previous.versions] }));
    if (current.current.source === source && current.current.name === name) update({ selectedId: version.id });
    if (activeBuilt) {
      try {
        await saveStructuredResume(uid, {
          name: version.name,
          document: activeBuilt.document,
          parentId: activeBuilt.baseResumeId,
          documentVersionId: version.id,
          pdfFileId: resumeFileId(version.pdfPath),
        });
      } catch (reason) {
        throw new Error(`The PDF version was saved, but its resume section JSON was not saved. ${reason instanceof Error ? reason.message : ''}`.trim());
      }
    }
    return version;
  };

  const save = (pdf: Uint8Array) => runAction('Saving version…', async () => {
    const includesSections = Boolean(built && built.source === current.current.source);
    const version = await saveVersion(pdf);
    setNotice(includesSections
      ? `Saved “${version.name}” with its LaTeX source, resume section JSON, and PDF.`
      : `Saved “${version.name}” with its LaTeX source and PDF.`);
  });

  const makeDefault = () => runAction('Updating default…', async () => {
    const id = current.current.selectedId;
    if (!id) return;
    await setDefaultResume(uid, id);
    setLibrary((previous) => ({ ...previous, defaultId: id }));
    setNotice('The selected saved version is now the default resume.');
  });

  const useForApplication = (pdf: Uint8Array) => runAction('Saving resume for this application…', async () => {
    if (!context) return;
    const { selectedId, source, name } = current.current;
    const existing = library.versions.find((version) => version.id === selectedId && version.latexSource === source && version.name === name.trim());
    const version = existing ?? await saveVersion(pdf);
    const attached = await useApplicationDocument(context, 'resume', version);
    setNotice(attached ? `“${version.name}” saved and attached.` : `“${version.name}” saved and selected. Use Autofill when the upload field is available.`);
  });

  const close = async () => {
    if (loaded) {
      try {
        await chrome.storage.session.set({ [storageKey]: current.current });
      } catch {
        setError('The draft could not be preserved. Save a version or download the source before closing.');
        return;
      }
    }
    if (contextId && window.parent !== window && context) {
      window.parent.postMessage({ type: 'APPLYAI_RESUME_CLOSED', contextId }, new URL(context.url).origin);
    } else {
      window.close();
    }
  };

  useEffect(() => {
    if (!context) return;
    const origin = new URL(context.url).origin;
    const listener = (event: MessageEvent) => {
      if (event.source === window.parent && event.origin === origin && event.data?.contextId === contextId && event.data?.type === 'APPLYAI_RESUME_CLOSE_REQUEST') {
        void close();
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [context, contextId, loaded, storageKey]);

  return {
    library, profile, context, draft, loaded, error, notice, update, openVersion, importTemplate, action, save, makeDefault,
    generate, generating, generated, built, useForApplication, close,
    loadGenerated: () => {
      if (!generated) return;
      update({ source: generated.source });
      setBuilt(generated);
      setGenerated(null);
    },
  };
}
