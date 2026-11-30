import { z } from 'zod';
import { getFirebaseServices } from './firebase';
import { resumeProfileSchema, type ResumeProfile } from './profile';

const versionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  profile: resumeProfileSchema,
  pdfPath: z.string().min(1).max(1000),
  createdAt: z.number(),
  updatedAt: z.number(),
  job: z.object({ company: z.string().max(300), role: z.string().max(500), url: z.string().max(3000) }).optional(),
});

export type ResumeVersion = z.infer<typeof versionSchema> & { id: string };
export interface ResumeLibrary { versions: ResumeVersion[]; defaultId: string; }

export async function loadResumeLibrary(uid: string): Promise<ResumeLibrary> {
  const { db } = await getFirebaseServices();
  const { collection, doc, getDocs, getDoc } = await import('firebase/firestore');
  const [records, settings] = await Promise.all([
    getDocs(collection(db, 'users', uid, 'resumes')),
    getDoc(doc(db, 'users', uid, 'resumeSettings', 'current')),
  ]);
  const versions = records.docs.map((record) => ({ id: record.id, ...versionSchema.parse(record.data()) })).sort((a, b) => b.updatedAt - a.updatedAt);
  return { versions, defaultId: typeof settings.data()?.defaultId === 'string' ? settings.data()!.defaultId : '' };
}
