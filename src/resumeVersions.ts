import { z } from 'zod';
import { getFirebaseServices } from './firebase';
import { resumeProfileSchema, type ResumeProfile } from './profile';
import { documentFromText, resumeDocumentSchema, type ResumeDocument } from './resumeDocument';

export const resumeVersionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  profile: resumeProfileSchema,
  document: resumeDocumentSchema.optional(),
  pdfPath: z.string().min(1).max(1000),
  docxPath: z.string().min(1).max(1000).optional(),
  latexSource: z.string().min(1).max(100_000).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  job: z.object({ company: z.string().max(300), role: z.string().max(500), url: z.string().max(3000) }).optional(),
});

export type ResumeVersion = z.infer<typeof resumeVersionSchema> & { id: string };
export interface ResumeLibrary { versions: ResumeVersion[]; defaultId: string; }

export async function loadResumeDocument(version: ResumeVersion): Promise<ResumeDocument> {
  if (version.document) return resumeDocumentSchema.parse(version.document);
  const [{ getResumeAttachment }, { base64ToBytes }, { extractResumeText }] = await Promise.all([import('./data'), import('./binary'), import('./resumeParser')]);
  const attachment = await getResumeAttachment(version.pdfPath);
  return documentFromText(await extractResumeText(base64ToBytes(attachment.data).buffer));
}

export async function loadResumeLibrary(uid: string): Promise<ResumeLibrary> {
  const { db } = await getFirebaseServices();
  const { collection, doc, getDocs, getDoc } = await import('firebase/firestore');
  const [records, settings] = await Promise.all([
    getDocs(collection(db, 'users', uid, 'resumes')),
    getDoc(doc(db, 'users', uid, 'resumeSettings', 'current')),
  ]);
  const versions = records.docs.map((record) => ({ id: record.id, ...resumeVersionSchema.parse(record.data()) })).sort((a, b) => b.updatedAt - a.updatedAt);
  return { versions, defaultId: typeof settings.data()?.defaultId === 'string' ? settings.data()!.defaultId : '' };
}

export async function preserveUploadedResume(uid: string, profile: ResumeProfile, options: { updateProfile?: boolean; makeDefault?: boolean } = {}): Promise<void> {
  if (!profile.resumePath) return;
  const { db } = await getFirebaseServices();
  const { collection, doc, getDocs, query, where, runTransaction } = await import('firebase/firestore');
  const existing = await getDocs(query(collection(db, 'users', uid, 'resumes'), where('pdfPath', '==', profile.resumePath)));
  if (!existing.empty) return;
  const id = `import-${encodeURIComponent(profile.resumePath.split('/').pop()!).slice(0, 300)}`;
  const record = doc(db, 'users', uid, 'resumes', id);
  const settings = doc(db, 'users', uid, 'resumeSettings', 'current');
  await runTransaction(db, async (transaction) => {
    const [saved, config] = await Promise.all([transaction.get(record), transaction.get(settings)]);
    if (saved.exists()) return;
    const time = profile.updatedAt ?? Date.now();
    transaction.set(record, resumeVersionSchema.parse({ name: 'Uploaded resume', profile, pdfPath: profile.resumePath, createdAt: time, updatedAt: time }));
    if (options.updateProfile) transaction.set(doc(db, 'users', uid, 'profile', 'current'), profile);
    if (options.makeDefault || !config.exists()) transaction.set(settings, { defaultId: id });
  });
}

export async function saveResumeVersion(uid: string, input: { name: string; profile: ResumeProfile; document?: ResumeDocument; latexSource?: string; file: File; job?: ResumeVersion['job']; replace?: ResumeVersion; makeDefault?: boolean }): Promise<ResumeVersion> {
  const { uploadResumePdf } = await import('./data');
  const { db, storage } = await getFirebaseServices();
  const { doc, runTransaction } = await import('firebase/firestore');
  const id = input.replace?.id ?? crypto.randomUUID();
  // Validate before uploading so invalid drafts cannot leave unused files behind.
  const draft = resumeVersionSchema.parse({
    name: input.name,
    profile: input.profile,
    ...(input.document ? { document: input.document } : {}),
    ...(input.latexSource !== undefined ? { latexSource: input.latexSource } : {}),
    pdfPath: 'pending',
    createdAt: input.replace?.createdAt ?? Date.now(),
    updatedAt: Math.max(Date.now(), (input.replace?.updatedAt ?? 0) + 1),
    ...(input.job ? { job: input.job } : {}),
  });
  if (new TextEncoder().encode(JSON.stringify(draft)).length > 900_000) throw new Error('This resume has too much text to save as one version. Shorten its content and retry.');
  const pdfPath = await uploadResumePdf(input.file, uid);
  const version = { ...draft, profile: { ...draft.profile, resumePath: pdfPath }, pdfPath };
  try {
    const record = doc(db, 'users', uid, 'resumes', id);
    const settings = doc(db, 'users', uid, 'resumeSettings', 'current');
    await runTransaction(db, async (transaction) => {
      const [saved, config] = await Promise.all([transaction.get(record), transaction.get(settings)]);
      if (input.replace && (!saved.exists() || saved.data().updatedAt !== input.replace.updatedAt)) throw new Error('This version changed in another editor. Reopen it before replacing it, or save a new version.');
      transaction.set(record, version);
      if (input.makeDefault || !config.exists()) transaction.set(settings, { defaultId: id });
    });
  } catch (reason) {
    const { ref, deleteObject } = await import('firebase/storage');
    await deleteObject(ref(storage, pdfPath)).catch(() => undefined);
    throw reason;
  }
  return { id, ...version };
}

export async function setDefaultResume(uid: string, id: string): Promise<void> {
  const { db } = await getFirebaseServices();
  const { doc, runTransaction } = await import('firebase/firestore');
  await runTransaction(db, async (transaction) => {
    if (!(await transaction.get(doc(db, 'users', uid, 'resumes', id))).exists()) throw new Error('This saved resume no longer exists. Reload the library.');
    transaction.set(doc(db, 'users', uid, 'resumeSettings', 'current'), { defaultId: id });
  });
}
