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
