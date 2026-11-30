import { useEffect, useRef, useState } from 'react';
import { emptyProfile, resumeProfileSchema, PROFILE_FIELDS, type ProfileField, type ResumeProfile } from './profile';
import { getResumeAttachment, loadProfile } from './data';
import { loadResumeLibrary, preserveUploadedResume, saveResumeVersion, setDefaultResume, type ResumeLibrary } from './resumeVersions';
import { loadResumeContext, chooseApplicationResume, type ResumeEditorContext } from './resumeWorkspace';
import { generateResumePdf, resumePdfName, type ResumePdf } from './resumePdf';
import { base64ToBytes, bytesToBase64 } from './binary';
import { tailorResume, type ResumeProposal } from './resumeTailoring';
import type { ApplicationScan } from './applicationPage';
import { diagnostic } from './diagnostics';

export function useResumeEditor(uid: string) {
  const [library, setLibrary] = useState<ResumeLibrary>({ versions: [], defaultId: '' });
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<ResumeProfile>(emptyProfile);
  const [baseline, setBaseline] = useState<ResumeProfile>(emptyProfile);
  const [name, setName] = useState('My resume');
  const [context, setContext] = useState<ResumeEditorContext | null>(null);
  const [job, setJob] = useState({ company: '', role: '', description: '' });
  const [instruction, setInstruction] = useState('');
  const [allowCloud, setAllowCloud] = useState(false);
  const [proposal, setProposal] = useState<ResumeProposal | null>(null);
  const [history, setHistory] = useState<ResumeProfile[]>([]);
  const [pdf, setPdf] = useState<ResumePdf | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [previewError, setPreviewError] = useState('');
  const contextId = new URLSearchParams(location.search).get('context');
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const selected = library.versions.find((version) => version.id === selectedId);
  const state = useRef({ busy, dirty, context });
  state.current = { busy, dirty, context };

  return { library, selectedId, draft, name, context, job, instruction, allowCloud, proposal, history, pdf, loaded, busy, error, notice, previewError, dirty, selected, setName, setJob, setInstruction, setAllowCloud, setProposal };
}
