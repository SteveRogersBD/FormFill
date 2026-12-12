import { z } from 'zod';
import { scanActivePage, scanFrame } from './applicationPage';
import { getResumeAttachment } from './data';
import { loadResumeLibrary, type ResumeVersion } from './resumeVersions';
import { trackApplication } from './applicationHistory';
import type { DetectedField } from './fields';

const contextSchema = z.object({
  id: z.string(), uid: z.string(), tabId: z.number().int(), url: z.string().url(), createdAt: z.number(),
  company: z.string(), role: z.string(), description: z.string(),
});
export type ResumeEditorContext = z.infer<typeof contextSchema>;
const attachmentSchema = z.object({ data: z.string().min(1).max(8_000_000, 'This PDF is too large for a temporary application choice. Download it and upload it manually, or use a smaller PDF.'), name: z.string().min(1).max(200) });
export type ApplicationDocumentKind = 'resume' | 'cover_letter';
type ApplicationDocumentVersion = Pick<ResumeVersion, 'id' | 'name' | 'pdfPath'>;
type ApplicationDocumentChoice = { url: string; version: ApplicationDocumentVersion; selected: boolean };
type ApplicationTarget = Pick<ResumeEditorContext, 'uid' | 'tabId' | 'url'>;
const documentKey = ({ uid, tabId }: ApplicationTarget, kind: ApplicationDocumentKind) => `applyAiApplicationDocument:${uid}:${tabId}:${kind}`;

export function applicationDocumentField(fields: DetectedField[], kind: ApplicationDocumentKind): DetectedField | undefined {
  const coverLetter = /\bcover[\s-]*letter\b/i;
  return fields.find((field) => field.type === 'file' && (kind === 'cover_letter'
    ? coverLetter.test(field.label)
    : !coverLetter.test(field.label) && /\b(resume|résumé|cv|curriculum)\b/i.test(field.label)));
}

async function documentChoice(target: ApplicationTarget, kind: ApplicationDocumentKind): Promise<ApplicationDocumentChoice | undefined> {
  const key = documentKey(target, kind);
  const choice = (await chrome.storage.session.get(key))[key] as ApplicationDocumentChoice | undefined;
  return choice?.url === target.url ? choice : undefined;
}

export async function documentVersionForApplication(target: ApplicationTarget, kind: ApplicationDocumentKind): Promise<string | undefined> {
  return (await documentChoice(target, kind))?.version.id;
}

export async function recordApplicationDocument(target: ApplicationTarget, kind: ApplicationDocumentKind, version: ApplicationDocumentVersion, selected = false): Promise<void> {
  const previous = await documentChoice(target, kind);
  if (!selected && previous?.selected) return;
  await chrome.storage.session.set({ [documentKey(target, kind)]: {
    url: target.url, version: { id: version.id, name: version.name, pdfPath: version.pdfPath }, selected,
  } satisfies ApplicationDocumentChoice });
}

export async function createResumeContext(uid: string, tabId: number, url: string, kind: 'resume' | 'cover-letter' = 'resume'): Promise<ResumeEditorContext> {
  const suffix = kind === 'cover-letter' ? ':cover-letter' : '';
  const sessionKey = `applyAiResumeSession:${uid}:${tabId}${suffix}`;
  const previousId = (await chrome.storage.session.get(sessionKey))[sessionKey];
  let previous: ResumeEditorContext | null = null;
  if (typeof previousId === 'string') previous = await loadResumeContext(uid, previousId).catch(() => null);
  const context = contextSchema.parse({ ...(previous?.url === url ? previous : { id: crypto.randomUUID(), company: '', role: '', description: '' }), uid, tabId, url, createdAt: Date.now() });
  await chrome.storage.session.set({ [`applyAiResumeContext:${context.id}`]: context, [sessionKey]: context.id });
  return context;
}

export async function loadResumeContext(uid: string, id: string): Promise<ResumeEditorContext> {
  const key = `applyAiResumeContext:${id}`;
  const parsed = contextSchema.safeParse((await chrome.storage.session.get(key))[key]);
  if (!parsed.success || parsed.data.uid !== uid || Date.now() - parsed.data.createdAt > 24 * 60 * 60 * 1000) throw new Error('This editor session expired or belongs to another account. Reopen it from ApplyAI on the job page.');
  return parsed.data;
}

export async function chooseApplicationResume(context: ResumeEditorContext, attachment: { data: string; name: string }): Promise<void> {
  if ((await chrome.tabs.get(context.tabId)).url !== context.url) throw new Error('The job page changed. Reopen the resume editor on the intended application.');
  const selected = attachmentSchema.parse(attachment);
  await chrome.storage.session.set({ [`applyAiSelectedResume:${context.uid}:${context.tabId}`]: { url: context.url, attachment: selected } });
}

export async function applicationResume(uid: string, tabId: number, url: string, fallbackPath: string): Promise<{ data: string; name: string } | null> {
  const key = `applyAiSelectedResume:${uid}:${tabId}`;
  const selected = z.object({ url: z.string(), attachment: attachmentSchema }).safeParse((await chrome.storage.session.get(key))[key]);
  if (selected.success && selected.data.url === url) return selected.data.attachment;
  const library = await loadResumeLibrary(uid);
  const path = library.versions.find((version) => version.id === library.defaultId)?.pdfPath || fallbackPath;
  return path ? getResumeAttachment(path) : null;
}

export async function attachApplicationResume(context: ResumeEditorContext, attachment: { data: string; name: string }): Promise<boolean> {
  await chooseApplicationResume(context, attachment);
  const attempt = await scanActivePage(context.tabId, false);
  const scan = 'scan' in attempt ? attempt.scan : await scanFrame(context.tabId, 0);
  const target = scan.fields.find((item) => item.type === 'file' && /\b(resume|cv|curriculum)\b/i.test(item.label));
  if (!target) return false;
  if (scan.url !== context.url || (await chrome.tabs.get(context.tabId)).url !== context.url) {
    throw new Error('The application or upload field changed. Reopen the editor or download the PDF for manual upload.');
  }
  const fieldId = target.frameFieldId ?? target.id;
  const result = await chrome.tabs.sendMessage(context.tabId, {
    type: 'APPLYAI_FILL_FIELDS',
    values: {},
    resume: { fieldId, ...attachment },
  }, { frameId: target.frameId ?? 0 }) as { filled?: number; failed?: string[] };
  if (!result?.filled || result.failed?.includes(fieldId)) {
    throw new Error('The site did not accept the PDF. Your selection is preserved. Download it and upload manually.');
  }
  return true;
}

export async function clearResumeSessions(uid: string): Promise<void> {
  const saved = await chrome.storage.session.get(null);
  const keys = Object.keys(saved).filter((key) => key.startsWith(`applyAiChat:${uid}:`) || key.startsWith(`applyAiSelectedResume:${uid}:`) || key.startsWith(`applyAiResumeSession:${uid}:`) || ((key.startsWith('applyAiResumeContext:') || key.startsWith('applyAiResumeDraft:')) && (saved[key] as { uid?: unknown } | undefined)?.uid === uid));
  if (keys.length) await chrome.storage.session.remove(keys);
}
