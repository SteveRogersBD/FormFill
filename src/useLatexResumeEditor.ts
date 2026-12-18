import { useEffect, useRef, useState } from 'react';
import { loadProfile, resumeFileId } from './data';
import { emptyProfile, projectEntries } from './profile';
import { loadResumeLibrary, saveResumeVersion, setDefaultResume, type ResumeLibrary } from './resumeVersions';
import { useApplicationDocument, loadResumeContext, type ResumeEditorContext } from './resumeWorkspace';
import starter from './resume-template.tex?raw';
import { generateLatexResume, type LatexConversation } from './resumeLatex';
import { resumePdfName } from './resumePdf';
import { readApplicationJob } from './applicationPage';

const initialJob = { company: '', role: '', description: '' };
type Job = typeof initialJob;
interface Draft {
  uid: string;
  source: string;
  template: string;
  name: string;
  selectedId: string;
  instruction: string;
  projectIds: string[];
  experienceIds: string[];
  job: Job;
}

export function useLatexResumeEditor(uid: string) {
  const contextId = new URLSearchParams(location.search).get('context');
  const storageKey = `applyAiResumeDraft:latex:${uid}:${contextId ?? 'library'}`;
  const [library, setLibrary] = useState<ResumeLibrary>({ versions: [], defaultId: '' });
  const [profile, setProfile] = useState(emptyProfile);
  const [context, setContext] = useState<ResumeEditorContext | null>(null);
  const [draft, setDraft] = useState<Draft>({
    uid, source: starter, template: starter, name: 'My resume', selectedId: '',
    instruction: '', projectIds: [], experienceIds: [], job: initialJob,
  });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState('');
  const aiConversation = useRef<LatexConversation>();
  const generationInFlight = useRef(false);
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
      const projectIds = new Set(projectEntries(profile.projects).map(({ id }) => id));
      const experienceIds = new Set(profile.workExperience.map(({ id }) => id));
      setLibrary(versions);
      setProfile(profile);
      setContext(application);
      setDraft(restored?.uid === uid ? {
        uid, source: restored.source, template: restored.template, name: restored.name,
        selectedId: restored.selectedId, instruction: restored.instruction, job: restored.job,
        projectIds: (restored.projectIds ?? []).filter((id) => projectIds.has(id)),
        experienceIds: (restored.experienceIds ?? []).filter((id) => experienceIds.has(id)),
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
      update({ template, source: template, selectedId: '', name: file.name.slice(0, -4).slice(0, 120) });
      setError('');
      setNotice('Template loaded.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read the template.');
    }
  };

  const generate = async () => {
    if (generationInFlight.current) return;
    generationInFlight.current = true;
    setGenerating(true);
    setGenerated('');
    setError('');
    setNotice('');
    const initial = current.current;
    try {
      const job = context ? await readApplicationJob(context.tabId, context.url, uid) : initial.job;
      update({ job });
      const sourceVersion = library.versions.find((version) => version.id === (initial.selectedId || library.defaultId));
      const sourcePath = sourceVersion?.pdfPath || profile.resumePath;
      const resumeTex = initial.source.trim() ? initial.source : initial.template || starter;
      const usePdf = !initial.source.trim() || resumeTex.trim() === starter.trim();
      const result = await generateLatexResume({
        resumeTex,
        resumeFileId: usePdf && sourcePath ? resumeFileId(sourcePath) : undefined,
        job,
        instruction: initial.instruction,
        projectIds: initial.projectIds,
        experienceIds: initial.experienceIds,
      }, aiConversation.current, uid);
      aiConversation.current = result;
      const { latex: source } = result.session.result;
      if (initial.source === current.current.source && initial.template === current.current.template && initial.selectedId === current.current.selectedId) {
        update({ source });
      } else {
        setGenerated(source);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not generate a resume.');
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
    const version = await saveResumeVersion(uid, {
      name,
      latexSource: source,
      profile,
      file: new File([pdf], resumePdfName(name), { type: 'application/pdf' }),
      ...(context ? { job: { company: job.company, role: job.role, url: context.url } } : {}),
    });
    setLibrary((previous) => ({ ...previous, versions: [version, ...previous.versions] }));
    if (current.current.source === source && current.current.name === name) update({ selectedId: version.id });
    return version;
  };

  const save = (pdf: Uint8Array) => runAction('Saving version…', async () => {
    const version = await saveVersion(pdf);
    setNotice(`Saved “${version.name}” with its LaTeX source and PDF.`);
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
    generate, generating, generated, useForApplication, close,
    loadGenerated: () => { update({ source: generated }); setGenerated(''); },
  };
}
