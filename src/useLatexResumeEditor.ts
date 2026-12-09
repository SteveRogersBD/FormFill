import { useEffect, useRef, useState } from 'react';
import { loadProfile } from './data';
import { emptyProfile } from './profile';
import { loadResumeLibrary, type ResumeLibrary } from './resumeVersions';
import { loadResumeContext, type ResumeEditorContext } from './resumeWorkspace';
import starter from './resume-template.tex?raw';

const initialJob = { company: '', role: '', description: '' };
type Job = typeof initialJob;
interface Draft {
  uid: string;
  source: string;
  template: string;
  name: string;
  selectedId: string;
  candidateContext: string;
  instruction: string;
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
    candidateContext: '', instruction: '', job: initialJob,
  });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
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
      setLibrary(versions);
      setProfile(savedProfile ?? emptyProfile());
      setContext(application);
      setDraft(restored?.uid === uid ? restored : {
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

  return { library, setLibrary, profile, context, draft, loaded, error, notice, setError, setNotice, update, openVersion, importTemplate };
}
