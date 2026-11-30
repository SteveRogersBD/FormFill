import { z } from 'zod';
import type { ApplicationScan } from './applicationPage';
import { getResumeAttachment } from './data';
import { loadResumeLibrary } from './resumeVersions';

const contextSchema = z.object({
  id: z.string(), uid: z.string(), tabId: z.number().int(), url: z.string().url(), createdAt: z.number(),
  company: z.string(), role: z.string(), description: z.string(),
  resumeField: z.object({ id: z.string(), frameId: z.number().int() }).optional(),
});
export type ResumeEditorContext = z.infer<typeof contextSchema>;
const attachmentSchema = z.object({ data: z.string().min(1).max(8_000_000, 'This PDF is too large for a temporary application choice. Download it and upload it manually, or use a smaller PDF.'), name: z.string().min(1).max(200) });

export async function createResumeContext(uid: string, tabId: number, application: ApplicationScan): Promise<ResumeEditorContext> {
  const sessionKey = `applyAiResumeSession:${uid}:${tabId}`;
  const previousId = (await chrome.storage.session.get(sessionKey))[sessionKey];
  let previous: ResumeEditorContext | null = null;
  if (typeof previousId === 'string') previous = await loadResumeContext(uid, previousId).catch(() => null);
  const field = application.fields.find((item) => item.type === 'file' && /\b(resume|cv|curriculum)\b/i.test(item.label));
  const context = contextSchema.parse({ id: previous?.url === application.url ? previous.id : crypto.randomUUID(), uid, tabId, url: application.url, createdAt: Date.now(), company: application.company, role: application.role, description: application.description ?? '', ...(field ? { resumeField: { id: field.frameFieldId ?? field.id, frameId: field.frameId ?? 0 } } : {}) });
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

export async function clearResumeSessions(uid: string): Promise<void> {
  const saved = await chrome.storage.session.get(null);
  const keys = Object.keys(saved).filter((key) => key.startsWith(`applyAiSelectedResume:${uid}:`) || key.startsWith(`applyAiResumeSession:${uid}:`) || ((key.startsWith('applyAiResumeContext:') || key.startsWith('applyAiResumeDraft:')) && (saved[key] as { uid?: unknown } | undefined)?.uid === uid));
  if (keys.length) await chrome.storage.session.remove(keys);
}
